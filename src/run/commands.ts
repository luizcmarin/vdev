import * as fs from "node:fs"
import * as vscode from "vscode"
import { type VCommandKind, vCommandKinds } from "../core/vCommands"
import { isTestFile, pairedFile, testSkeleton } from "../core/vTests"
import { sanitize } from "../core/vSource"
import { Profiles, runVCommand, VTaskProvider } from "./vtasks"

/** `Run | Debug` above `fn main()`, and at the top of a `.vsh` script. Test
 * files get none: the Testing view puts its own run buttons in the gutter. */
export class MainCodeLens implements vscode.CodeLensProvider {
	private readonly changed = new vscode.EventEmitter<void>()
	readonly onDidChangeCodeLenses = this.changed.event

	refresh(): void {
		this.changed.fire()
	}

	provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
		if (
			!vscode.workspace.getConfiguration("vdev", document.uri).get<boolean>("codeLens", true)
		) {
			return []
		}
		if (document.uri.scheme !== "file" || isTestFile(document.uri.fsPath)) return []
		let line: number
		if (document.uri.fsPath.endsWith(".vsh")) {
			line = 0
		} else {
			line = sanitize(document.getText())
				.split(/\r?\n/)
				.findIndex((text) => /^\s*fn\s+main\s*\(/.test(text))
			if (line < 0) return []
		}
		const range = new vscode.Range(line, 0, line, 0)
		return [
			new vscode.CodeLens(range, {
				title: "$(play) Run",
				tooltip: "Run this program with the selected build profile",
				command: "vdev.run",
				arguments: [document.uri],
			}),
			new vscode.CodeLens(range, {
				title: "$(debug-alt) Debug",
				tooltip: "Build with -g and debug this program",
				command: "vdev.debugMain",
				arguments: [document.uri],
			}),
		]
	}
}

const commandIds: Record<VCommandKind, string> = {
	run: "vdev.run",
	build: "vdev.build",
	test: "vdev.test",
	watch: "vdev.watch",
	check: "vdev.check",
	vet: "vdev.vet",
	fmt: "vdev.format",
}

export function commandIdOf(kind: VCommandKind): string {
	return commandIds[kind]
}

async function toggleTestFile(): Promise<void> {
	const editor = vscode.window.activeTextEditor
	if (!editor || editor.document.uri.scheme !== "file") return
	const other = pairedFile(editor.document.uri.fsPath)
	if (fs.existsSync(other)) {
		await vscode.window.showTextDocument(vscode.Uri.file(other))
		return
	}
	if (isTestFile(editor.document.uri.fsPath)) {
		void vscode.window.showInformationMessage(`There is no ${other} to go back to.`)
		return
	}
	const choice = await vscode.window.showInformationMessage(
		`${other.split(/[\\/]/).pop()} does not exist yet.`,
		"Generate Tests",
	)
	if (choice) await generateTests()
}

/** Adds a `test_<name>` stub for every function of the active file that has
 * none yet, creating the `_test.v` file when needed. */
async function generateTests(): Promise<void> {
	const editor = vscode.window.activeTextEditor
	if (
		!editor ||
		editor.document.uri.scheme !== "file" ||
		isTestFile(editor.document.uri.fsPath)
	) {
		void vscode.window.showInformationMessage("Open the V file to write tests for.")
		return
	}
	const testFile = pairedFile(editor.document.uri.fsPath)
	let existing: string | undefined
	try {
		existing = fs.readFileSync(testFile, "utf8")
	} catch {
		existing = undefined
	}
	const addition = testSkeleton(editor.document.getText(), existing)
	const uri = vscode.Uri.file(testFile)
	if (!addition) {
		void vscode.window.showInformationMessage("Every function here already has a test.")
		await vscode.window.showTextDocument(uri)
		return
	}
	if (existing === undefined) {
		// `wx`: a test file that appeared meanwhile is never overwritten.
		fs.writeFileSync(testFile, addition, { flag: "wx" })
		await vscode.window.showTextDocument(uri)
		return
	}
	const document = await vscode.workspace.openTextDocument(uri)
	const edit = new vscode.WorkspaceEdit()
	edit.insert(uri, document.lineAt(document.lineCount - 1).range.end, addition)
	await vscode.workspace.applyEdit(edit)
	const shown = await vscode.window.showTextDocument(document)
	const end = document.lineAt(document.lineCount - 1).range.end
	shown.revealRange(new vscode.Range(end, end))
}

/** Registers Run, Build, Test, Watch, Check, Vet and Format (each a task),
 * the profile picker, the lenses and the test-file commands. */
export function registerRunCommands(context: vscode.ExtensionContext): Profiles {
	const profiles = new Profiles(context)
	const lenses = new MainCodeLens()
	context.subscriptions.push(
		profiles,
		vscode.tasks.registerTaskProvider(VTaskProvider.type, new VTaskProvider(profiles)),
		vscode.languages.registerCodeLensProvider({ language: "v", scheme: "file" }, lenses),
		vscode.workspace.onDidChangeConfiguration((event) => {
			if (event.affectsConfiguration("vdev.codeLens")) lenses.refresh()
		}),
		vscode.commands.registerCommand("vdev.selectProfile", () => profiles.pick()),
		vscode.commands.registerCommand("vdev.toggleTestFile", toggleTestFile),
		vscode.commands.registerCommand("vdev.generateTests", generateTests),
		...vCommandKinds.map((kind) =>
			vscode.commands.registerCommand(commandIds[kind], (uri?: vscode.Uri) =>
				runVCommand(kind, profiles, uri instanceof vscode.Uri ? uri : undefined),
			),
		),
	)
	return profiles
}
