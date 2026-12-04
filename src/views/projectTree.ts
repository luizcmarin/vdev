import * as fs from "node:fs"
import * as path from "node:path"
import * as vscode from "vscode"
import { type VMod, parseVMod } from "../core/vmod"
import {
	type LocalModule,
	localModules,
	type ModuleFolder,
	moduleFolders,
	type ResolvedDependency,
	resolveDependencies,
} from "../core/vmodules"
import type { Modules } from "../tools/modules"

/** What a project folder holds, read once per refresh. */
interface ProjectInfo {
	folder: vscode.WorkspaceFolder
	manifest?: string
	vmod?: VMod
	modules: LocalModule[]
	dependencies: ResolvedDependency[]
}

export type ProjectNode =
	| { kind: "folder"; info: ProjectInfo }
	| { kind: "manifest"; info: ProjectInfo }
	| { kind: "group"; info: ProjectInfo; group: "modules" | "dependencies" }
	| { kind: "module"; module: LocalModule }
	| { kind: "moduleFolder"; folder: ModuleFolder }
	| { kind: "file"; file: string }
	| {
			kind: "dependency"
			dependency: ResolvedDependency
			/** What the module commands (Update, Remove, Why) read. */
			moduleName: string
			/** What Install reads: as written in `v.mod`, with any `@version`. */
			spec: string
	  }

function readText(file: string): string | undefined {
	try {
		return fs.readFileSync(file, "utf8")
	} catch {
		return undefined
	}
}

/** The Project view: `v.mod`, the project's own modules and its dependencies. */
export class ProjectTree implements vscode.TreeDataProvider<ProjectNode>, vscode.Disposable {
	private readonly changed = new vscode.EventEmitter<ProjectNode | undefined>()
	readonly onDidChangeTreeData = this.changed.event
	private cache = new Map<string, ProjectInfo>()
	private readonly subscriptions: vscode.Disposable[]
	private timer: NodeJS.Timeout | undefined

	constructor(private readonly modules: Modules) {
		const manifests = vscode.workspace.createFileSystemWatcher("**/v.mod")
		const sources = vscode.workspace.createFileSystemWatcher("**/*.{v,vsh}", false, true, false)
		const later = () => this.refreshSoon()
		this.subscriptions = [
			manifests,
			sources,
			manifests.onDidChange(later),
			manifests.onDidCreate(later),
			manifests.onDidDelete(later),
			sources.onDidCreate(later),
			sources.onDidDelete(later),
			modules.onDidChange(() => this.refresh()),
			vscode.workspace.onDidChangeWorkspaceFolders(() => this.refresh()),
		]
	}

	refresh(): void {
		this.cache.clear()
		this.changed.fire(undefined)
	}

	/** Coalesces bursts (a checkout, a formatter run) into one refresh. */
	private refreshSoon(): void {
		clearTimeout(this.timer)
		this.timer = setTimeout(() => this.refresh(), 500)
	}

	private info(folder: vscode.WorkspaceFolder): ProjectInfo {
		const key = folder.uri.toString()
		const cached = this.cache.get(key)
		if (cached) return cached
		const root = folder.uri.fsPath
		const manifestPath = path.join(root, "v.mod")
		const text = readText(manifestPath)
		const vmod = text === undefined ? undefined : parseVMod(text)
		const info: ProjectInfo = {
			folder,
			modules: localModules(root),
			dependencies: resolveDependencies(vmod?.dependencies ?? [], root, this.modules.folder),
		}
		if (text !== undefined) info.manifest = manifestPath
		if (vmod) info.vmod = vmod
		this.cache.set(key, info)
		return info
	}

	getChildren(node?: ProjectNode): ProjectNode[] {
		if (!node) {
			const folders = vscode.workspace.workspaceFolders ?? []
			if (folders.length === 1)
				return this.projectChildren(this.info(folders[0] as vscode.WorkspaceFolder))
			return folders.map((folder) => ({ kind: "folder", info: this.info(folder) }))
		}
		switch (node.kind) {
			case "folder":
				return this.projectChildren(node.info)
			case "group":
				return node.group === "modules"
					? [
							...node.info.modules
								.filter((module) => !module.relative)
								.map((module): ProjectNode => ({ kind: "module", module })),
							...moduleFolders(node.info.modules).map((folder): ProjectNode => ({
								kind: "moduleFolder",
								folder,
							})),
						]
					: node.info.dependencies.map((dependency) => ({
							kind: "dependency",
							dependency,
							moduleName: dependency.name,
							spec: dependency.spec,
						}))
			case "module":
				return node.module.files.map((file) => ({ kind: "file", file }))
			case "moduleFolder":
				return [
					...node.folder.children.map((folder): ProjectNode => ({
						kind: "moduleFolder",
						folder,
					})),
					...(node.folder.module?.files ?? []).map((file): ProjectNode => ({
						kind: "file",
						file,
					})),
				]
			default:
				return []
		}
	}

	private projectChildren(info: ProjectInfo): ProjectNode[] {
		const children: ProjectNode[] = [{ kind: "manifest", info }]
		if (info.modules.length > 0) children.push({ kind: "group", info, group: "modules" })
		if (info.dependencies.length > 0)
			children.push({ kind: "group", info, group: "dependencies" })
		return children
	}

	getTreeItem(node: ProjectNode): vscode.TreeItem {
		switch (node.kind) {
			case "folder": {
				const item = new vscode.TreeItem(
					node.info.folder.name,
					vscode.TreeItemCollapsibleState.Expanded,
				)
				item.iconPath = vscode.ThemeIcon.Folder
				item.resourceUri = node.info.folder.uri
				return item
			}
			case "manifest":
				return manifestItem(node.info)
			case "group": {
				const list = node.group === "modules" ? node.info.modules : node.info.dependencies
				const missing =
					node.group === "dependencies"
						? node.info.dependencies.filter((dependency) => !dependency.dir).length
						: 0
				const item = new vscode.TreeItem(
					node.group === "modules" ? "Modules" : "Dependencies",
					node.group === "modules" && list.length > 8
						? vscode.TreeItemCollapsibleState.Collapsed
						: vscode.TreeItemCollapsibleState.Expanded,
				)
				item.description =
					missing > 0 ? `${list.length}, ${missing} not installed` : String(list.length)
				item.iconPath = new vscode.ThemeIcon(
					node.group === "modules" ? "symbol-namespace" : "package",
				)
				item.contextValue = node.group
				return item
			}
			case "module": {
				const module = node.module
				const item = new vscode.TreeItem(
					module.name,
					vscode.TreeItemCollapsibleState.Collapsed,
				)
				item.description = module.relative || "."
				item.tooltip = `${module.dir}\n${module.files.length} file${module.files.length === 1 ? "" : "s"}`
				item.iconPath = new vscode.ThemeIcon("symbol-namespace")
				item.contextValue = "module"
				return item
			}
			case "moduleFolder": {
				const { folder } = node
				const item = new vscode.TreeItem(
					folder.label,
					vscode.TreeItemCollapsibleState.Collapsed,
				)
				const module = folder.module
				if (module) {
					item.description = module.name
					item.tooltip = `${module.dir}
module ${module.name}, ${module.files.length} file${module.files.length === 1 ? "" : "s"}`
					item.iconPath = new vscode.ThemeIcon("symbol-namespace")
					item.contextValue = "module"
				} else {
					item.tooltip = folder.relative
					item.iconPath = vscode.ThemeIcon.Folder
				}
				return item
			}
			case "file": {
				const uri = vscode.Uri.file(node.file)
				const item = new vscode.TreeItem(uri)
				item.command = { command: "vscode.open", title: "Open", arguments: [uri] }
				return item
			}
			case "dependency":
				return dependencyItem(node.dependency)
		}
	}

	dispose(): void {
		clearTimeout(this.timer)
		for (const subscription of this.subscriptions) subscription.dispose()
		this.changed.dispose()
	}
}

function manifestItem(info: ProjectInfo): vscode.TreeItem {
	const vmod = info.vmod
	if (!info.manifest) {
		const item = new vscode.TreeItem(info.folder.name)
		item.description = "no v.mod"
		item.tooltip = "A v.mod names the module and lists its dependencies. `v init` writes one."
		item.iconPath = new vscode.ThemeIcon("folder")
		return item
	}
	const uri = vscode.Uri.file(info.manifest)
	const item = new vscode.TreeItem(vmod?.name || info.folder.name)
	item.description = vmod
		? vmod.version
			? `v${vmod.version.replace(/^v/i, "")}`
			: "no version in v.mod"
		: "v.mod does not parse"
	const tooltip = new vscode.MarkdownString()
	if (vmod) {
		if (vmod.description) tooltip.appendText(`${vmod.description}\n\n`)
		for (const [label, value] of [
			["Version", vmod.version],
			["License", vmod.license],
			["Author", vmod.author],
			["Repository", vmod.repoUrl],
		] as const) {
			if (value)
				tooltip.appendMarkdown(`**${label}:** `).appendText(value).appendMarkdown("  \n")
		}
	} else {
		tooltip.appendText("The file is not a `Module { ... }`.")
	}
	item.tooltip = tooltip
	item.iconPath = new vscode.ThemeIcon(vmod ? "package" : "warning")
	item.command = { command: "vscode.open", title: "Open v.mod", arguments: [uri] }
	item.contextValue = "manifest"
	return item
}

function dependencyItem(dependency: ResolvedDependency): vscode.TreeItem {
	const item = new vscode.TreeItem(dependency.name)
	const wanted = dependency.version ? `wants ${dependency.version}` : ""
	if (dependency.dir) {
		item.description =
			[dependency.installedVersion, wanted].filter(Boolean).join(", ") || "installed"
		item.tooltip = `${dependency.spec}\nInstalled in ${dependency.dir}`
		item.iconPath = new vscode.ThemeIcon("package")
		item.contextValue = "dependency"
		const manifest = path.join(dependency.dir, "v.mod")
		if (fs.existsSync(manifest)) {
			item.command = {
				command: "vscode.open",
				title: "Open v.mod",
				arguments: [vscode.Uri.file(manifest)],
			}
		}
	} else {
		item.description = ["not installed", wanted].filter(Boolean).join(", ")
		item.tooltip = `${dependency.spec}\nNot installed: use Install from the context menu, or \`v install\` in the project folder.`
		item.iconPath = new vscode.ThemeIcon(
			"warning",
			new vscode.ThemeColor("problemsWarningIcon.foreground"),
		)
		item.contextValue = "dependency.missing"
	}
	return item
}
