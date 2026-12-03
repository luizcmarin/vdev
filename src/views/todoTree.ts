import * as path from "node:path"
import * as vscode from "vscode"
import { defaultMarkers, scanTodos, type Todo, todosInFile } from "../core/todos"

export type TodoNode = { kind: "file"; file: string } | { kind: "todo"; file: string; todo: Todo }

const markerIcons: Record<string, vscode.ThemeIcon> = {
	TODO: new vscode.ThemeIcon("checklist"),
	FIXME: new vscode.ThemeIcon("bug", new vscode.ThemeColor("problemsWarningIcon.foreground")),
	HACK: new vscode.ThemeIcon("flame"),
	NOTE: new vscode.ThemeIcon("note"),
	XXX: new vscode.ThemeIcon("warning", new vscode.ThemeColor("problemsWarningIcon.foreground")),
}

const isVFile = (file: string) => file.endsWith(".v") || file.endsWith(".vsh")

/** The TODOs view: every TODO, FIXME, HACK, NOTE and XXX in V comments, by
 * file. The project is read the first time the view is shown; after that a
 * save, a new file or a deleted one updates only that file. */
export class TodoTree implements vscode.TreeDataProvider<TodoNode>, vscode.Disposable {
	private readonly changed = new vscode.EventEmitter<TodoNode | undefined>()
	readonly onDidChangeTreeData = this.changed.event
	private readonly byFile = new Map<string, Todo[]>()
	private scanned = false
	private scanning: Promise<void> | undefined
	private generation = 0
	private view: vscode.TreeView<TodoNode> | undefined
	private readonly subscriptions: vscode.Disposable[]

	constructor() {
		const sources = vscode.workspace.createFileSystemWatcher("**/*.{v,vsh}")
		this.subscriptions = [
			sources,
			// A save is the moment a file's markers change; a change on disk from
			// outside (git checkout, another editor) arrives here too.
			sources.onDidChange((uri) => void this.update(uri.fsPath)),
			sources.onDidCreate((uri) => void this.update(uri.fsPath)),
			sources.onDidDelete((uri) => this.forget(uri.fsPath)),
			vscode.workspace.onDidSaveTextDocument((document) => {
				if (document.uri.scheme === "file" && isVFile(document.uri.fsPath)) {
					void this.update(document.uri.fsPath)
				}
			}),
			vscode.workspace.onDidChangeConfiguration((event) => {
				if (event.affectsConfiguration("vdev.todos.markers")) void this.rescan()
			}),
			vscode.workspace.onDidChangeWorkspaceFolders(() => void this.rescan()),
		]
	}

	/** Shows the view the tree draws into; the scan waits for it to be visible. */
	attach(view: vscode.TreeView<TodoNode>): void {
		this.view = view
		this.subscriptions.push(
			view.onDidChangeVisibility((event) => {
				if (event.visible && !this.scanned) void this.rescan()
			}),
		)
		if (view.visible) void this.rescan()
	}

	markers(): string[] {
		const configured = vscode.workspace.getConfiguration("vdev").get<unknown>("todos.markers")
		const list = Array.isArray(configured)
			? configured.filter(
					(item): item is string => typeof item === "string" && item.trim() !== "",
				)
			: []
		return list.length > 0 ? list : [...defaultMarkers]
	}

	/** Every marker found, file by file; scans first if it never did. */
	async all(): Promise<Map<string, Todo[]>> {
		if (!this.scanned) await this.rescan()
		else if (this.scanning) await this.scanning
		return this.byFile
	}

	/** Reads every V file of the workspace again. */
	rescan(): Promise<void> {
		const generation = ++this.generation
		const markers = this.markers()
		this.scanning = (async () => {
			if (this.view) this.view.message = "Looking for markers..."
			const found = new Map<string, Todo[]>()
			for (const folder of vscode.workspace.workspaceFolders ?? []) {
				if (folder.uri.scheme !== "file") continue
				const todos = await scanTodos(folder.uri.fsPath, {
					markers,
					cancelled: () => generation !== this.generation,
				})
				for (const [file, list] of todos) found.set(file, list)
			}
			if (generation !== this.generation) return
			this.byFile.clear()
			for (const [file, list] of found) this.byFile.set(file, list)
			this.scanned = true
			this.changedAll()
		})().finally(() => {
			if (generation === this.generation) this.scanning = undefined
		})
		return this.scanning
	}

	private async update(file: string): Promise<void> {
		if (!this.scanned || !isVFile(file)) return
		if (!vscode.workspace.getWorkspaceFolder(vscode.Uri.file(file))) return
		const todos = await todosInFile(file, this.markers())
		const before = this.byFile.get(file)
		if (todos.length === 0 && !before) return
		if (todos.length > 0) this.byFile.set(file, todos)
		else this.byFile.delete(file)
		this.changedAll()
	}

	private forget(file: string): void {
		if (this.byFile.delete(file)) this.changedAll()
	}

	private changedAll(): void {
		const count = [...this.byFile.values()].reduce((sum, list) => sum + list.length, 0)
		if (this.view) {
			this.view.badge =
				count > 0
					? { value: count, tooltip: `${count} marker${count === 1 ? "" : "s"}` }
					: undefined
			this.view.message =
				count === 0
					? `No ${this.markers().join(", ")} in the comments of V files.`
					: undefined
		}
		this.changed.fire(undefined)
	}

	private relative(file: string): string {
		const folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(file))
		if (!folder) return file
		const relative = path.relative(folder.uri.fsPath, file).split(path.sep).join("/")
		return (vscode.workspace.workspaceFolders ?? []).length > 1
			? `${folder.name}/${relative}`
			: relative
	}

	getChildren(node?: TodoNode): TodoNode[] {
		if (!node) {
			return [...this.byFile.keys()]
				.map((file) => ({ file, relative: this.relative(file) }))
				.sort((a, b) => a.relative.localeCompare(b.relative))
				.map(({ file }) => ({ kind: "file", file }))
		}
		if (node.kind === "file") {
			return (this.byFile.get(node.file) ?? []).map((todo) => ({
				kind: "todo",
				file: node.file,
				todo,
			}))
		}
		return []
	}

	getTreeItem(node: TodoNode): vscode.TreeItem {
		const uri = vscode.Uri.file(node.file)
		if (node.kind === "file") {
			const item = new vscode.TreeItem(uri, vscode.TreeItemCollapsibleState.Expanded)
			const dir = path.posix.dirname(this.relative(node.file))
			const count = this.byFile.get(node.file)?.length ?? 0
			item.description = `${dir === "." ? "" : `${dir} · `}${count}`
			return item
		}
		const { todo } = node
		const item = new vscode.TreeItem(todo.text ? `${todo.marker}: ${todo.text}` : todo.marker)
		item.description = `line ${todo.line + 1}`
		item.tooltip = `${this.relative(node.file)}:${todo.line + 1}\n${todo.marker}${todo.text ? `: ${todo.text}` : ""}`
		item.iconPath = markerIcons[todo.marker] ?? new vscode.ThemeIcon("circle-small")
		const range = new vscode.Range(
			todo.line,
			todo.character,
			todo.line,
			todo.character + todo.marker.length,
		)
		item.command = {
			command: "vscode.open",
			title: "Open",
			arguments: [uri, { selection: range } satisfies vscode.TextDocumentShowOptions],
		}
		return item
	}

	dispose(): void {
		this.generation++
		for (const subscription of this.subscriptions) subscription.dispose()
		this.changed.dispose()
	}
}
