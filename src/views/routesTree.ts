import * as fs from "node:fs"
import * as path from "node:path"
import * as vscode from "vscode"
import {
	controllerPrefixes,
	findRoutes,
	middleEllipsis,
	routeUrl,
	serverPort,
	usesVeb,
	type VebRoute,
	withPrefixes,
} from "../core/routes"

const contextKey = "vdev.vebProject"

const methodIcons: Record<string, string> = {
	GET: "arrow-right",
	POST: "arrow-up",
	PUT: "arrow-swap",
	PATCH: "edit",
	DELETE: "trash",
}

/** The Routes view: the handlers of a veb app, by path. It appears when a V
 * file of the workspace imports veb (or vweb) and updates when one is saved. */
export class RoutesTree implements vscode.TreeDataProvider<VebRoute>, vscode.Disposable {
	private readonly changed = new vscode.EventEmitter<VebRoute | undefined>()
	readonly onDidChangeTreeData = this.changed.event
	private routes: VebRoute[] = []
	private port: number | undefined
	private timer: ReturnType<typeof setTimeout> | undefined
	private scanning: Promise<void> | undefined
	private readonly subscriptions: vscode.Disposable[]

	constructor() {
		const sources = vscode.workspace.createFileSystemWatcher("**/*.v")
		const later = () => {
			clearTimeout(this.timer)
			this.timer = setTimeout(() => void this.scan(), 300)
		}
		this.subscriptions = [
			sources,
			sources.onDidChange(later),
			sources.onDidCreate(later),
			sources.onDidDelete(later),
			vscode.workspace.onDidSaveTextDocument((document) => {
				if (document.languageId === "v") later()
			}),
			vscode.workspace.onDidChangeWorkspaceFolders(later),
			vscode.workspace.onDidChangeConfiguration((event) => {
				if (event.affectsConfiguration("vdev.routes")) this.changed.fire(undefined)
			}),
		]
		void this.scan()
	}

	/** The routes found by the last scan. */
	all(): Promise<VebRoute[]> {
		return (this.scanning ?? Promise.resolve()).then(() => this.routes)
	}

	/** Reads the V files that import veb, and the routes in them. */
	scan(): Promise<void> {
		this.scanning = this.read().finally(() => {
			this.scanning = undefined
		})
		return this.scanning
	}

	private async read(): Promise<void> {
		const files = await vscode.workspace.findFiles(
			"**/*.v",
			"{**/node_modules/**,**/.git/**,**/.v/**,**/modules/**}",
			5000,
		)
		const routes: VebRoute[] = []
		const prefixes = new Map<string, string>()
		let port: number | undefined
		for (const uri of files) {
			if (uri.fsPath.endsWith("_test.v")) continue
			let text: string
			try {
				text = await fs.promises.readFile(uri.fsPath, "utf8")
			} catch {
				continue
			}
			if (!usesVeb(text)) continue
			routes.push(...findRoutes(text, uri.fsPath))
			for (const [type, prefix] of controllerPrefixes(text)) prefixes.set(type, prefix)
			port ??= serverPort(text)
		}
		this.routes = withPrefixes(routes, prefixes)
		this.port = port
		void vscode.commands.executeCommand("setContext", contextKey, this.routes.length > 0)
		this.changed.fire(undefined)
	}

	/** Where the app answers: `vdev.routes.baseUrl`, else localhost at the
	 * port the code gives to `veb.run`, else 8080. */
	baseUrl(): string {
		const configured = vscode.workspace
			.getConfiguration("vdev.routes")
			.get<string>("baseUrl", "")
			.trim()
		return configured || `http://localhost:${this.port ?? 8080}`
	}

	getTreeItem(route: VebRoute): vscode.TreeItem {
		const item = new vscode.TreeItem(
			`${route.methods.join(", ")} ${middleEllipsis(route.path, 48)}`,
			vscode.TreeItemCollapsibleState.None,
		)
		const folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(route.file))
		const where = folder ? path.relative(folder.uri.fsPath, route.file) : route.file
		const destination = `${where.split(path.sep).join("/")}:${route.line + 1}`
		item.description = `${route.receiver}.${route.handler} → ${middleEllipsis(destination)}`
		item.tooltip = new vscode.MarkdownString(
			`**${route.methods.join(", ")}** \`${route.path}\`${route.host ? ` on host \`${route.host}\`` : ""}\n\n` +
				`Handled by \`${route.receiver}.${route.handler}\` in ${where}:${route.line + 1}`,
		)
		item.iconPath = new vscode.ThemeIcon(
			methodIcons[route.methods[0] ?? "GET"] ?? "symbol-method",
		)
		item.contextValue = routeUrl(this.baseUrl(), route) ? "route.openable" : "route"
		item.command = {
			title: "Open Handler",
			command: "vscode.open",
			arguments: [
				vscode.Uri.file(route.file),
				{
					selection: new vscode.Range(
						route.line,
						route.character,
						route.line,
						route.character + route.handler.length,
					),
				},
			],
		}
		return item
	}

	getChildren(route?: VebRoute): VebRoute[] {
		return route ? [] : this.routes
	}

	/** Opens a route in VS Code's Simple Browser; the app must be running. */
	async open(route: VebRoute | undefined): Promise<void> {
		const routes = await this.all()
		const target =
			route ??
			(
				await vscode.window.showQuickPick(
					routes
						.filter((candidate) => routeUrl(this.baseUrl(), candidate))
						.map((candidate) => ({
							label: candidate.path,
							description: `${candidate.receiver}.${candidate.handler}`,
							route: candidate,
						})),
					{ title: "Open a route in the Simple Browser" },
				)
			)?.route
		if (!target) return
		const url = routeUrl(this.baseUrl(), target)
		if (!url) {
			void vscode.window.showInformationMessage(
				`${target.path} needs parameters or is not a GET route: open it from the app.`,
			)
			return
		}
		await vscode.commands.executeCommand("simpleBrowser.show", url)
	}

	dispose(): void {
		clearTimeout(this.timer)
		for (const subscription of this.subscriptions) subscription.dispose()
		this.changed.dispose()
	}
}
