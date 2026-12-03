import * as assert from "node:assert/strict"
import * as path from "node:path"
import * as vscode from "vscode"
import type { VDevApi } from "../extension"

/** End-to-end checks of the language features in a real VS Code with a real V
 * compiler and no language server. Driven by `npm run test:engine`
 * (`scripts/test-engine.cjs` writes the project). */

async function waitFor<T>(
	getValue: () => Promise<T | undefined> | T | undefined,
	label: string,
	timeout = 60_000,
): Promise<T> {
	const deadline = Date.now() + timeout
	while (Date.now() < deadline) {
		const value = await getValue()
		if (value !== undefined) return value
		await new Promise((resolve) => setTimeout(resolve, 250))
	}
	throw new Error(`Timed out waiting for ${label}`)
}

function hoverText(hovers: vscode.Hover[]): string {
	return hovers
		.flatMap((hover) => hover.contents)
		.map((content) => (typeof content === "string" ? content : content.value))
		.join("\n")
}

function locationOf(found: vscode.Location | vscode.LocationLink): vscode.Location {
	return "uri" in found ? found : new vscode.Location(found.targetUri, found.targetRange)
}

function same(a: vscode.Uri, b: vscode.Uri): boolean {
	return path.resolve(a.fsPath).toLowerCase() === path.resolve(b.fsPath).toLowerCase()
}

function step(name: string): void {
	console.log(`  ✔ ${name}`)
}

export async function run(): Promise<void> {
	const workspace = process.env.TEST_WORKSPACE
	assert.ok(workspace)
	const extension = vscode.extensions.getExtension<VDevApi>("luizcmarin.v-dev")
	assert.ok(extension)
	const api = await extension.activate()

	const mainUri = vscode.Uri.file(path.join(workspace, "main.v"))
	const helperUri = vscode.Uri.file(path.join(workspace, "helper.v"))
	const utilUri = vscode.Uri.file(path.join(workspace, "util", "util.v"))
	const main = await vscode.workspace.openTextDocument(mainUri)
	const editor = await vscode.window.showTextDocument(main)
	assert.equal(main.languageId, "v")
	const lineOf = (text: string) =>
		main
			.getText()
			.split(/\r?\n/)
			.findIndex((line) => line.includes(text))
	const at = (text: string, word: string, offset = 0) => {
		const line = lineOf(text)
		return new vscode.Position(line, main.lineAt(line).text.indexOf(word) + offset)
	}

	// Diagnostics: the unused import faded, with a quick fix; the deprecated call struck.
	const unused = await waitFor(
		() =>
			vscode.languages
				.getDiagnostics(mainUri)
				.find((diagnostic) => diagnostic.message.includes("strings")),
		"the unused-import warning",
	)
	assert.equal(unused.severity, vscode.DiagnosticSeverity.Warning)
	assert.ok(unused.tags?.includes(vscode.DiagnosticTag.Unnecessary))
	const removeActions = await vscode.commands.executeCommand<vscode.CodeAction[]>(
		"vscode.executeCodeActionProvider",
		mainUri,
		unused.range,
	)
	assert.ok(removeActions.some((action) => action.title === "Remove unused `import strings`"))
	const deprecated = vscode.languages
		.getDiagnostics(mainUri)
		.find((diagnostic) => diagnostic.message.includes("deprecated"))
	assert.ok(deprecated, "a deprecation warning")
	assert.ok(deprecated.tags?.includes(vscode.DiagnosticTag.Deprecated))
	assert.equal(deprecated.range.start.line, lineOf("old()"))
	step("diagnostics, the remove-import fix and the struck deprecated call")

	// Hover: the compiler's signature plus the doc comment it does not include.
	const hover = hoverText(
		await vscode.commands.executeCommand<vscode.Hover[]>(
			"vscode.executeHoverProvider",
			mainUri,
			at("p.dist(", "dist", 1),
		),
	)
	assert.match(hover, /fn dist\(o main\.Point\) int/)
	assert.match(hover, /dist measures the distance/)
	step("hover with doc comment")

	// A background run asked hover and definition for the rest of the file.
	await api.engine.prefetched()
	const runs = api.engine.compilerRuns
	const nHover = hoverText(
		await vscode.commands.executeCommand<vscode.Hover[]>(
			"vscode.executeHoverProvider",
			mainUri,
			at("n := util", "n", 0),
		),
	)
	assert.match(nHover, /n int/)
	const twice = await vscode.commands.executeCommand<(vscode.Location | vscode.LocationLink)[]>(
		"vscode.executeDefinitionProvider",
		mainUri,
		at("util.twice", "twice", 1),
	)
	assert.equal(api.engine.compilerRuns, runs, "answered from the batch, without a compiler")
	const twiceAt = locationOf(twice[0] as vscode.Location)
	assert.ok(same(twiceAt.uri, utilUri))
	assert.equal(twiceAt.range.start.line, 3)
	step("hover and definition nearby answered from the background batch")

	// Number hover.
	const number = hoverText(
		await vscode.commands.executeCommand<vscode.Hover[]>(
			"vscode.executeHoverProvider",
			mainUri,
			at("0xFF", "0xFF", 2),
		),
	)
	assert.match(number, /Decimal: `255`/)
	step("number hover")

	// Signature help inside the call.
	const signature = await vscode.commands.executeCommand<vscode.SignatureHelp>(
		"vscode.executeSignatureHelpProvider",
		mainUri,
		at("p.dist(", "Point{3", 0),
		"(",
	)
	assert.match(signature?.signatures[0]?.label ?? "", /dist\(o main\.Point\) int/)
	step("signature help")

	// Inlay hints from the compiler.
	const hints = await vscode.commands.executeCommand<vscode.InlayHint[]>(
		"vscode.executeInlayHintProvider",
		mainUri,
		new vscode.Range(0, 0, main.lineCount, 0),
	)
	assert.ok(
		hints.some((hint) =>
			(typeof hint.label === "string"
				? hint.label
				: hint.label.map((part) => part.value).join("")
			).includes("Point"),
		),
	)
	step("inlay hints")

	// Outline and workspace symbols, from the text alone.
	const symbols = await vscode.commands.executeCommand<vscode.DocumentSymbol[]>(
		"vscode.executeDocumentSymbolProvider",
		helperUri,
	)
	assert.deepEqual(
		symbols.find((symbol) => symbol.name === "Point")?.children.map((child) => child.name),
		["x", "y"],
	)
	const found = await vscode.commands.executeCommand<vscode.SymbolInformation[]>(
		"vscode.executeWorkspaceSymbolProvider",
		"twice",
	)
	assert.ok(found.some((symbol) => symbol.name === "twice"))
	step("outline and workspace symbols")

	// Go to type definition: a variable's struct; nothing for a built-in type.
	const typeDefinitions = await vscode.commands.executeCommand<
		(vscode.Location | vscode.LocationLink)[]
	>("vscode.executeTypeDefinitionProvider", mainUri, at("d := p.dist(", "p", 0))
	assert.ok(typeDefinitions[0], "a type definition for p")
	const typeAt = locationOf(typeDefinitions[0])
	assert.ok(same(typeAt.uri, helperUri))
	assert.equal(typeAt.range.start.line, 3)
	const builtinType = await vscode.commands.executeCommand<
		(vscode.Location | vscode.LocationLink)[]
	>("vscode.executeTypeDefinitionProvider", mainUri, at("util.twice(d)", "d)", 0))
	assert.equal(builtinType.length, 0)
	step("go to type definition")

	// Call hierarchy: who calls `dist`, and what `main` calls.
	const [distItem] = await vscode.commands.executeCommand<vscode.CallHierarchyItem[]>(
		"vscode.prepareCallHierarchy",
		mainUri,
		at("p.dist(", "dist", 1),
	)
	assert.ok(distItem, "a call hierarchy item for dist")
	assert.equal(distItem.name, "dist")
	assert.ok(same(distItem.uri, helperUri))
	const incoming = await vscode.commands.executeCommand<vscode.CallHierarchyIncomingCall[]>(
		"vscode.provideIncomingCalls",
		distItem,
	)
	assert.deepEqual(
		incoming.map((call) => call.from.name),
		["main"],
	)
	assert.equal(incoming[0]?.fromRanges.length, 1)
	const [mainItem] = await vscode.commands.executeCommand<vscode.CallHierarchyItem[]>(
		"vscode.prepareCallHierarchy",
		mainUri,
		at("fn main()", "main", 1),
	)
	assert.ok(mainItem, "a call hierarchy item for main")
	const outgoing = await vscode.commands.executeCommand<vscode.CallHierarchyOutgoingCall[]>(
		"vscode.provideOutgoingCalls",
		mainItem,
	)
	assert.deepEqual(outgoing.map((call) => call.to.name).sort(), [
		"dist",
		"helper",
		"old",
		"println",
		"twice",
	])
	assert.equal(outgoing.find((call) => call.to.name === "println")?.fromRanges.length, 3)
	step("call hierarchy, incoming and outgoing")

	// References: declaration plus every verified use.
	const references = await vscode.commands.executeCommand<vscode.Location[]>(
		"vscode.executeReferenceProvider",
		mainUri,
		at("println(helper())", "helper", 1),
	)
	assert.equal(references.length, 2)
	step("find references")

	// Rename a local: the receiver `p` in helper.v shares the name and must not change.
	const localRename = await vscode.commands.executeCommand<vscode.WorkspaceEdit>(
		"vscode.executeDocumentRenameProvider",
		mainUri,
		at("p := Point", "p", 0),
		"point",
	)
	const localEdits = localRename.entries()
	assert.equal(localEdits.length, 1)
	assert.ok(localEdits[0] && same(localEdits[0][0], mainUri))
	assert.equal(localEdits[0]?.[1].length, 2)
	step("rename a local stays inside its function")

	// Rename a method: declaration and use, in two files.
	const methodRename = await vscode.commands.executeCommand<vscode.WorkspaceEdit>(
		"vscode.executeDocumentRenameProvider",
		mainUri,
		at("p.dist(", "dist", 0),
		"distance",
	)
	assert.equal(methodRename.size, 2)
	step("rename a method across files")

	// Organize imports drops the unused one.
	const organize = await vscode.commands.executeCommand<vscode.CodeAction[]>(
		"vscode.executeCodeActionProvider",
		mainUri,
		new vscode.Range(0, 0, 0, 0),
		vscode.CodeActionKind.SourceOrganizeImports.value,
	)
	const organizeEdit = organize.find((action) => action.title === "Organize Imports")?.edit
	assert.ok(organizeEdit, "an Organize Imports action")
	const [organized] = organizeEdit.get(mainUri)
	assert.equal(organized?.newText, "import util")
	step("organize imports")

	// Completion in an unsaved buffer (the mirror), then the add-import fix.
	const insertAt = new vscode.Position(lineOf("println(n)"), 0)
	await editor.edit((edit) => edit.insert(insertAt, "\tp.\n\tx := os.getwd()\n"))
	assert.ok(main.isDirty)
	const completions = await vscode.commands.executeCommand<vscode.CompletionList>(
		"vscode.executeCompletionItemProvider",
		mainUri,
		new vscode.Position(insertAt.line, 3),
		".",
	)
	const labels = completions.items.map((item) =>
		typeof item.label === "string" ? item.label : item.label.label,
	)
	assert.ok(labels.includes("dist"), `completion labels: ${labels.join(", ")}`)
	assert.ok(labels.includes("x"))
	step("member completion in an unsaved buffer")

	const missing = await waitFor(
		() =>
			vscode.languages
				.getDiagnostics(mainUri)
				.find((diagnostic) => diagnostic.message.includes("`os`")),
		"the undefined-os error from the unsaved buffer",
	)
	const importActions = await vscode.commands.executeCommand<vscode.CodeAction[]>(
		"vscode.executeCodeActionProvider",
		mainUri,
		missing.range,
	)
	assert.ok(importActions.some((action) => action.title === "Add `import os`"))
	step("diagnostics while typing and the add-import quick fix")
	await vscode.commands.executeCommand("workbench.action.files.revert")

	// Fill the fields of a struct literal.
	const fillLine = lineOf("println(n)")
	await editor.edit((edit) => edit.insert(new vscode.Position(fillLine, 0), "\tq := Point{}\n"))
	const fillAt = new vscode.Position(fillLine, "\tq := Point{".length)
	const fills = await vscode.commands.executeCommand<vscode.CodeAction[]>(
		"vscode.executeCodeActionProvider",
		mainUri,
		new vscode.Range(fillAt, fillAt),
		vscode.CodeActionKind.RefactorRewrite.value,
	)
	const fill = fills.find((action) => action.title === "Fill `Point` fields")
	assert.ok(fill?.edit, `fill actions: ${fills.map((action) => action.title).join(", ")}`)
	await vscode.workspace.applyEdit(fill.edit)
	assert.match(main.getText(), /q := Point\{\n\t\tx: 0\n\t\ty: 0\n\t\}/)
	step("fill struct fields")
	await vscode.commands.executeCommand("workbench.action.files.revert")

	// Format with v fmt.
	await editor.edit((edit) =>
		edit.insert(new vscode.Position(lineOf("println(n)"), 0), "\tz:=1+2\n\tprintln(z)\n"),
	)
	const formatting = await vscode.commands.executeCommand<vscode.TextEdit[]>(
		"vscode.executeFormatDocumentProvider",
		mainUri,
		{ tabSize: 4, insertSpaces: false },
	)
	assert.ok(formatting.length > 0)
	const formatted = new vscode.WorkspaceEdit()
	formatted.set(mainUri, formatting)
	await vscode.workspace.applyEdit(formatted)
	assert.match(main.getText(), /\tz := 1 \+ 2\r?\n/)
	step("format with v fmt")
	await vscode.commands.executeCommand("workbench.action.files.revert")

	// File names in a string that names a file, and nothing in other strings.
	const pathLine = lineOf("println(n)")
	await editor.edit((edit) =>
		edit.insert(
			new vscode.Position(pathLine, 0),
			"\tlogo := $embed_file('ut')\n\tprintln('ut')\n",
		),
	)
	// Words of the document (kind Text) are VS Code's own fallback when no
	// provider answers, and snippets are offered by VS Code wherever a prefix
	// fuzzily matches (`ut` matches `vebroute`); anything else comes from the
	// extension's providers.
	const labelsAt = async (line: number, column: number) => {
		const list = await vscode.commands.executeCommand<vscode.CompletionList>(
			"vscode.executeCompletionItemProvider",
			mainUri,
			new vscode.Position(line, column),
		)
		return list.items
			.filter(
				(item) =>
					item.kind !== vscode.CompletionItemKind.Text &&
					item.kind !== vscode.CompletionItemKind.Snippet,
			)
			.map((item) => (typeof item.label === "string" ? item.label : item.label.label))
	}
	const inEmbed = await labelsAt(pathLine, "\tlogo := $embed_file('ut".length)
	assert.deepEqual(inEmbed, ["util"], `labels in $embed_file: ${inEmbed.join(", ")}`)
	const inText = await labelsAt(pathLine + 1, "\tprintln('ut".length)
	assert.deepEqual(inText, [], `labels in a plain string: ${inText.join(", ")}`)
	step("file names in $embed_file, nothing in a plain string")
	await vscode.commands.executeCommand("workbench.action.files.revert")
}
