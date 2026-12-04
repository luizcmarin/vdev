/** The commands of the Tools tab after the Doctor and the modules: new
 * projects, docs, the REPL, the scratch file, generated C, profiling, timing,
 * comparing, reducing and reporting, conversions, and the agents' MCP server.
 *
 * Command lines come from `core/vTools.ts`. A tool you watch (a profile run,
 * `v reduce`, `v bug`) runs as a task in its own terminal; a tool whose answer
 * VDev reads (`v where`, `v doc`, `-o x.c`) runs in the background with a
 * progress notification. */

import { execFile } from "node:child_process"
import * as fs from "node:fs"
import * as path from "node:path"
import * as vscode from "vscode"
import { formatWithV } from "../core/format"
import { jsonToV } from "../core/jsonToV"
import { launchCommand } from "../core/runner"
import { resolveV } from "../core/toolchain"
import { programTarget, targetFrom } from "../core/vCommands"
import { documentSymbols, enclosingFunction, moduleName } from "../core/vSource"
import {
	bin2vArgs,
	bugArgs,
	cNameCandidates,
	docArgs,
	findCDefinition,
	generatedCArgs,
	ggMain,
	initProjectArgs,
	newProjectArgs,
	parseSkills,
	parseWhere,
	playgroundUrl,
	profileArgs as profileRunArgs,
	type ProjectTemplate,
	projectNameProblem,
	reduceArgs,
	repeatArgs,
	timingsArgs,
	translateArgs,
	vlibDocsArgs,
	type WhereHit,
	type WhereKind,
	whereArgs,
	whereKinds,
} from "../core/vTools"
import { runVArgs, taskEnded } from "../run/vtasks"
import { ProfileView } from "./profileView"

/** Runs `v` and returns what it printed; never rejects. */
export function runV(
	executable: string,
	args: readonly string[],
	cwd: string,
	timeoutMs = 120_000,
): Promise<{ stdout: string; stderr: string; code: number }> {
	const launch = launchCommand(executable, args)
	return new Promise((resolve) => {
		execFile(
			launch.command,
			launch.args,
			{
				cwd,
				timeout: timeoutMs,
				windowsHide: true,
				windowsVerbatimArguments: launch.verbatim,
				maxBuffer: 64 * 1024 * 1024,
				// No terminal: `v new` and `v init` take their defaults.
				env: { ...process.env, VCOLORS: "never" },
			},
			(error, stdout, stderr) => {
				const code =
					error && typeof (error as { code?: unknown }).code === "number"
						? ((error as { code: number }).code as number)
						: error
							? 1
							: 0
				resolve({ stdout: String(stdout), stderr: String(stderr), code })
			},
		)
	})
}

/** The workspace folder for `uri`, else the first one. */
function folderFor(uri?: vscode.Uri): vscode.WorkspaceFolder | undefined {
	return (
		(uri && vscode.workspace.getWorkspaceFolder(uri)) ?? vscode.workspace.workspaceFolders?.[0]
	)
}

/** The `v` for `uri`; tells the user when there is none. */
function vExecutable(uri?: vscode.Uri): string | undefined {
	const folder = folderFor(uri)
	const configured = vscode.workspace
		.getConfiguration("vdev", folder?.uri)
		.get<string>("executablePath", "")
	const executable = resolveV(configured, folder?.uri.fsPath)
	if (!executable) {
		void vscode.window.showErrorMessage(
			"VDev cannot find the V compiler. Install V or set `vdev.executablePath`.",
		)
	}
	return executable
}

/** The active V file, saved; or undefined after saying why. */
async function activeVFile(purpose: string): Promise<vscode.TextDocument | undefined> {
	const document = vscode.window.activeTextEditor?.document
	if (!document || document.languageId !== "v") {
		void vscode.window.showInformationMessage(`Open a V file to ${purpose}.`)
		return undefined
	}
	if (document.uri.scheme !== "file") {
		void vscode.window.showInformationMessage(`Save the file first to ${purpose}.`)
		return undefined
	}
	if (document.isDirty) await document.save()
	return document
}

/** `cwd` and the program target (file or folder) of a V file. */
function programOf(document: vscode.TextDocument): { cwd: string; target: string } {
	const folder = folderFor(document.uri)
	const cwd = folder?.uri.fsPath ?? path.dirname(document.uri.fsPath)
	return { cwd, target: targetFrom(cwd, programTarget(document.uri.fsPath)) }
}

/** A folder of VDev's own (generated C, docs, profiles, scratch files). */
function storage(context: vscode.ExtensionContext, ...parts: string[]): string {
	const dir = path.join(context.globalStorageUri.fsPath, ...parts)
	fs.mkdirSync(dir, { recursive: true })
	return dir
}

function withProgress<T>(title: string, task: () => Promise<T>): Thenable<T> {
	return vscode.window.withProgress(
		{ location: vscode.ProgressLocation.Notification, title },
		task,
	)
}

/** What `v` said, cut to fit a notification. */
function failure(output: { stdout: string; stderr: string }): string {
	const text = `${output.stderr}\n${output.stdout}`.trim()
	const lines = text.split(/\r?\n/).filter(Boolean)
	return lines.slice(-6).join("\n") || "no output"
}

const templates: { label: string; description: string; template: ProjectTemplate }[] = [
	{ label: "Program", description: "v new --bin: a program with fn main", template: "bin" },
	{ label: "Library", description: "v new --lib: a module to import", template: "lib" },
	{ label: "Web app", description: "v new --web: a veb server", template: "web" },
	{ label: "Graphics", description: "a program with a gg window", template: "gg" },
]

async function pickTemplate(title: string): Promise<ProjectTemplate | undefined> {
	return (await vscode.window.showQuickPick(templates, { title }))?.template
}

const agentsMd = () =>
	vscode.workspace.getConfiguration("vdev.newProject").get<boolean>("agentsMd", false)

/** What a command may be given instead of asking (the tests give it). */
interface NewProjectRequest {
	template: ProjectTemplate
	name: string
	parent: string
}

/** New Project: `v new` in a folder you pick, then open it. Returns the
 * folder it made. */
async function newProject(given?: NewProjectRequest): Promise<string | undefined> {
	const template = given?.template ?? (await pickTemplate("New V project"))
	if (!template) return
	const name =
		given?.name ??
		(await vscode.window.showInputBox({
			title: "New V project",
			prompt: "The project's name: its folder and its module",
			validateInput: projectNameProblem,
		}))
	if (!name) return
	const parent = given
		? [vscode.Uri.file(given.parent)]
		: await vscode.window.showOpenDialog({
				title: `Where to create the folder ${name}`,
				canSelectFolders: true,
				canSelectFiles: false,
				openLabel: "Create Here",
				defaultUri: vscode.workspace.workspaceFolders?.[0]
					? vscode.Uri.file(path.dirname(vscode.workspace.workspaceFolders[0].uri.fsPath))
					: undefined,
			})
	const parentDir = parent?.[0]?.fsPath
	if (!parentDir) return
	const projectDir = path.join(parentDir, name.trim())
	if (fs.existsSync(projectDir)) {
		void vscode.window.showWarningMessage(`${projectDir} already exists.`)
		return
	}
	const executable = vExecutable()
	if (!executable) return
	const result = await withProgress(`Creating ${name}...`, () =>
		runV(executable, newProjectArgs(name.trim(), template, agentsMd()), parentDir),
	)
	if (result.code !== 0 || !fs.existsSync(projectDir)) {
		void vscode.window.showErrorMessage(`v new failed: ${failure(result)}`)
		return
	}
	if (template === "gg") fs.writeFileSync(path.join(projectDir, "main.v"), ggMain)
	if (given) return projectDir
	const open = "Open Folder"
	const add = "Add to Workspace"
	const answer = await vscode.window.showInformationMessage(`Created ${projectDir}.`, open, add)
	const uri = vscode.Uri.file(projectDir)
	if (answer === open) await vscode.commands.executeCommand("vscode.openFolder", uri)
	if (answer === add) {
		vscode.workspace.updateWorkspaceFolders(vscode.workspace.workspaceFolders?.length ?? 0, 0, {
			uri,
		})
	}
	return projectDir
}

/** Init Project: `v init` in the workspace folder. */
async function initProject(): Promise<void> {
	const folder = vscode.workspace.workspaceFolders?.[0]
	if (!folder) {
		void vscode.window.showInformationMessage("Open a folder to set up as a V project.")
		return
	}
	const template = await pickTemplate(`Set up ${folder.name} as a V project`)
	if (!template) return
	const executable = vExecutable(folder.uri)
	if (!executable) return
	const result = await withProgress("v init...", () =>
		runV(executable, initProjectArgs(template, agentsMd()), folder.uri.fsPath),
	)
	if (result.code !== 0) {
		void vscode.window.showErrorMessage(`v init failed: ${failure(result)}`)
		return
	}
	const main = path.join(folder.uri.fsPath, "main.v")
	if (template === "gg") {
		// Read and rewrite through one handle: only the file `v init` made.
		let handle: number | undefined
		try {
			handle = fs.openSync(main, "r+")
			const text = fs.readFileSync(handle, "utf8")
			if (/println\('Hello World!'\)/.test(text) && text.split("\n").length < 12) {
				fs.ftruncateSync(handle, 0)
				fs.writeSync(handle, ggMain, 0)
			}
		} catch {
			// No main.v: nothing to replace.
		} finally {
			if (handle !== undefined) fs.closeSync(handle)
		}
	}
	const vmod = path.join(folder.uri.fsPath, "v.mod")
	if (fs.existsSync(vmod)) await vscode.window.showTextDocument(vscode.Uri.file(vmod))
}

/** Module Docs: `v doc` of the active file's module, or of a module you name,
 * shown in VS Code's Markdown preview. */
async function moduleDocs(
	context: vscode.ExtensionContext,
	given?: string,
): Promise<string | undefined> {
	const document = vscode.window.activeTextEditor?.document
	const here =
		document?.languageId === "v" && document.uri.scheme === "file"
			? path.dirname(document.uri.fsPath)
			: undefined
	const items: (vscode.QuickPickItem & { target: string })[] = []
	if (here) {
		items.push({
			label: `$(file-code) ${path.basename(here)}`,
			description: "The module of the active file",
			target: here,
		})
	}
	items.push({
		label: "$(search) Another module...",
		description: "os, net.http, vsl...",
		target: "",
	})
	let target =
		given ??
		(items.length === 1
			? ""
			: (await vscode.window.showQuickPick(items, { title: "Docs of a module" }))?.target)
	if (target === undefined) return
	if (!target) {
		target =
			(
				await vscode.window.showInputBox({
					title: "Docs of a module",
					prompt: "A module name, as you import it",
					placeHolder: "os",
					validateInput: (value) =>
						/^[\w.]+$/.test(value.trim()) ? undefined : "Type a module name.",
				})
			)?.trim() ?? ""
		if (!target) return
	}
	const executable = vExecutable(document?.uri)
	if (!executable) return
	const name = path.isAbsolute(target) ? path.basename(target) : target
	const output = path.join(storage(context, "docs"), `${name.replace(/[^\w.-]/g, "_")}.md`)
	const cwd = folderFor(document?.uri)?.uri.fsPath ?? path.dirname(output)
	const result = await withProgress(`v doc ${name}...`, () =>
		runV(executable, docArgs(target), cwd),
	)
	if (result.code !== 0 || !result.stdout.trim()) {
		void vscode.window.showErrorMessage(`v doc failed: ${failure(result)}`)
		return
	}
	fs.writeFileSync(output, result.stdout)
	await vscode.commands.executeCommand("markdown.showPreview", vscode.Uri.file(output))
	return output
}

/** V Library Docs: the whole vlib as HTML pages, built once per V version and
 * opened in the browser (offline). */
async function vlibDocs(context: vscode.ExtensionContext): Promise<void> {
	const executable = vExecutable()
	if (!executable) return
	const version = await runV(executable, ["version"], path.dirname(executable), 20_000)
	const tag = (version.stdout.trim().replace(/^V\s*/, "") || "unknown").replace(/[^\w.-]+/g, "-")
	const dir = path.join(storage(context, "vlib-docs"), tag)
	const index = path.join(dir, "index.html")
	if (!fs.existsSync(index)) {
		fs.mkdirSync(dir, { recursive: true })
		const execution = await runVArgs({
			name: "V Library Docs",
			kind: "vlib-docs",
			args: vlibDocsArgs(dir),
			cwd: path.dirname(executable),
		})
		if (!execution) return
		void vscode.window.showInformationMessage(
			"Building the V library docs (a minute or two, once per V version)...",
		)
		const code = await taskEnded(execution)
		if (code !== 0 || !fs.existsSync(index)) {
			void vscode.window.showErrorMessage(
				"v doc could not build the library docs; see its terminal.",
			)
			return
		}
	}
	await vscode.env.openExternal(vscode.Uri.file(index))
}

/** Find in V: `v where` for a symbol, in the project and the V library. */
async function findWithWhere(given?: {
	kind: WhereKind
	name: string
}): Promise<WhereHit[] | undefined> {
	const editor = vscode.window.activeTextEditor
	const word =
		editor?.document.languageId === "v"
			? editor.document.getText(
					editor.document.getWordRangeAtPosition(editor.selection.active) ??
						editor.selection,
				)
			: ""
	const kind =
		given?.kind ??
		((
			await vscode.window.showQuickPick(
				whereKinds.map((label) => ({ label })),
				{ title: "v where: what kind of symbol?" },
			)
		)?.label as WhereKind | undefined)
	if (!kind) return
	const name = (
		given?.name ??
		(await vscode.window.showInputBox({
			title: `v where ${kind}`,
			value: /^\w+$/.test(word) ? word : "",
			prompt:
				kind === "method"
					? "Type.method"
					: "The name; add `-mod math` style with a space to limit to a module",
		}))
	)?.trim()
	if (!name) return
	const [symbol, module] = name.split(/\s+-mod\s+|\s+/)
	const folder = folderFor(editor?.document.uri)
	const executable = vExecutable(editor?.document.uri)
	if (!executable || !symbol) return
	const cwd = folder?.uri.fsPath ?? path.dirname(executable)
	const result = await withProgress(`v where ${kind} ${symbol}...`, () =>
		runV(executable, whereArgs(kind, symbol, module), cwd),
	)
	const hits = parseWhere(result.stdout, cwd)
	if (given) return hits
	if (hits.length === 0) {
		void vscode.window.showInformationMessage(`v where found no ${kind} ${symbol}.`)
		return
	}
	const chosen = await vscode.window.showQuickPick(
		hits.map((hit) => ({
			label: hit.text,
			description: `${vscode.workspace.asRelativePath(hit.file)}:${hit.line + 1}`,
			hit,
		})),
		{ title: `v where ${kind} ${symbol}: ${hits.length} found`, matchOnDescription: true },
	)
	if (!chosen) return
	await vscode.window.showTextDocument(vscode.Uri.file(chosen.hit.file), {
		selection: new vscode.Range(chosen.hit.line, 0, chosen.hit.line, 0),
	})
	return hits
}

/** The V REPL, in a terminal of its own. */
class Repl implements vscode.Disposable {
	private terminal: vscode.Terminal | undefined
	private readonly listener = vscode.window.onDidCloseTerminal((closed) => {
		if (closed === this.terminal) this.terminal = undefined
	})

	open(): vscode.Terminal | undefined {
		if (this.terminal) {
			this.terminal.show()
			return this.terminal
		}
		const executable = vExecutable()
		if (!executable) return undefined
		this.terminal = vscode.window.createTerminal({
			name: "V REPL",
			shellPath: executable,
			shellArgs: ["repl"],
			cwd: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath,
			iconPath: new vscode.ThemeIcon("terminal"),
		})
		this.terminal.show()
		return this.terminal
	}

	/** The selection (or the line under the cursor) into the REPL. */
	send(): void {
		const editor = vscode.window.activeTextEditor
		if (!editor) return
		const text = editor.selection.isEmpty
			? editor.document.lineAt(editor.selection.active.line).text
			: editor.document.getText(editor.selection)
		const terminal = this.open()
		if (!terminal || !text.trim()) return
		terminal.sendText(text.replace(/\r\n/g, "\n"), true)
	}

	dispose(): void {
		this.listener.dispose()
		this.terminal?.dispose()
	}
}

const scratchTemplate = "fn main() {\n\tprintln('Hello from a V scratch file')\n}\n"

/** A scratch file: a V program outside the project, kept between sessions. */
async function newScratch(context: vscode.ExtensionContext): Promise<void> {
	const dir = storage(context, "scratch")
	let n = 1
	while (fs.existsSync(path.join(dir, `scratch_${n}.v`))) n++
	const existing = fs
		.readdirSync(dir)
		.filter((name) => name.endsWith(".v"))
		.sort()
	let file = path.join(dir, `scratch_${n}.v`)
	if (existing.length > 0) {
		const chosen = await vscode.window.showQuickPick(
			[
				{ label: "$(add) New scratch file", file },
				...existing.map((name) => ({ label: name, file: path.join(dir, name) })),
			],
			{ title: "V scratch files (outside the project)" },
		)
		if (!chosen) return
		file = chosen.file
	}
	try {
		// `wx`: an existing scratch file is opened as it is, never rewritten.
		fs.writeFileSync(file, scratchTemplate, { flag: "wx" })
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error
	}
	await vscode.window.showTextDocument(vscode.Uri.file(file))
}

/** Share on Playground: opens play.vlang.io with the code in the address. */
async function shareOnPlayground(): Promise<void> {
	const editor = vscode.window.activeTextEditor
	if (!editor || editor.document.languageId !== "v") {
		void vscode.window.showInformationMessage("Open a V file to share it.")
		return
	}
	const code = editor.selection.isEmpty
		? editor.document.getText()
		: editor.document.getText(editor.selection)
	const open = "Open Playground"
	const answer = await vscode.window.showInformationMessage(
		`Open the V Playground with ${editor.selection.isEmpty ? "this file" : "the selection"}?`,
		{
			modal: true,
			detail: "The code goes in the address of play.vlang.io and is read by your browser. It is stored on the playground's server only if you press Share there.",
		},
		open,
	)
	if (answer === open) await vscode.env.openExternal(vscode.Uri.parse(playgroundUrl(code), true))
}

/** View Generated C: the C of the active program, beside it, at the
 * function under the cursor. */
async function viewGeneratedC(context: vscode.ExtensionContext): Promise<void> {
	const document = await activeVFile("see its C")
	if (!document) return
	const executable = vExecutable(document.uri)
	if (!executable) return
	const { cwd, target } = programOf(document)
	const output = path.join(
		storage(context, "c"),
		`${path.basename(document.uri.fsPath).replace(/\.\w+$/, "")}.c`,
	)
	const result = await withProgress(`v -o ${path.basename(output)} ${target}...`, () =>
		runV(executable, generatedCArgs(target, output), cwd),
	)
	if (result.code !== 0 || !fs.existsSync(output)) {
		void vscode.window.showErrorMessage(
			`V could not translate ${target} to C: ${failure(result)}`,
		)
		return
	}
	let line: number | undefined
	const cursor = vscode.window.activeTextEditor?.selection.active.line
	if (cursor !== undefined) {
		const source = document.getText()
		const fn = enclosingFunction(documentSymbols(source), cursor)
		if (fn) {
			// A method's detail is its receiver type in parentheses: `(User)`.
			const receiver = fn.kind === "method" ? fn.detail.replace(/[()]/g, "") : undefined
			const name = fn.name.includes(".") ? (fn.name.split(".").pop() as string) : fn.name
			line = findCDefinition(
				fs.readFileSync(output, "utf8"),
				cNameCandidates(moduleName(source) || "main", name, receiver || undefined),
			)
		}
	}
	const c = await vscode.workspace.openTextDocument(vscode.Uri.file(output))
	await vscode.window.showTextDocument(c, {
		viewColumn: vscode.ViewColumn.Beside,
		preview: true,
		selection: line !== undefined ? new vscode.Range(line, 0, line, 0) : undefined,
	})
}

/** Profile: run with `-profile`, then the table of the hot functions. */
async function profile(context: vscode.ExtensionContext, view: ProfileView): Promise<void> {
	const document = await activeVFile("profile it")
	if (!document) return
	const { cwd, target } = programOf(document)
	const output = path.join(storage(context, "profiles"), "profile.txt")
	fs.rmSync(output, { force: true })
	const execution = await runVArgs({
		name: "Profile",
		kind: "profile",
		args: profileRunArgs(target, output),
		cwd,
		folder: folderFor(document.uri),
		problemMatchers: ["$vdev"],
	})
	if (!execution) return
	await taskEnded(execution)
	if (!fs.existsSync(output)) {
		void vscode.window.showWarningMessage(
			"The program left no profile: it did not build, or it did not exit normally.",
		)
		return
	}
	view.show(fs.readFileSync(output, "utf8"), target, cwd)
}

/** Compile Timings: how long each stage of the compiler takes. */
async function compileTimings(context: vscode.ExtensionContext): Promise<void> {
	const document = await activeVFile("time its build")
	if (!document) return
	const { cwd, target } = programOf(document)
	const output = path.join(
		storage(context, "timings"),
		process.platform === "win32" ? "build.exe" : "build",
	)
	await runVArgs({
		name: "Compile Timings",
		kind: "timings",
		args: timingsArgs(target, output),
		cwd,
		folder: folderFor(document.uri),
		problemMatchers: ["$vdev"],
	})
}

/** Compare Commands: `v repeat`, each command several times, with statistics. */
async function compareCommands(context: vscode.ExtensionContext): Promise<void> {
	const memory = context.workspaceState
	const ask = async (title: string, key: string, fallback: string) => {
		const value = await vscode.window.showInputBox({
			title,
			value: memory.get<string>(key, fallback),
			prompt: "A whole command line, e.g. `v -prod run .` or `./app_old`",
		})
		if (value?.trim()) await memory.update(key, value.trim())
		return value?.trim()
	}
	const first = await ask("Compare: first command", "vdev.compare.first", "v -o /tmp/a .")
	if (!first) return
	const second = await ask(
		"Compare: second command",
		"vdev.compare.second",
		"v -prod -o /tmp/b .",
	)
	if (!second) return
	const runs = await vscode.window.showInputBox({
		title: "Compare: runs of each",
		value: "10",
		validateInput: (value) =>
			/^\d+$/.test(value) && Number(value) > 0 ? undefined : "A number.",
	})
	if (!runs) return
	await runVArgs({
		name: "Compare Commands",
		kind: "repeat",
		args: repeatArgs([first, second], Number(runs)),
	})
}

/** Reduce: `v reduce` on the active file, for a compiler bug report. */
async function reduce(): Promise<void> {
	const document = await activeVFile("reduce it")
	if (!document) return
	const message = await vscode.window.showInputBox({
		title: "v reduce: the error to keep",
		prompt: "Text of the compiler error the smaller program must still give. Empty: a C compilation error.",
	})
	if (message === undefined) return
	await runVArgs({
		name: "Reduce",
		kind: "reduce",
		args: reduceArgs(path.basename(document.uri.fsPath), message.trim() || undefined),
		cwd: path.dirname(document.uri.fsPath),
		folder: folderFor(document.uri),
	})
}

/** Bug Report: `v bug` with the active file. */
async function bugReport(): Promise<void> {
	const document = await activeVFile("report a bug with it")
	if (!document) return
	await runVArgs({
		name: "Bug Report",
		kind: "bug",
		args: bugArgs(path.basename(document.uri.fsPath)),
		cwd: path.dirname(document.uri.fsPath),
		folder: folderFor(document.uri),
	})
}

/** JSON to V Struct: from the selection, the active JSON file or the
 * clipboard, into a new V editor. */
async function jsonToStruct(given?: {
	json: string
	root: string
}): Promise<vscode.TextDocument | undefined> {
	const editor = vscode.window.activeTextEditor
	const candidates = given
		? [given.json]
		: [
				editor && !editor.selection.isEmpty
					? editor.document.getText(editor.selection)
					: "",
				editor && /^jsonc?$/.test(editor.document.languageId)
					? editor.document.getText()
					: "",
				await vscode.env.clipboard.readText(),
			]
	const json = candidates.find((text) => {
		if (!text.trim()) return false
		try {
			JSON.parse(text)
			return true
		} catch {
			return false
		}
	})
	if (!json) {
		void vscode.window.showInformationMessage(
			"Select some JSON, open a JSON file or copy JSON first: there is no valid JSON in any of them.",
		)
		return
	}
	const root =
		given?.root ??
		(await vscode.window.showInputBox({
			title: "JSON to V struct",
			prompt: "The name of the top struct",
			value: "Root",
			validateInput: (value) =>
				/^[A-Z]\w*$/.test(value) ? undefined : "A V type name: Capitalized.",
		}))
	if (!root) return
	let code: string
	try {
		code = jsonToV(json, root)
	} catch (error) {
		void vscode.window.showErrorMessage(`JSON to V: ${(error as Error).message}`)
		return
	}
	const executable = vExecutable()
	if (executable) code = (await formatWithV(executable, "structs.v", code)).text ?? code
	const document = await vscode.workspace.openTextDocument({ language: "v", content: code })
	await vscode.window.showTextDocument(document, { viewColumn: vscode.ViewColumn.Beside })
	return document
}

/** Embed Files: `v bin2v`, files as a V module of byte arrays. */
async function bin2v(): Promise<void> {
	const folder = vscode.workspace.workspaceFolders?.[0]
	const files = await vscode.window.showOpenDialog({
		title: "Files to embed as V byte arrays",
		canSelectMany: true,
		defaultUri: folder?.uri,
		openLabel: "Embed",
	})
	if (!files || files.length === 0) return
	const module = await vscode.window.showInputBox({
		title: "v bin2v: module name",
		value: "assets",
		validateInput: (value) => (/^[a-z_][\w]*$/.test(value) ? undefined : "A V module name."),
	})
	if (!module) return
	const target = await vscode.window.showSaveDialog({
		title: "Write the V file to",
		defaultUri: vscode.Uri.file(
			path.join(folder?.uri.fsPath ?? path.dirname(files[0]!.fsPath), `${module}.v`),
		),
		filters: { V: ["v"] },
	})
	if (!target) return
	const execution = await runVArgs({
		name: "Embed Files",
		kind: "bin2v",
		args: bin2vArgs(
			files.map((file) => file.fsPath),
			module,
			target.fsPath,
		),
	})
	if (execution && (await taskEnded(execution)) === 0 && fs.existsSync(target.fsPath)) {
		await vscode.window.showTextDocument(target)
	}
}

/** C to V: `v translate` (c2v) on a C file. */
async function translateC(uri?: vscode.Uri): Promise<void> {
	let file = uri?.fsPath
	if (!file) {
		const document = vscode.window.activeTextEditor?.document
		if (document?.uri.scheme === "file" && /\.(?:c|h)$/.test(document.uri.fsPath)) {
			file = document.uri.fsPath
		}
	}
	if (!file) {
		file = (
			await vscode.window.showOpenDialog({
				title: "A C file to translate to V",
				filters: { C: ["c", "h"] },
				defaultUri: vscode.workspace.workspaceFolders?.[0]?.uri,
			})
		)?.[0]?.fsPath
	}
	if (!file) return
	await runVArgs({
		name: "C to V",
		kind: "translate",
		args: translateArgs(path.basename(file)),
		cwd: path.dirname(file),
		folder: folderFor(vscode.Uri.file(file)),
	})
}

/** Agent Skills: the skills bundled with V, added to or removed from the project. */
async function agentSkills(): Promise<void> {
	const folder = vscode.workspace.workspaceFolders?.[0]
	const executable = vExecutable(folder?.uri)
	if (!executable || !folder) return
	const result = await withProgress("v skills list...", () =>
		runV(executable, ["skills", "list"], folder.uri.fsPath),
	)
	const skills = parseSkills(result.stdout)
	if (skills.length === 0) {
		void vscode.window.showWarningMessage(
			`This V has no bundled skills (\`v skills list\`: ${failure(result)}).`,
		)
		return
	}
	const chosen = await vscode.window.showQuickPick(
		skills.map((skill) => ({
			label: `${skill.installed ? "$(check)" : "$(circle-outline)"} ${skill.name}`,
			description: skill.installed ? "installed in this project" : "",
			detail: skill.description,
			skill,
		})),
		{ title: "Agent skills bundled with V: pick one to add or remove", matchOnDetail: true },
	)
	if (!chosen) return
	const { skill } = chosen
	const actions = skill.installed
		? ["Update", "Remove"]
		: ["Add to Project", "Add for All Projects"]
	const action = await vscode.window.showQuickPick(actions, { title: skill.name })
	if (!action) return
	const args =
		action === "Update"
			? ["skills", "update", skill.name]
			: action === "Remove"
				? ["skills", "remove", skill.name]
				: [
						"skills",
						"add",
						skill.name,
						...(action === "Add for All Projects" ? ["--global"] : []),
					]
	await runVArgs({ name: `Skills: ${skill.name}`, kind: "skills", args })
}

/** `v mcp serve` as an MCP server VS Code's agents can use. VS Code owns the
 * server list, its trust prompt and its start and stop. */
function registerMcpServer(): vscode.Disposable[] {
	if (!("registerMcpServerDefinitionProvider" in vscode.lm)) return []
	const changed = new vscode.EventEmitter<void>()
	const provider: vscode.McpServerDefinitionProvider = {
		onDidChangeMcpServerDefinitions: changed.event,
		provideMcpServerDefinitions() {
			const config = vscode.workspace.getConfiguration("vdev.agents")
			if (!config.get<boolean>("mcp", true)) return []
			const folder = vscode.workspace.workspaceFolders?.[0]
			const configured = vscode.workspace
				.getConfiguration("vdev", folder?.uri)
				.get<string>("executablePath", "")
			const executable = resolveV(configured, folder?.uri.fsPath)
			if (!executable) return []
			const args = ["mcp", "serve"]
			if (folder) args.push("--root", folder.uri.fsPath)
			if (config.get<boolean>("mcpReadOnly", false)) args.push("--read-only")
			const server = new vscode.McpStdioServerDefinition("V compiler", executable, args)
			if (folder) server.cwd = folder.uri
			return [server]
		},
	}
	return [
		changed,
		vscode.lm.registerMcpServerDefinitionProvider("vdev.mcp", provider),
		vscode.workspace.onDidChangeConfiguration((event) => {
			if (
				event.affectsConfiguration("vdev.agents") ||
				event.affectsConfiguration("vdev.executablePath")
			) {
				changed.fire()
			}
		}),
		vscode.workspace.onDidChangeWorkspaceFolders(() => changed.fire()),
	]
}

/** Registers the commands of the Tools tab added in phase 4. */
export function registerTools(context: vscode.ExtensionContext): { profile: ProfileView } {
	const repl = new Repl()
	const profileView = new ProfileView(context)
	const command = (id: string, run: (...args: never[]) => unknown) =>
		vscode.commands.registerCommand(id, run as (...args: unknown[]) => unknown)
	context.subscriptions.push(
		repl,
		profileView,
		...registerMcpServer(),
		command("vdev.newProject", newProject),
		command("vdev.initProject", initProject),
		command("vdev.docs.module", (target?: string) => moduleDocs(context, target)),
		command("vdev.docs.vlib", () => vlibDocs(context)),
		command("vdev.where", findWithWhere),
		command("vdev.repl.open", () => repl.open()),
		command("vdev.repl.send", () => repl.send()),
		command("vdev.scratch", () => newScratch(context)),
		command("vdev.sharePlayground", shareOnPlayground),
		command("vdev.viewGeneratedC", () => viewGeneratedC(context)),
		command("vdev.profile", () => profile(context, profileView)),
		command("vdev.compileTimings", () => compileTimings(context)),
		command("vdev.compareCommands", () => compareCommands(context)),
		command("vdev.reduce", reduce),
		command("vdev.bugReport", bugReport),
		command("vdev.jsonToStruct", jsonToStruct),
		command("vdev.bin2v", bin2v),
		command("vdev.translateC", (uri?: vscode.Uri) => translateC(uri)),
		command("vdev.agentSkills", agentSkills),
	)
	return { profile: profileView }
}
