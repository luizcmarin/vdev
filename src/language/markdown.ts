/** `v check-md` in the editor: the problems of `src/core/mdCheck.ts` as you
 * type, and the ```` ```v ```` examples that `v fmt` would change, checked
 * when the file opens and when it is saved, with a fix that formats them.
 *
 * Off by default (`vdev.markdown.check`). VDev runs only in V workspaces, so
 * Markdown elsewhere is never touched. */

import * as fs from "node:fs"
import * as path from "node:path"
import * as vscode from "vscode"
import { formatWithV } from "../core/format"
import {
	checkMarkdown,
	exampleSource,
	markdownLines,
	needsFormatCheck,
	parseMarkdown,
	skippedByCheckMd,
	type VExample,
} from "../core/mdCheck"
import { resolveV } from "../core/toolchain"

const source = "check-md"
/** How many `v fmt` run at once. */
const parallel = 4
const typingDelayMs = 300

interface FormatState {
	/** The formatted example, ending in a newline, when `v fmt` succeeded. */
	text?: string
	/** `v fmt`'s complaint, when it could not parse the example. */
	problem?: string
}

function enabled(uri?: vscode.Uri): boolean {
	return vscode.workspace.getConfiguration("vdev.markdown", uri).get<boolean>("check", false)
}

function vExecutable(uri: vscode.Uri): string | undefined {
	const folder =
		vscode.workspace.getWorkspaceFolder(uri) ?? vscode.workspace.workspaceFolders?.[0]
	const configured = vscode.workspace
		.getConfiguration("vdev", uri)
		.get<string>("executablePath", "")
	return resolveV(configured, folder?.uri.fsPath)
}

/** The folder `check-md` takes as the repository root: the first one up
 * from the file that holds a `.git`. */
function repoRootOf(file: string): string {
	let dir = path.dirname(file)
	for (;;) {
		if (fs.existsSync(path.join(dir, ".git"))) return dir
		const parent = path.dirname(dir)
		if (parent === dir) return dir
		dir = parent
	}
}

function readIgnore(dir: string): string | undefined {
	try {
		return fs.readFileSync(path.join(dir, ".vcheckignore"), "utf8")
	} catch {
		return undefined
	}
}

function exampleRange(document: vscode.TextDocument, example: VExample): vscode.Range {
	return document.lineAt(example.start).range
}

/** The edit that puts `formatted` between the example's fences. */
function formatEdit(
	document: vscode.TextDocument,
	example: VExample,
	formatted: string,
): vscode.TextEdit {
	const eol = document.eol === vscode.EndOfLine.CRLF ? "\r\n" : "\n"
	const start = new vscode.Position(example.start + 1, 0)
	const end = new vscode.Position(example.end, 0)
	return vscode.TextEdit.replace(new vscode.Range(start, end), formatted.replace(/\r?\n/g, eol))
}

export class MarkdownChecks implements vscode.Disposable, vscode.CodeActionProvider {
	private readonly collection = vscode.languages.createDiagnosticCollection("vdev-md")
	private readonly subscriptions: vscode.Disposable[]
	private readonly timers = new Map<string, ReturnType<typeof setTimeout>>()
	/** `v fmt` results by example source, kept for the session: an example
	 * that did not change is never formatted twice. */
	private readonly formatted = new Map<string, Promise<FormatState>>()
	/** The same results, once known; `publish` reads them, so the problems
	 * follow the examples as lines are added above them. */
	private readonly known = new Map<string, FormatState>()

	constructor() {
		this.subscriptions = [
			vscode.workspace.onDidOpenTextDocument((document) => this.refresh(document, true)),
			vscode.workspace.onDidSaveTextDocument((document) => this.refresh(document, true)),
			vscode.workspace.onDidChangeTextDocument((event) => this.later(event.document)),
			vscode.workspace.onDidCloseTextDocument((document) => this.forget(document.uri)),
			vscode.workspace.onDidChangeConfiguration((event) => {
				if (event.affectsConfiguration("vdev.markdown")) this.refreshAll()
			}),
			vscode.languages.registerCodeActionsProvider({ language: "markdown" }, this, {
				providedCodeActionKinds: [vscode.CodeActionKind.QuickFix],
			}),
			vscode.commands.registerCommand("vdev.markdown.formatExamples", () =>
				this.formatAll(vscode.window.activeTextEditor?.document),
			),
		]
		this.refreshAll()
	}

	private applies(document: vscode.TextDocument): boolean {
		if (document.languageId !== "markdown" || document.uri.scheme !== "file") return false
		if (!enabled(document.uri)) return false
		const file = document.uri.fsPath
		return !skippedByCheckMd(file, repoRootOf(file), readIgnore)
	}

	refreshAll(): void {
		for (const document of vscode.workspace.textDocuments) this.refresh(document, true)
	}

	private later(document: vscode.TextDocument): void {
		if (document.languageId !== "markdown") return
		const key = document.uri.toString()
		clearTimeout(this.timers.get(key))
		this.timers.set(
			key,
			setTimeout(() => {
				this.timers.delete(key)
				this.refresh(document, false)
			}, typingDelayMs),
		)
	}

	private forget(uri: vscode.Uri): void {
		const key = uri.toString()
		clearTimeout(this.timers.get(key))
		this.timers.delete(key)
		this.collection.delete(uri)
	}

	/** Checks the text now; with `withFormat`, also runs `v fmt` over the
	 * examples, which takes longer and updates the problems when done. */
	refresh(document: vscode.TextDocument, withFormat: boolean): Promise<void> {
		if (!this.applies(document)) {
			this.forget(document.uri)
			return Promise.resolve()
		}
		this.publish(document)
		return withFormat ? this.checkFormat(document) : Promise.resolve()
	}

	private publish(document: vscode.TextDocument): void {
		const diagnostics = checkMarkdown(document.getText()).map((problem) => {
			const diagnostic = new vscode.Diagnostic(
				new vscode.Range(problem.line, problem.start, problem.line, problem.end),
				problem.message,
				problem.severity === "error"
					? vscode.DiagnosticSeverity.Error
					: vscode.DiagnosticSeverity.Warning,
			)
			diagnostic.source = source
			diagnostic.code = problem.code
			return diagnostic
		})
		const { examples } = parseMarkdown(markdownLines(document.getText()))
		for (const example of examples.filter(needsFormatCheck)) {
			const body = exampleSource(example)
			const state = this.known.get(body)
			if (!state || state.text === body) continue
			const diagnostic = new vscode.Diagnostic(
				exampleRange(document, example),
				state.text === undefined
					? `example is not formatted (v fmt could not read it: ${firstLine(state.problem)})`
					: "example is not formatted",
				vscode.DiagnosticSeverity.Error,
			)
			diagnostic.source = source
			diagnostic.code = "fmt"
			diagnostics.push(diagnostic)
		}
		this.collection.set(document.uri, diagnostics)
	}

	private format(executable: string, text: string): Promise<FormatState> {
		let pending = this.formatted.get(text)
		if (!pending) {
			pending = formatWithV(executable, "example.v", text).then((result) => {
				const state =
					result.text !== undefined ? { text: result.text } : { problem: result.problem }
				this.known.set(text, state)
				return state
			})
			this.formatted.set(text, pending)
		}
		return pending
	}

	/** Runs `v fmt` over the examples not seen yet, then publishes again. */
	private async checkFormat(document: vscode.TextDocument): Promise<void> {
		const executable = vExecutable(document.uri)
		if (!executable) return
		const { examples } = parseMarkdown(markdownLines(document.getText()))
		const queue = examples.filter(needsFormatCheck).map(exampleSource)
		const worker = async () => {
			for (let body = queue.shift(); body !== undefined; body = queue.shift()) {
				if (document.isClosed) return
				await this.format(executable, body)
			}
		}
		await Promise.all(Array.from({ length: parallel }, worker))
		if (!document.isClosed && this.applies(document)) this.publish(document)
	}

	/** The example whose opening fence is on `line`, if it is one. */
	private exampleAt(document: vscode.TextDocument, line: number): VExample | undefined {
		const { examples } = parseMarkdown(markdownLines(document.getText()))
		return examples.find((example) => example.start === line && example.end >= 0)
	}

	async provideCodeActions(
		document: vscode.TextDocument,
		_range: vscode.Range,
		context: vscode.CodeActionContext,
	): Promise<vscode.CodeAction[]> {
		const actions: vscode.CodeAction[] = []
		for (const diagnostic of context.diagnostics) {
			if (diagnostic.source !== source || diagnostic.code !== "fmt") continue
			const example = this.exampleAt(document, diagnostic.range.start.line)
			const executable = vExecutable(document.uri)
			if (!example || !executable) continue
			const state = await this.format(executable, exampleSource(example))
			if (state.text === undefined) continue
			const action = new vscode.CodeAction(
				"Format this example with v fmt",
				vscode.CodeActionKind.QuickFix,
			)
			action.edit = new vscode.WorkspaceEdit()
			action.edit.set(document.uri, [formatEdit(document, example, state.text)])
			action.diagnostics = [diagnostic]
			action.isPreferred = true
			actions.push(action)
		}
		return actions
	}

	/** Formats every example of the document that `check-md` checks and that
	 * `v fmt` can read. Returns how many changed. */
	async formatAll(document: vscode.TextDocument | undefined): Promise<number> {
		if (!document || document.languageId !== "markdown") {
			void vscode.window.showInformationMessage("VDev: open a Markdown file first.")
			return 0
		}
		const executable = vExecutable(document.uri)
		if (!executable) {
			void vscode.window.showErrorMessage("VDev: the V compiler was not found.")
			return 0
		}
		const version = document.version
		const { examples } = parseMarkdown(markdownLines(document.getText()))
		const edits: vscode.TextEdit[] = []
		let unreadable = 0
		for (const example of examples.filter(needsFormatCheck)) {
			const body = exampleSource(example)
			const state = await this.format(executable, body)
			if (state.text === undefined) unreadable++
			else if (state.text !== body) edits.push(formatEdit(document, example, state.text))
		}
		if (document.version !== version) return 0
		if (edits.length > 0) {
			const edit = new vscode.WorkspaceEdit()
			edit.set(document.uri, edits)
			await vscode.workspace.applyEdit(edit)
		}
		const skipped = unreadable ? ` ${unreadable} could not be read by v fmt.` : ""
		void vscode.window.showInformationMessage(
			`VDev: ${edits.length} example${edits.length === 1 ? "" : "s"} formatted.${skipped}`,
		)
		return edits.length
	}

	dispose(): void {
		for (const timer of this.timers.values()) clearTimeout(timer)
		for (const subscription of this.subscriptions) subscription.dispose()
		this.collection.dispose()
	}
}

function firstLine(text = ""): string {
	return text.split(/\r?\n/)[0] ?? ""
}
