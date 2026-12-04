import * as vscode from "vscode"
import { registerAbout } from "./about"
import { warnAboutConflicts } from "./conflict"
import type { VEngine } from "./core/engine"
import type { VebRoute } from "./core/routes"
import type { VProbe } from "./core/toolchain"
import { registerExtraLanguageFeatures } from "./language/extras"
import { registerLanguageFeatures } from "./language/features"
import { MarkdownChecks } from "./language/markdown"
import { PanelView } from "./panel/panelView"
import { registerRunCommands } from "./run/commands"
import { registerDebugging } from "./run/debug"
import { VTesting } from "./run/testing"
import type { Profiles } from "./run/vtasks"
import { ToolchainStatus } from "./statusBar"
import { registerThemeSwitch } from "./themeSwitch"
import { Doctor } from "./tools/doctor"
import { registerDuplicates } from "./tools/duplicates"
import { Modules, registerModuleCommands } from "./tools/modules"
import type { ProfileView } from "./tools/profileView"
import { registerTools } from "./tools/tools"
import { Vectorizer } from "./tools/vectorize"
import { ProjectTree } from "./views/projectTree"
import { RoutesTree } from "./views/routesTree"
import { TodoTree } from "./views/todoTree"
import { registerVRepo, type VRepo } from "./vrepo/vrepo"

/** What the extension hands to `getExtension(...).exports`; the integration
 * tests read it. */
export interface VDevApi {
	toolchain(): VProbe | undefined
	refreshToolchain(): Promise<VProbe>
	/** The language engine behind hover, definition, diagnostics... */
	engine: VEngine
	/** The V tests in the Testing view. */
	tests: VTesting
	profiles: Profiles
	doctor: Doctor
	modules: Modules
	panel: PanelView
	project: ProjectTree
	todos: TodoTree
	routes: RoutesTree
	profile: ProfileView
	/** The V Repo tab (a checkout of vlang/v). */
	repo: VRepo
	/** `v check-md` as you type (`vdev.markdown.check`). */
	markdown: MarkdownChecks
	/** Image to SVG (`vdev.vectorize.enabled`). */
	vectorizer: Vectorizer
}

/** How long after activation the Doctor probes, so it does not compete with
 * the first checks of the language features. */
const doctorDelayMs = 3000

export function activate(context: vscode.ExtensionContext): VDevApi {
	const status = new ToolchainStatus()
	const output = vscode.window.createOutputChannel("VDev", { log: true })
	const profiles = registerRunCommands(context)
	const doctor = new Doctor()
	const modules = new Modules()
	const repo = registerVRepo(context)
	const panel = new PanelView(context, profiles, doctor, modules, repo)
	const project = new ProjectTree(modules)
	const todos = new TodoTree()
	const todoView = vscode.window.createTreeView("vdev.todos", {
		treeDataProvider: todos,
		showCollapseAll: true,
	})
	todos.attach(todoView)
	const routes = new RoutesTree()
	const testing = new VTesting(profiles)
	const markdown = new MarkdownChecks()
	const vectorizer = new Vectorizer(context, output)
	registerDebugging(context, output)
	const refreshToolchain = () => {
		void status.refresh()
		void doctor.refresh()
	}
	const doctorTimer = setTimeout(() => void doctor.ensure(), doctorDelayMs)
	context.subscriptions.push(
		status,
		output,
		testing,
		markdown,
		vectorizer,
		doctor,
		modules,
		panel,
		project,
		todos,
		todoView,
		{ dispose: () => clearTimeout(doctorTimer) },
		vscode.window.registerWebviewViewProvider(PanelView.id, panel),
		vscode.window.registerTreeDataProvider("vdev.project", project),
		...registerModuleCommands(modules),
		registerAbout(context, () => status.current),
		...registerThemeSwitch(),
		vscode.commands.registerCommand("vdev.help", () =>
			vscode.commands.executeCommand(
				"markdown.showPreview",
				vscode.Uri.joinPath(context.extensionUri, "HELP.md"),
			),
		),
		vscode.commands.registerCommand("vdev.refreshToolchain", refreshToolchain),
		vscode.commands.registerCommand("vdev.doctor", async () => {
			await panel.showTab("environment")
			await doctor.refresh()
		}),
		vscode.commands.registerCommand("vdev.project.refresh", () => project.refresh()),
		vscode.commands.registerCommand("vdev.todos.refresh", () => todos.rescan()),
		routes,
		vscode.window.registerTreeDataProvider("vdev.routes", routes),
		vscode.commands.registerCommand("vdev.routes.refresh", () => routes.scan()),
		vscode.commands.registerCommand("vdev.routes.open", (route?: VebRoute) =>
			routes.open(route),
		),
		doctor.onDidChange(() => void adviseGdb(context, doctor)),
		doctor.onDidChange(() => status.setDoctor(doctor.report)),
		modules.onDidChangeCompiler(refreshToolchain),
		vscode.workspace.onDidChangeConfiguration((event) => {
			if (event.affectsConfiguration("vdev.executablePath")) refreshToolchain()
			else if (event.affectsConfiguration("vdev.debug")) void doctor.refresh()
		}),
		vscode.workspace.onDidChangeWorkspaceFolders(() => panel.render()),
	)
	// Activation happens only for V workspaces and V files (package.json), so
	// the V commands and views can show from here on.
	void vscode.commands.executeCommand("setContext", "vdev.vProject", true)
	const engine = registerLanguageFeatures(context, output, (running) => status.setBusy(running))
	registerExtraLanguageFeatures(context)
	const tools = registerTools(context)
	context.subscriptions.push(registerDuplicates(context))
	void status.refresh()
	void warnAboutConflicts(context)
	return {
		toolchain: () => status.current,
		refreshToolchain: () => status.refresh(),
		engine,
		tests: testing,
		profiles,
		doctor,
		modules,
		panel,
		project,
		todos,
		routes,
		profile: tools.profile,
		repo,
		markdown,
		vectorizer,
	}
}

const gdbAdviceKey = "vdev.gdbAdvice.dismissed"

/** Says once a session, when the Doctor finds it, that there is no GDB or
 * that the GDB found came with another program, with how to install one for
 * V. "Don't Show Again" is kept for good; the Doctor keeps showing it. */
async function adviseGdb(context: vscode.ExtensionContext, doctor: Doctor): Promise<void> {
	const check = doctor.report?.checks.find((candidate) => candidate.label === "GDB")
	if (!check || check.status === "ok" || context.globalState.get<boolean>(gdbAdviceKey)) return
	if (adviseGdb.shown) return
	adviseGdb.shown = true
	const open = "Open Doctor"
	const never = "Don't Show Again"
	const answer = await vscode.window.showWarningMessage(
		`VDev: ${check.detail} ${check.advice}`,
		open,
		never,
	)
	if (answer === open) await vscode.commands.executeCommand("vdev.doctor")
	if (answer === never) await context.globalState.update(gdbAdviceKey, true)
}
adviseGdb.shown = false

export function deactivate(): void {}
