import * as vscode from "vscode"
import { changesCompiler, changesModules, isToolKind, type VToolKind } from "../core/vCommands"
import { type InstalledModule, installedModules, vmodulesPath } from "../core/vmodules"
import { runVTool, type VTaskDefinition } from "../run/vtasks"

/** The modules VPM installed, read from the VPM folder, and the commands that
 * install, update and remove them. Every command is a task, in its own
 * terminal; when one that changes the modules ends, the list is read again. */
export class Modules implements vscode.Disposable {
	private readonly changed = new vscode.EventEmitter<void>()
	/** Modules were installed, updated or removed. */
	readonly onDidChange = this.changed.event
	private readonly compilerChanged = new vscode.EventEmitter<void>()
	/** `v self` or `v up` finished. */
	readonly onDidChangeCompiler = this.compilerChanged.event
	private cache: InstalledModule[] | undefined
	private readonly subscriptions: vscode.Disposable[]

	constructor() {
		this.subscriptions = [
			vscode.tasks.onDidEndTaskProcess((event) => {
				const definition = event.execution.task.definition as Partial<VTaskDefinition>
				if (definition.type !== "vdev" || !isToolKind(definition.command)) return
				if (changesModules.has(definition.command)) this.refresh()
				if (changesCompiler.has(definition.command)) this.compilerChanged.fire()
			}),
			vscode.workspace.onDidChangeConfiguration((event) => {
				if (event.affectsConfiguration("vdev.executablePath")) this.refresh()
			}),
		]
	}

	/** Where VPM installs modules. */
	get folder(): string {
		return vmodulesPath()
	}

	installed(): InstalledModule[] {
		this.cache ??= installedModules(this.folder)
		return this.cache
	}

	refresh(): void {
		this.cache = undefined
		this.changed.fire()
	}

	dispose(): void {
		for (const subscription of this.subscriptions) subscription.dispose()
		this.changed.dispose()
		this.compilerChanged.dispose()
	}
}

/** A module name from the argument (a tree item or the panel pass one), else
 * from a pick among the installed modules. */
async function chooseModule(
	modules: Modules,
	argument: unknown,
	title: string,
): Promise<string | undefined> {
	if (typeof argument === "string" && argument) return argument
	const name = (argument as { moduleName?: unknown } | undefined)?.moduleName
	if (typeof name === "string" && name) return name
	const installed = modules.installed()
	if (installed.length === 0) {
		void vscode.window.showInformationMessage(`No modules installed in ${modules.folder}.`)
		return undefined
	}
	const chosen = await vscode.window.showQuickPick(
		installed.map((module) => ({
			label: module.importPath,
			description: module.version,
			detail: module.description || undefined,
		})),
		{ title },
	)
	return chosen?.label
}

/** Rebuild V, V Doctor, and the VPM commands. */
export function registerModuleCommands(modules: Modules): vscode.Disposable[] {
	const tool = (kind: VToolKind, args: string[] = []) => runVTool(kind, args)
	return [
		vscode.commands.registerCommand("vdev.rebuildV", () => tool("self")),
		vscode.commands.registerCommand("vdev.updateV", async () => {
			const update = "Update V"
			const answer = await vscode.window.showWarningMessage(
				"Update V with `v up`?",
				{
					modal: true,
					detail: "It pulls the latest commits of vlang/v into the V folder and rebuilds the compiler. To rebuild the checkout you have, use Rebuild V (`v self`).",
				},
				update,
			)
			if (answer === update) await tool("up")
		}),
		vscode.commands.registerCommand("vdev.doctorReport", () => tool("doctor")),
		vscode.commands.registerCommand("vdev.modules.install", async (argument?: unknown) => {
			const node = argument as { spec?: unknown; moduleName?: unknown } | undefined
			let name = typeof argument === "string" ? argument : undefined
			if (typeof node?.spec === "string") name ??= node.spec
			if (typeof node?.moduleName === "string") name ??= node.moduleName
			name ??= await vscode.window.showInputBox({
				title: "Install a V module",
				prompt: "A name from vpm.vlang.io (vsl, author.name) or a git URL; @version is optional",
				placeHolder: "vsl",
				validateInput: (value) => (value.trim() ? undefined : "Type a module name or URL."),
			})
			if (name?.trim()) await tool("install", name.trim().split(/\s+/))
		}),
		vscode.commands.registerCommand("vdev.modules.search", async () => {
			const words = await vscode.window.showInputBox({
				title: "Search vpm.vlang.io",
				prompt: "Words to look for in module names and descriptions",
				validateInput: (value) =>
					value.trim() ? undefined : "Type something to look for.",
			})
			if (words?.trim()) await tool("search", words.trim().split(/\s+/))
		}),
		vscode.commands.registerCommand("vdev.modules.outdated", () => tool("outdated")),
		vscode.commands.registerCommand("vdev.modules.upgrade", () => tool("upgrade")),
		vscode.commands.registerCommand("vdev.modules.update", async (argument?: unknown) => {
			const name = await chooseModule(modules, argument, "Update a module")
			if (name) await tool("update", [name])
		}),
		vscode.commands.registerCommand("vdev.modules.why", async (argument?: unknown) => {
			const name = await chooseModule(modules, argument, "Why is this module here?")
			if (name) await tool("why", [name])
		}),
		vscode.commands.registerCommand("vdev.modules.remove", async (argument?: unknown) => {
			const name = await chooseModule(modules, argument, "Remove a module")
			if (!name) return
			const remove = "Remove"
			const answer = await vscode.window.showWarningMessage(
				`Remove the module ${name}?`,
				{ modal: true, detail: "`v remove` deletes its folder." },
				remove,
			)
			if (answer === remove) await tool("remove", [name])
		}),
	]
}
