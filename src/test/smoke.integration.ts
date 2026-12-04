import * as assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import * as vscode from "vscode"
import type { VDevApi } from "../extension"

/** End-to-end checks in a real VS Code, driven by `npm run test:vscode`. */

function step(name: string): void {
	console.log(`  ✔ ${name}`)
}

async function waitFor<T>(get: () => T | undefined, label: string, timeout = 30_000): Promise<T> {
	const deadline = Date.now() + timeout
	while (Date.now() < deadline) {
		const value = get()
		if (value !== undefined) return value
		await new Promise((resolve) => setTimeout(resolve, 200))
	}
	throw new Error(`Timed out waiting for ${label}`)
}

export async function run(): Promise<void> {
	const extension = vscode.extensions.getExtension<VDevApi>("luizcmarin.v-dev")
	assert.ok(extension, "VDev is installed")
	const api = await extension.activate()
	step("activates in a folder with .v files")

	const probe = await api.refreshToolchain()
	assert.ok(probe.found, `V found: ${JSON.stringify(probe)}`)
	assert.match(probe.version, /^\d+\.\d+/)
	step(`finds the V compiler (V ${probe.version})`)

	await vscode.commands.executeCommand("vdev.panel.focus")
	step("opens the side panel")

	await vscode.commands.executeCommand("vdev.help")
	const helpTab = await waitFor(
		() =>
			vscode.window.tabGroups.all
				.flatMap((group) => group.tabs)
				.find((tab) => tab.label.includes("HELP")),
		"the help preview tab",
	)
	assert.ok(helpTab)
	step("opens the help in its own tab")

	const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath as string

	// Doctor
	const report = await api.doctor.refresh()
	const vCheck = report.checks.find((check) => check.label === "V compiler")
	assert.equal(vCheck?.status, "ok", JSON.stringify(report.checks))
	assert.ok(report.checks.some((check) => check.label === "C compiler"))
	assert.ok(report.facts.some((fact) => fact.label === "VS Code"))
	step(`the Doctor probes the toolchain (${report.verdict})`)

	await vscode.commands.executeCommand("vdev.doctor")
	step("the Doctor command opens the Environment tab")

	// Panel buttons
	const actions = api.panel.actions()
	const ids = actions.map((action) => action.id)
	assert.ok(ids.includes("run") && ids.includes("rebuildV") && ids.includes("installModule"))
	assert.ok(!ids.includes("watch"), "Project: Watch is hidden")
	assert.ok(!ids.includes("updateV"), "Update V needs vdev.tools.allowVUp")
	assert.deepEqual(
		actions.filter((action) => action.id.startsWith("user:")).map((action) => action.label),
		["Notes"],
	)
	step("the panel adds your buttons and hides the hidden ones")

	assert.ok(await api.panel.press("user:0"))
	await waitFor(
		() =>
			vscode.window.activeTextEditor?.document.uri.fsPath.endsWith("notes.md")
				? true
				: undefined,
		"notes.md in the editor",
	)
	step("a button of yours opens a file of the project")

	// Project tree
	const top = api.project.getChildren()
	const labels = top.map((node) => api.project.getTreeItem(node).label)
	assert.deepEqual(labels, ["smoke", "Modules", "Dependencies"])
	const modulesNode = top[1]
	const dependenciesNode = top[2]
	assert.ok(modulesNode && dependenciesNode)
	assert.deepEqual(
		api.project
			.getChildren(modulesNode)
			.map((node) => String(api.project.getTreeItem(node).label))
			.sort(),
		["examples", "extras", "lib", "main", "web"],
	)
	const examples = api.project
		.getChildren(modulesNode)
		.find((node) => api.project.getTreeItem(node).label === "examples")
	assert.ok(examples)
	assert.deepEqual(
		api.project.getChildren(examples).map((node) => {
			const item = api.project.getTreeItem(node)
			return [item.label, item.description]
		}),
		[
			["one", "main"],
			["two", "main"],
		],
	)
	const dependency = api.project.getChildren(dependenciesNode)[0]
	assert.ok(dependency)
	const dependencyItem = api.project.getTreeItem(dependency)
	assert.equal(dependencyItem.label, "nothere")
	assert.equal(dependencyItem.contextValue, "dependency.missing")
	assert.match(String(dependencyItem.description), /not installed, wants 1\.0/)
	step("the Project view shows v.mod, the modules by folder and a missing dependency")

	// TODOs
	const main = path.join(root, "main.v")
	let todos = await api.todos.all()
	assert.deepEqual(
		(todos.get(main) ?? []).map((todo) => `${todo.marker}: ${todo.text}`),
		["TODO: smoke marker"],
	)
	step("the TODOs view finds markers in comments, not in strings")

	const document = await vscode.workspace.openTextDocument(main)
	const editor = await vscode.window.showTextDocument(document)
	await editor.edit((edit) => edit.insert(new vscode.Position(0, 0), "// FIXME: added\n"))
	await document.save()
	await waitFor(() => {
		const markers = api.todos.getChildren({ kind: "file", file: main })
		return markers.length === 2 ? true : undefined
	}, "the new FIXME after saving")
	todos = await api.todos.all()
	assert.deepEqual(
		(todos.get(main) ?? []).map((todo) => todo.marker),
		["FIXME", "TODO"],
	)
	step("saving a file updates its TODOs")

	// V's tools run as tasks
	const ended = new Promise<number | undefined>((resolve) => {
		const subscription = vscode.tasks.onDidEndTaskProcess((event) => {
			if ((event.execution.task.definition as { command?: string }).command !== "doctor")
				return
			subscription.dispose()
			resolve(event.exitCode)
		})
	})
	await vscode.commands.executeCommand("vdev.doctorReport")
	const exitCode = await Promise.race([
		ended,
		new Promise<string>((resolve) => setTimeout(() => resolve("timeout"), 60_000)),
	])
	assert.equal(exitCode, 0)
	step("V Doctor runs `v doctor` as a task")

	assert.ok(fs.existsSync(api.modules.folder) || api.modules.installed().length === 0)
	step(`the Actions tab reads ${api.modules.installed().length} installed module(s)`)

	// Phase 4: language extras
	const colorsFile = vscode.Uri.file(path.join(root, "extras", "extras.v"))
	await vscode.workspace.openTextDocument(colorsFile)
	const colors = await vscode.commands.executeCommand<vscode.ColorInformation[]>(
		"vscode.executeDocumentColorProvider",
		colorsFile,
	)
	assert.deepEqual(
		colors.map((color) => [color.color.red, color.color.green, color.color.blue]),
		[
			[1, 0, 0],
			[0, 0, 1],
		],
	)
	step("colors in gg.rgb and gg.Color show a swatch")

	const extrasText = fs.readFileSync(colorsFile.fsPath, "utf8").split("\n")
	const embedLine = extrasText.findIndex((line) => line.includes("$embed_file"))
	const hovers = await vscode.commands.executeCommand<vscode.Hover[]>(
		"vscode.executeHoverProvider",
		colorsFile,
		new vscode.Position(embedLine, (extrasText[embedLine] ?? "").indexOf("notes.md") + 1),
	)
	const hoverText = hovers
		.flatMap((hover) => hover.contents)
		.map((content) => (typeof content === "string" ? content : content.value))
		.join("\n")
	assert.match(hoverText, /\$embed_file\*\*: text \(\.md\) · 8 bytes · 1 line/)
	step("hovering $embed_file tells the file's kind and size")

	const cDiagnostics = await waitFor(() => {
		const found = vscode.languages
			.getDiagnostics(colorsFile)
			.filter((diagnostic) => diagnostic.code === "missing-c-path")
		return found.length > 0 ? found : undefined
	}, "the missing header warning")
	assert.equal(cDiagnostics.length, 1)
	assert.match(cDiagnostics[0]?.message ?? "", /missing\.h does not exist/)
	const callLine = extrasText.findIndex((line) => line.includes("C.add(1, 2)"))
	const cDefinition = await vscode.commands.executeCommand<
		(vscode.Location | vscode.LocationLink)[]
	>(
		"vscode.executeDefinitionProvider",
		colorsFile,
		new vscode.Position(callLine, (extrasText[callLine] ?? "").indexOf("add") + 1),
	)
	const header = cDefinition
		.map((item) => ("targetUri" in item ? item.targetUri : item.uri))
		.find((uri) => uri.fsPath.endsWith("lib.h"))
	assert.ok(header, `C.add goes to lib.h: ${JSON.stringify(cDefinition)}`)
	step("C interop: a missing header is a warning; C.add goes to its header")

	const vmodUri = vscode.Uri.file(path.join(root, "v.mod"))
	await vscode.window.showTextDocument(vmodUri)
	const vmodDiagnostic = await waitFor(
		() =>
			vscode.languages
				.getDiagnostics(vmodUri)
				.find((diagnostic) => diagnostic.code === "missing-dependency"),
		"the missing dependency in v.mod",
	)
	assert.match(vmodDiagnostic.message, /nothere is not installed/)
	const fixes = await vscode.commands.executeCommand<vscode.CodeAction[]>(
		"vscode.executeCodeActionProvider",
		vmodUri,
		vmodDiagnostic.range,
	)
	assert.ok(fixes.some((fix) => fix.title === "Install nothere"))
	const vmodHover = await vscode.commands.executeCommand<vscode.Hover[]>(
		"vscode.executeHoverProvider",
		vmodUri,
		new vscode.Position(2, 3),
	)
	assert.match(
		vmodHover
			.flatMap((hover) => hover.contents)
			.map((content) => (typeof content === "string" ? content : content.value))
			.join(""),
		/semantic versioning/,
	)
	step("v.mod: a missing dependency offers Install; fields have docs")

	const routes = await api.routes.all()
	assert.deepEqual(
		routes.map((route) => `${route.methods.join("|")} ${route.path}`),
		["GET /", "POST /items", "GET /items/:id"],
	)
	assert.equal(api.routes.baseUrl(), "http://localhost:8080")
	step("the Routes view lists the veb routes")

	const template = vscode.Uri.file(path.join(root, "templates", "index.html"))
	await vscode.workspace.openTextDocument(template)
	const semantic = await vscode.commands.executeCommand<vscode.SemanticTokens>(
		"vscode.provideDocumentSemanticTokens",
		template,
	)
	assert.ok(semantic && semantic.data.length >= 5 * 3, "template tokens")
	step("V templates get colors for @if, @for and @{...}")

	// Phase 4: tools
	const json = await vscode.commands.executeCommand<vscode.TextDocument>("vdev.jsonToStruct", {
		json: '{"userName": "a", "tags": ["x"]}',
		root: "User",
	})
	assert.match(
		json.getText(),
		/struct User \{\n\tuser_name string @\[json: 'userName'\]\n\ttags +\[\]string\n\}/,
	)
	step("JSON to Struct writes V structs, formatted by v fmt")

	const hits = await vscode.commands.executeCommand<{ file: string; line: number }[]>(
		"vdev.where",
		{
			kind: "fn",
			name: "one",
		},
	)
	assert.ok(
		hits.some((hit) => hit.file.endsWith(path.join("lib", "util.v")) && hit.line === 2),
		JSON.stringify(hits),
	)
	step("Find Symbol finds a function with v where")

	const docs = await vscode.commands.executeCommand<string>(
		"vdev.docs.module",
		path.join(root, "lib"),
	)
	assert.match(fs.readFileSync(docs, "utf8"), /fn one\(\) int/)
	step("Module Docs writes the module's v doc as Markdown")

	const duplicates = await vscode.commands.executeCommand<string>("vdev.duplicates")
	const duplicatesReport = fs.readFileSync(duplicates, "utf8")
	assert.match(duplicatesReport, /^# Duplicate functions/)
	assert.match(
		duplicatesReport,
		/identical, 2 places, 11 lines: \[`sum`\]\([^)]*#L\d+\), \[`sum`\]\([^)]*#L\d+\)/,
	)
	// Relative links: the Markdown preview opens no `file:` link.
	assert.match(
		duplicatesReport,
		/\[examples\/one\/main\.v:3\]\(\.\.\/[^)]*examples\/one\/main\.v#L3\)/,
	)
	step("Duplicates finds the copied function and links both places")

	const mainDoc = await vscode.workspace.openTextDocument(main)
	const mainEditor = await vscode.window.showTextDocument(mainDoc)
	const printLine = mainDoc
		.getText()
		.split("\n")
		.findIndex((line) => line.includes("println"))
	mainEditor.selection = new vscode.Selection(printLine, 1, printLine, 1)
	await vscode.commands.executeCommand("vdev.viewGeneratedC")
	const cEditor = await waitFor(
		() =>
			vscode.window.visibleTextEditors.find((open) =>
				open.document.uri.fsPath.endsWith("main.c"),
			),
		"the generated C",
	)
	assert.match(
		cEditor.document.lineAt(cEditor.selection.active.line).text,
		/^\w[\w\s*]*\b(?:w?main|main__main)\(/,
		"the cursor is on main's C",
	)
	step("View Generated C opens the C beside, at the function")

	await vscode.window.showTextDocument(mainDoc)
	await vscode.commands.executeCommand("vdev.profile")
	await waitFor(() => (api.profile.current.length > 0 ? true : undefined), "the profile", 120_000)
	assert.ok(api.profile.current.some((entry) => entry.symbol === "main"))
	step(`Profile runs the program and reads ${api.profile.current.length} functions`)

	const parent = fs.mkdtempSync(path.join(path.dirname(root), "new-"))
	const created = await vscode.commands.executeCommand<string>("vdev.newProject", {
		template: "gg",
		name: "demo_gg",
		parent,
	})
	assert.ok(fs.existsSync(path.join(created, "v.mod")))
	assert.match(fs.readFileSync(path.join(created, "main.v"), "utf8"), /gg\.new_context/)
	step("New Project makes a gg project with v new")

	await phase6(api, root)
}

/** The extras of phase 6: grammar scopes, themes, check-md, Image to SVG. */
async function phase6(api: VDevApi, root: string): Promise<void> {
	const grammarFile = vscode.Uri.file(path.join(root, "extras", "grammar.v"))
	await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(grammarFile))
	const tokens = await vscode.commands.executeCommand<{ c: string; t: string }[]>(
		"_workbench.captureSyntaxTokens",
		grammarFile,
	)
	const scopeOf = (text: string) => tokens.find((token) => token.c === text)?.t ?? ""
	assert.match(
		scopeOf("$if"),
		/keyword\.control\.comptime\.v/,
		JSON.stringify(tokens.slice(0, 60)),
	)
	assert.match(scopeOf("@FN"), /variable\.language\.comptime\.v/)
	assert.match(scopeOf("heap"), /storage\.modifier\.attribute\.v/)
	const extrasTokens = await vscode.commands.executeCommand<{ c: string; t: string }[]>(
		"_workbench.captureSyntaxTokens",
		vscode.Uri.file(path.join(root, "extras", "extras.v")),
	)
	const extrasScope = (text: string) => extrasTokens.find((token) => token.c === text)?.t ?? ""
	assert.match(extrasScope("C"), /entity\.name\.namespace\.c\.v/)
	assert.match(extrasScope("flag"), /keyword\.control\.directive\.v/)
	step("the grammar scopes $if, @FN, @[heap], C. and #flag on their own")

	const workbench = vscode.workspace.getConfiguration("workbench")
	await workbench.update("colorTheme", "VDev Light", vscode.ConfigurationTarget.Global)
	await waitFor(
		() =>
			vscode.window.activeColorTheme.kind === vscode.ColorThemeKind.Light ? true : undefined,
		"VDev Light",
	)
	await workbench.update("colorTheme", "VDev Dark", vscode.ConfigurationTarget.Global)
	await waitFor(
		() =>
			vscode.window.activeColorTheme.kind === vscode.ColorThemeKind.Dark ? true : undefined,
		"VDev Dark",
	)
	step("the VDev Light and VDev Dark themes load")

	const guide = vscode.Uri.file(path.join(root, "docs", "guide.md"))
	const skipped = vscode.Uri.file(path.join(root, "docs", "skipped.md"))
	const guideDoc = await vscode.workspace.openTextDocument(guide)
	await vscode.workspace.openTextDocument(skipped)
	await new Promise((resolve) => setTimeout(resolve, 1000))
	const checkMd = (uri: vscode.Uri) =>
		vscode.languages.getDiagnostics(uri).filter((d) => d.source === "check-md")
	assert.equal(checkMd(guide).length, 0, "off by default")
	await vscode.workspace
		.getConfiguration("vdev.markdown")
		.update("check", true, vscode.ConfigurationTarget.Workspace)
	const found = await waitFor(() => {
		const list = checkMd(guide)
		return list.some((d) => d.code === "fmt") ? list : undefined
	}, "check-md problems with v fmt")
	const lines = (code: string) =>
		found.filter((d) => d.code === code).map((d) => d.range.start.line)
	assert.deepEqual(lines("line-length"), [4])
	assert.deepEqual(lines("anchor"), [2])
	assert.deepEqual(lines("fence"), [6])
	assert.deepEqual(lines("fmt"), [10], "only the unformatted example")
	assert.match(found.find((d) => d.code === "anchor")!.message, /#missing/)
	assert.equal(checkMd(skipped).length, 0, ".vcheckignore is respected")
	step("check-md: line length, anchors, ```v words and v fmt; .vcheckignore skips")

	await vscode.window.showTextDocument(guideDoc)
	const fmtProblem = found.find((d) => d.code === "fmt")!
	const actions = await vscode.commands.executeCommand<vscode.CodeAction[]>(
		"vscode.executeCodeActionProvider",
		guide,
		fmtProblem.range,
	)
	const fix = actions.find((action) => action.title === "Format this example with v fmt")
	assert.ok(fix?.edit, "the quick fix")
	await vscode.workspace.applyEdit(fix.edit)
	assert.equal(
		guideDoc.getText().split(/\r?\n/).slice(11, 14).join("\n"),
		"fn main() {\n\tprintln('hi')\n}",
	)
	await waitFor(
		() => (checkMd(guide).some((d) => d.code === "fmt") ? undefined : true),
		"the fmt problem to go",
	)
	await guideDoc.save()
	step("the quick fix formats the example with v fmt")

	await vscode.workspace
		.getConfiguration("vdev.vectorize")
		.update("enabled", true, vscode.ConfigurationTarget.Workspace)
	await vscode.commands.executeCommand("vdev.vectorize", "logo.png")
	const traced = await waitFor(() => api.vectorizer.lastResult, "the traced image", 60_000)
	assert.equal(traced.width, 48)
	assert.equal(traced.height, 40)
	assert.equal(traced.layers, 1)
	assert.ok(traced.shapes >= 1)
	step(`Image to SVG finds logo.png by name and traces it (${traced.shapes} shape)`)
}
