import { randomBytes } from "node:crypto"
import * as vscode from "vscode"
import type { DoctorReport } from "../core/doctor"
import { describeProfile } from "../core/vCommands"
import { isVRepository } from "../core/workspace"
import type { Profiles } from "../run/vtasks"
import type { Doctor } from "../tools/doctor"
import type { Modules } from "../tools/modules"
import {
	initialTab,
	lastAction,
	type PanelAction,
	panelTabs,
	type Tab,
	type TabId,
	userActions,
	visibleActions,
} from "./tabs"
import { ActionTerminals } from "./terminals"

const lastTabKey = "vdev.panel.lastTab"
const lastActionKey = "vdev.panel.lastAction"

interface PanelMessage {
	type?: string
	tab?: string
	action?: string
	op?: string
	name?: string
}

const statusIcon = { ok: "✓", warning: "⚠", error: "✕" } as const

/** The side panel: a webview with one tab per area. */
export class PanelView implements vscode.WebviewViewProvider, vscode.Disposable {
	static readonly id = "vdev.panel"
	private view: vscode.WebviewView | undefined
	private readonly terminals = new ActionTerminals()
	private readonly subscriptions: vscode.Disposable[]
	private reportedProblems = ""

	constructor(
		private readonly context: vscode.ExtensionContext,
		private readonly profiles: Profiles,
		private readonly doctor: Doctor,
		private readonly modules: Modules,
	) {
		this.subscriptions = [
			this.terminals,
			profiles.onDidChange(() => this.render()),
			doctor.onDidChange(() => this.render()),
			modules.onDidChange(() => this.render()),
			vscode.workspace.onDidChangeConfiguration((event) => {
				if (
					event.affectsConfiguration("vdev.actions") ||
					event.affectsConfiguration("vdev.hiddenActions") ||
					event.affectsConfiguration("vdev.tools.allowVUp")
				) {
					this.render()
				}
			}),
		]
	}

	resolveWebviewView(view: vscode.WebviewView): void {
		this.view = view
		const media = vscode.Uri.joinPath(this.context.extensionUri, "media")
		view.webview.options = { enableScripts: true, localResourceRoots: [media] }
		view.webview.onDidReceiveMessage((message: PanelMessage) => this.receive(message))
		view.onDidDispose(() => {
			this.view = undefined
		})
		this.render()
		if (this.context.workspaceState.get<string>(lastTabKey) === "tools")
			void this.doctor.ensure()
	}

	/** The buttons shown now, both tabs, after `vdev.actions` and `vdev.hiddenActions`. */
	actions(): PanelAction[] {
		const config = vscode.workspace.getConfiguration("vdev")
		const { actions, problems } = userActions(config.get<unknown>("actions", []))
		const joined = problems.join("\n")
		if (joined && joined !== this.reportedProblems) {
			void vscode.window.showWarningMessage(`VDev: ${problems.join(" ")}`)
		}
		this.reportedProblems = joined
		const hidden = config.get<unknown>("hiddenActions", [])
		return visibleActions(
			actions,
			Array.isArray(hidden)
				? hidden.filter((key): key is string => typeof key === "string")
				: [],
			(setting) => config.get<boolean>(setting, false),
		)
	}

	/** Brings a tab to the front, e.g. Tools for the Doctor. */
	async showTab(tab: TabId): Promise<void> {
		await this.context.workspaceState.update(lastTabKey, tab)
		await vscode.commands.executeCommand(`${PanelView.id}.focus`)
		this.render()
	}

	/** Presses a button, as a click in the panel does. */
	async press(id: string): Promise<boolean> {
		const action = this.actions().find((candidate) => candidate.id === id)
		if (!action) return false
		await this.context.workspaceState.update(lastActionKey, action.id)
		void this.view?.webview.postMessage({ type: "last", action: action.id })
		const root = vscode.workspace.workspaceFolders?.[0]?.uri
		if (action.command) {
			await vscode.commands.executeCommand(action.command)
		} else if (action.run) {
			await this.terminals.run(action.run, action.label, root?.fsPath)
		} else if (action.open) {
			await vscode.env.openExternal(vscode.Uri.parse(action.open))
		} else if (action.file) {
			if (!root) return false
			const target = vscode.Uri.joinPath(root, ...action.file.split(/[\\/]/).filter(Boolean))
			try {
				await vscode.window.showTextDocument(target)
			} catch {
				void vscode.window.showWarningMessage(
					`VDev: "${action.file}" is not in ${root.fsPath} (button "${action.label}").`,
				)
			}
		}
		return true
	}

	private async receive(message: PanelMessage): Promise<void> {
		if (message.type === "tab" && message.tab) {
			await this.context.workspaceState.update(lastTabKey, message.tab)
			if (message.tab === "tools") void this.doctor.ensure()
		} else if (message.type === "action" && message.action) {
			await this.press(message.action)
		} else if (message.type === "profile") {
			await vscode.commands.executeCommand("vdev.selectProfile")
		} else if (message.type === "doctor") {
			if (message.op === "refresh") void this.doctor.refresh()
			if (message.op === "copy" && this.doctor.report) {
				await vscode.env.clipboard.writeText(reportMarkdown(this.doctor.report))
				void vscode.window.showInformationMessage("Doctor report copied.")
			}
		} else if (message.type === "module" && message.name) {
			if (message.op === "update" || message.op === "remove" || message.op === "why") {
				await vscode.commands.executeCommand(`vdev.modules.${message.op}`, message.name)
			}
		}
	}

	/** Redraws the panel, e.g. after the workspace folders change. */
	render(): void {
		if (!this.view) return
		const folders = vscode.workspace.workspaceFolders ?? []
		const tabs = panelTabs({
			vRepository: folders.some((folder) => isVRepository(folder.uri.fsPath)),
		})
		const active = initialTab(tabs, this.context.workspaceState.get<string>(lastTabKey))
		this.view.webview.html = this.html(this.view.webview, tabs, active)
	}

	private buttons(actions: readonly PanelAction[], last: string | undefined): string {
		return `<div class="actions">${actions
			.map(
				(action) =>
					`<button class="action${action.id === last ? " last" : ""}" data-action="${escapeHtml(action.id)}" title="${escapeHtml(action.tooltip)}">${escapeHtml(action.label)}</button>`,
			)
			.join("")}</div>`
	}

	/** The buttons of a tab, by section, each section under its heading. */
	private sections(
		tab: TabId,
		actions: readonly PanelAction[],
		last: string | undefined,
		skip: string[] = [],
	): Map<string, string> {
		const bySection = new Map<string, PanelAction[]>()
		for (const action of actions) {
			if (action.tab !== tab || skip.includes(action.section)) continue
			bySection.set(action.section, [...(bySection.get(action.section) ?? []), action])
		}
		const html = new Map<string, string>()
		for (const [section, list] of bySection) html.set(section, this.buttons(list, last))
		return html
	}

	private projectPage(actions: readonly PanelAction[], last: string | undefined): string {
		if ((vscode.workspace.workspaceFolders ?? []).length === 0) return ""
		const profile = this.profiles.current()
		const sections = this.sections("project", actions, last)
		const commands = sections.get("Commands") ?? ""
		sections.delete("Commands")
		return `<div class="profile">
<span class="caption">Profile</span>
<button class="profile-button" data-profile title="${escapeHtml(describeProfile(profile))}">${escapeHtml(profile.name)}</button>
</div>
${commands}
${[...sections].map(([section, html]) => `<h3>${escapeHtml(section)}</h3>${html}`).join("")}`
	}

	private doctorSection(): string {
		const report = this.doctor.report
		const tools = `<span class="heading-tools">
<button class="link" data-doctor="refresh" title="Probe the toolchain again"${this.doctor.running ? " disabled" : ""}>Refresh</button>
${report ? `<button class="link" data-doctor="copy" title="Copy the report as Markdown">Copy</button>` : ""}
</span>`
		if (!report) {
			return `<h3>Doctor ${tools}</h3><p class="empty">Probing the toolchain...</p>`
		}
		const checks = report.checks
			.map(
				(check) => `<li class="check ${check.status}">
<span class="icon" aria-label="${check.status}">${statusIcon[check.status]}</span>
<div><div class="label">${escapeHtml(check.label)}</div>
<div class="detail">${escapeHtml(check.detail)}</div>
${check.advice ? `<div class="advice">${escapeHtml(check.advice)}</div>` : ""}</div>
</li>`,
			)
			.join("")
		const facts = report.facts
			.map((fact) => `<dt>${escapeHtml(fact.label)}</dt><dd>${escapeHtml(fact.value)}</dd>`)
			.join("")
		return `<h3>Doctor ${tools}</h3>
<p class="verdict ${report.status}">${statusIcon[report.status]} ${escapeHtml(report.verdict)}${this.doctor.running ? " (probing again...)" : ""}</p>
<ul class="checks">${checks}</ul>
<details class="facts"><summary>Paths and versions</summary><dl>${facts}</dl></details>`
	}

	private modulesList(): string {
		const installed = this.modules.installed()
		if (installed.length === 0) {
			return `<p class="note">No modules in ${escapeHtml(this.modules.folder)}.</p>`
		}
		const rows = installed
			.map((module) => {
				const name = escapeHtml(module.importPath)
				return `<li title="${escapeHtml(module.description || module.dir)}">
<span class="name">${name}</span><span class="version">${escapeHtml(module.version)}</span>
<span class="row-tools">
<button class="link" data-module="update" data-name="${name}" title="v update ${name}">Update</button>
<button class="link" data-module="why" data-name="${name}" title="v why ${name}: who depends on it">Why</button>
<button class="link" data-module="remove" data-name="${name}" title="v remove ${name}">Remove</button>
</span></li>`
			})
			.join("")
		return `<ul class="modules">${rows}</ul><p class="note">In ${escapeHtml(this.modules.folder)}</p>`
	}

	private toolsPage(actions: readonly PanelAction[], last: string | undefined): string {
		if ((vscode.workspace.workspaceFolders ?? []).length === 0) return ""
		const sections = this.sections("tools", actions, last)
		const toolchain = sections.get("Toolchain") ?? ""
		const modules = sections.get("Modules") ?? ""
		sections.delete("Toolchain")
		sections.delete("Modules")
		return `${this.doctorSection()}
${toolchain ? `<h3>Toolchain</h3>${toolchain}` : ""}
<h3>Modules</h3>${modules}${this.modulesList()}
${[...sections].map(([section, html]) => `<h3>${escapeHtml(section)}</h3>${html}`).join("")}`
	}

	private html(webview: vscode.Webview, tabs: Tab[], active: TabId): string {
		const nonce = randomBytes(16).toString("base64")
		const media = vscode.Uri.joinPath(this.context.extensionUri, "media")
		const css = webview.asWebviewUri(vscode.Uri.joinPath(media, "panel.css"))
		const js = webview.asWebviewUri(vscode.Uri.joinPath(media, "panel.js"))
		const csp = [
			"default-src 'none'",
			`style-src ${webview.cspSource}`,
			`script-src 'nonce-${nonce}'`,
		].join("; ")
		const actions = this.actions()
		const last = lastAction(actions, this.context.workspaceState.get<string>(lastActionKey))
		const buttons = tabs
			.map(
				(tab) =>
					`<button role="tab" id="tab-${tab.id}" data-tab="${tab.id}" aria-controls="page-${tab.id}" aria-selected="${tab.id === active}">${escapeHtml(tab.label)}</button>`,
			)
			.join("")
		const pages = tabs
			.map((tab) => {
				let content = ""
				if (tab.id === "project") content = this.projectPage(actions, last)
				else if (tab.id === "tools") content = this.toolsPage(actions, last)
				else content = [...this.sections(tab.id, actions, last).values()].join("")
				content ||= `<p class="empty">${escapeHtml(tab.empty)}</p>`
				return `<section role="tabpanel" id="page-${tab.id}" aria-labelledby="tab-${tab.id}"${tab.id === active ? "" : " hidden"}>${content}</section>`
			})
			.join("")
		return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${css.toString()}">
</head>
<body>
<nav role="tablist" aria-label="VDev">${buttons}</nav>
${pages}
<script nonce="${nonce}" src="${js.toString()}"></script>
</body>
</html>`
	}

	dispose(): void {
		for (const subscription of this.subscriptions) subscription.dispose()
	}
}

/** The Doctor's report as Markdown, to paste in an issue. */
export function reportMarkdown(report: DoctorReport): string {
	const lines = [`**VDev Doctor:** ${report.verdict}`, "", "| Check | Result |", "| --- | --- |"]
	for (const check of report.checks) {
		const cell = (text: string) => text.replace(/\|/g, "\\|")
		lines.push(`| ${statusIcon[check.status]} ${cell(check.label)} | ${cell(check.detail)} |`)
	}
	lines.push("", "| | |", "| --- | --- |")
	for (const fact of report.facts)
		lines.push(`| ${fact.label} | ${fact.value.replace(/\|/g, "\\|")} |`)
	return lines.join("\n")
}

export function escapeHtml(text: string): string {
	return text.replace(
		/[&<>"']/g,
		(ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] ?? ch,
	)
}
