import { randomBytes } from "node:crypto"
import * as fs from "node:fs"
import * as path from "node:path"
import * as vscode from "vscode"
import { parseProfile, type ProfileEntry } from "../core/profile"
import { resolveV } from "../core/toolchain"

interface Message {
	type?: string
	index?: number
}

/** The functions of a `-profile` run as a table, in an editor tab. A click on
 * a row opens the function, found through the workspace symbols. */
export class ProfileView implements vscode.Disposable {
	private panel: vscode.WebviewPanel | undefined
	private entries: ProfileEntry[] = []

	constructor(private readonly context: vscode.ExtensionContext) {}

	/** The entries shown now, hottest first; for the tests. */
	get current(): readonly ProfileEntry[] {
		return this.entries
	}

	/** Modules that are V's own library, from the vlib folder of the V in use. */
	private libraryModules(entries: readonly ProfileEntry[]): Set<string> {
		const folder = vscode.workspace.workspaceFolders?.[0]
		const configured = vscode.workspace
			.getConfiguration("vdev", folder?.uri)
			.get<string>("executablePath", "")
		const executable = resolveV(configured, folder?.uri.fsPath)
		const library = new Set<string>(["builtin"])
		if (!executable) return library
		let root = path.dirname(executable)
		try {
			root = path.dirname(fs.realpathSync(executable))
		} catch {
			// Keep the folder as given.
		}
		for (const entry of entries) {
			if (entry.module === "main" || library.has(entry.module)) continue
			if (fs.existsSync(path.join(root, "vlib", ...entry.module.split(".")))) {
				library.add(entry.module)
			}
		}
		return library
	}

	show(text: string, target: string, cwd: string): void {
		this.entries = parseProfile(text)
		const library = this.libraryModules(this.entries)
		if (!this.panel) {
			this.panel = vscode.window.createWebviewPanel(
				"vdev.profile",
				"V Profile",
				vscode.ViewColumn.Active,
				{
					enableScripts: true,
					localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, "media")],
				},
			)
			this.panel.onDidDispose(() => {
				this.panel = undefined
			})
			this.panel.webview.onDidReceiveMessage((message: Message) => {
				if (message.type === "open" && typeof message.index === "number") {
					const entry = this.entries[message.index]
					if (entry) void this.open(entry)
				}
			})
		}
		this.panel.title = `V Profile: ${path.basename(target === "." ? cwd : target)}`
		this.panel.webview.html = this.html(this.panel.webview, library, target)
		this.panel.reveal()
	}

	/** Opens a profiled function: workspace symbols first (the project's own
	 * code), then any symbol with that name. */
	private async open(entry: ProfileEntry): Promise<void> {
		const symbols =
			(await vscode.commands.executeCommand<vscode.SymbolInformation[]>(
				"vscode.executeWorkspaceSymbolProvider",
				entry.symbol,
			)) ?? []
		const named = symbols.filter((symbol) => symbol.name === entry.symbol)
		const best =
			named.find((symbol) =>
				entry.receiver
					? symbol.containerName === entry.receiver ||
						symbol.containerName?.endsWith(entry.receiver)
					: !symbol.containerName || symbol.kind === vscode.SymbolKind.Function,
			) ?? named[0]
		if (!best) {
			void vscode.window.showInformationMessage(
				`${entry.vName} is not in the workspace: it is in the V library or generated code.`,
			)
			return
		}
		await vscode.window.showTextDocument(best.location.uri, {
			selection: best.location.range,
			viewColumn: vscode.ViewColumn.One,
		})
	}

	private html(webview: vscode.Webview, library: Set<string>, target: string): string {
		const nonce = randomBytes(16).toString("base64")
		const css = webview.asWebviewUri(
			vscode.Uri.joinPath(this.context.extensionUri, "media", "profile.css"),
		)
		const escape = (text: string) =>
			text.replace(
				/[&<>"']/g,
				(ch) =>
					({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] ??
					ch,
			)
		const totalOwn = this.entries.reduce((sum, entry) => sum + entry.ownMs, 0) || 1
		const rows = this.entries
			.map((entry, index) => {
				const share = (entry.ownMs / totalOwn) * 100
				return `<tr data-index="${index}" data-library="${library.has(entry.module)}" tabindex="0" title="${escape(entry.cName)}">
<td class="name"><span class="bar" style="width:${share.toFixed(1)}%"></span><span class="label">${escape(entry.vName)}</span></td>
<td>${escape(entry.module)}</td>
<td class="num" data-value="${entry.calls}">${entry.calls.toLocaleString("en-US")}</td>
<td class="num" data-value="${entry.ownMs}">${entry.ownMs.toFixed(3)}</td>
<td class="num" data-value="${share}">${share.toFixed(1)}%</td>
<td class="num" data-value="${entry.totalMs}">${entry.totalMs.toFixed(3)}</td>
<td class="num" data-value="${entry.perCallNs}">${entry.perCallNs.toLocaleString("en-US")}</td>
</tr>`
			})
			.join("")
		const csp = [
			"default-src 'none'",
			`style-src ${webview.cspSource} 'unsafe-inline'`,
			`script-src 'nonce-${nonce}'`,
		].join("; ")
		return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<link rel="stylesheet" href="${css.toString()}">
</head>
<body>
<header>
<h1>${escape(target)}</h1>
<p>${this.entries.length} functions. Own time is the time in the function itself; total time includes the functions it calls, so recursive functions count it more than once. Click a row to open the function.</p>
<label><input type="checkbox" id="library"> Show the V library (${[...library].sort().map(escape).join(", ")})</label>
</header>
<table>
<thead><tr>
<th data-sort="text">Function</th><th data-sort="text">Module</th><th data-sort="num">Calls</th>
<th data-sort="num" class="sorted">Own ms</th><th data-sort="num">Own %</th><th data-sort="num">Total ms</th><th data-sort="num">ns per call</th>
</tr></thead>
<tbody>${rows}</tbody>
</table>
<script nonce="${nonce}">
const vscode = acquireVsCodeApi()
const body = document.querySelector("tbody")
const toggle = document.getElementById("library")
function filter() {
	for (const row of body.rows) row.hidden = !toggle.checked && row.dataset.library === "true"
}
toggle.addEventListener("change", filter)
filter()
body.addEventListener("click", (event) => {
	const row = event.target.closest("tr")
	if (row) vscode.postMessage({ type: "open", index: Number(row.dataset.index) })
})
body.addEventListener("keydown", (event) => {
	const row = event.target.closest("tr")
	if (row && event.key === "Enter") vscode.postMessage({ type: "open", index: Number(row.dataset.index) })
})
for (const [column, header] of [...document.querySelectorAll("th")].entries()) {
	let descending = header.classList.contains("sorted")
	header.addEventListener("click", () => {
		descending = !descending
		for (const other of document.querySelectorAll("th")) other.classList.remove("sorted")
		header.classList.add("sorted")
		const numeric = header.dataset.sort === "num"
		const value = (row) => numeric ? Number(row.cells[column].dataset.value) : row.cells[column].textContent
		const rows = [...body.rows].sort((a, b) => {
			const x = value(a), y = value(b)
			const order = numeric ? x - y : String(x).localeCompare(String(y))
			return descending ? -order : order
		})
		body.append(...rows)
	})
}
</script>
</body>
</html>`
	}

	dispose(): void {
		this.panel?.dispose()
	}
}
