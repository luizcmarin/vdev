/** The language features of phase 4, on the editor side: colors, the hover
 * over embedded files, C interop (missing paths, the header of a `C.fn`) and
 * `v.mod` (problems, field documentation, completion). The logic is in
 * `src/core/`; here it only meets VS Code. */

import * as fs from "node:fs"
import * as path from "node:path"
import * as vscode from "vscode"
import {
	cNameAt,
	findCDeclaration,
	missingCPaths,
	moduleHeaders,
	type PathRoots,
} from "../core/cInterop"
import { colorTexts, findColors } from "../core/colors"
import {
	describeFile,
	embeddedFileAt,
	embeddedFileMarkdown,
	resolveEmbedded,
} from "../core/fileInfo"
import { findVmodRoot } from "../core/stringPaths"
import { looksLikeTemplate, templateTokens } from "../core/templates"
import { resolveV } from "../core/toolchain"
import { parseDependency } from "../core/vmod"
import {
	atFieldStart,
	checkVMod,
	dependencyTyped,
	vmodFieldDocs,
	vmodPlaceAt,
} from "../core/vmodCheck"
import { installedModules, resolveDependencies, vmodulesPath } from "../core/vmodules"
import { vSelector } from "./features"

const vmodSelector: vscode.DocumentSelector = [{ language: "v.mod" }]

/** The roots `@VMODROOT` and `@VEXEROOT` stand for, seen from `dir`. */
function rootsFor(dir: string, uri?: vscode.Uri): PathRoots {
	const folder = uri ? vscode.workspace.getWorkspaceFolder(uri) : undefined
	const configured = vscode.workspace
		.getConfiguration("vdev", uri)
		.get<string>("executablePath", "")
	const executable = resolveV(configured, folder?.uri.fsPath)
	let vexeRoot = executable ? path.dirname(executable) : undefined
	try {
		if (executable) vexeRoot = path.dirname(fs.realpathSync(executable))
	} catch {
		// Keep the folder of the path as given.
	}
	return { vmodRoot: findVmodRoot(dir), vexeRoot }
}

const fromSeverity = {
	error: vscode.DiagnosticSeverity.Error,
	warning: vscode.DiagnosticSeverity.Warning,
	information: vscode.DiagnosticSeverity.Information,
}

/** C interop problems: `#include` and `#flag` paths that do not exist. They
 * are read from the text, so they update as you type. */
class CPathDiagnostics implements vscode.Disposable {
	private readonly collection = vscode.languages.createDiagnosticCollection("vdev-c")
	private readonly timers = new Map<string, ReturnType<typeof setTimeout>>()
	private readonly subscriptions: vscode.Disposable[]

	constructor() {
		this.subscriptions = [
			vscode.workspace.onDidOpenTextDocument((document) => this.check(document)),
			vscode.workspace.onDidSaveTextDocument((document) => this.check(document)),
			vscode.workspace.onDidChangeTextDocument((event) => this.later(event.document)),
			vscode.workspace.onDidCloseTextDocument((document) =>
				this.collection.delete(document.uri),
			),
			vscode.workspace.onDidChangeConfiguration((event) => {
				if (event.affectsConfiguration("vdev.cInterop")) this.checkAll()
			}),
		]
		this.checkAll()
	}

	private checkAll(): void {
		for (const document of vscode.workspace.textDocuments) this.check(document)
	}

	private later(document: vscode.TextDocument): void {
		const key = document.uri.toString()
		clearTimeout(this.timers.get(key))
		this.timers.set(
			key,
			setTimeout(() => {
				this.timers.delete(key)
				this.check(document)
			}, 400),
		)
	}

	check(document: vscode.TextDocument): void {
		if (document.languageId !== "v" || document.uri.scheme !== "file") return
		const enabled = vscode.workspace
			.getConfiguration("vdev.cInterop", document.uri)
			.get<boolean>("checkPaths", true)
		const text = document.getText()
		if (!enabled || !/^\s*#\s*(?:include|flag|preinclude|postinclude|insert)\b/m.test(text)) {
			this.collection.delete(document.uri)
			return
		}
		const dir = path.dirname(document.uri.fsPath)
		const diagnostics = missingCPaths(text, dir, rootsFor(dir, document.uri)).map((missing) => {
			const diagnostic = new vscode.Diagnostic(
				new vscode.Range(missing.line, missing.start, missing.line, missing.end),
				missing.message,
				vscode.DiagnosticSeverity.Warning,
			)
			diagnostic.source = "vdev"
			diagnostic.code = "missing-c-path"
			return diagnostic
		})
		this.collection.set(document.uri, diagnostics)
	}

	dispose(): void {
		for (const timer of this.timers.values()) clearTimeout(timer)
		for (const subscription of this.subscriptions) subscription.dispose()
		this.collection.dispose()
	}
}

/** The V files of a document's folder, the document's own text as it is now. */
function moduleSources(document: vscode.TextDocument): { dir: string; text: string }[] {
	const dir = path.dirname(document.uri.fsPath)
	const sources = [{ dir, text: document.getText() }]
	let names: string[] = []
	try {
		names = fs.readdirSync(dir)
	} catch {
		return sources
	}
	for (const name of names) {
		if (!name.endsWith(".v") || name.endsWith("_test.v")) continue
		const file = path.join(dir, name)
		if (path.resolve(file) === path.resolve(document.uri.fsPath)) continue
		try {
			sources.push({ dir, text: fs.readFileSync(file, "utf8") })
		} catch {
			// Unreadable files declare nothing.
		}
	}
	return sources
}

/** Problems of `v.mod`, and dependencies that are not installed. */
class VModDiagnostics implements vscode.Disposable {
	private readonly collection = vscode.languages.createDiagnosticCollection("vdev-vmod")
	private readonly subscriptions: vscode.Disposable[]

	constructor() {
		this.subscriptions = [
			vscode.workspace.onDidOpenTextDocument((document) => this.check(document)),
			vscode.workspace.onDidChangeTextDocument((event) => this.check(event.document)),
			vscode.workspace.onDidCloseTextDocument((document) =>
				this.collection.delete(document.uri),
			),
			vscode.tasks.onDidEndTaskProcess(() => {
				for (const document of vscode.workspace.textDocuments) this.check(document)
			}),
		]
		for (const document of vscode.workspace.textDocuments) this.check(document)
	}

	check(document: vscode.TextDocument): void {
		if (document.languageId !== "v.mod") return
		const text = document.getText()
		const { fields, problems } = checkVMod(text)
		const range = (start: number, end: number) =>
			new vscode.Range(document.positionAt(start), document.positionAt(end))
		const diagnostics = problems.map((problem) => {
			const diagnostic = new vscode.Diagnostic(
				range(problem.start, problem.end),
				problem.message,
				fromSeverity[problem.severity],
			)
			diagnostic.source = "v.mod"
			return diagnostic
		})
		const dependencies = fields.find((field) => field.key === "dependencies")
		if (dependencies && document.uri.scheme === "file") {
			const items = dependencies.values.filter((item) => item.value.trim())
			const resolved = resolveDependencies(
				items.map((item) => item.value),
				path.dirname(document.uri.fsPath),
				vmodulesPath(),
			)
			for (const [index, dependency] of resolved.entries()) {
				if (dependency.dir) continue
				const item = items[index] as (typeof items)[number]
				const diagnostic = new vscode.Diagnostic(
					range(item.start, item.end),
					`${dependency.name} is not installed. Install it with \`v install\`.`,
					vscode.DiagnosticSeverity.Warning,
				)
				diagnostic.source = "v.mod"
				diagnostic.code = "missing-dependency"
				diagnostics.push(diagnostic)
			}
		}
		this.collection.set(document.uri, diagnostics)
	}

	dispose(): void {
		for (const subscription of this.subscriptions) subscription.dispose()
		this.collection.dispose()
	}
}

const templateLegend = new vscode.SemanticTokensLegend([
	"keyword",
	"variable",
	"string",
	"parameter",
])
const templateKinds = { keyword: 0, variable: 1, string: 2, expression: 3 } as const

export function registerExtraLanguageFeatures(context: vscode.ExtensionContext): void {
	context.subscriptions.push(
		// V's HTML templates. VDev runs only in V workspaces, so HTML elsewhere
		// is never touched; and only files that use the directives get colors.
		vscode.languages.registerDocumentSemanticTokensProvider(
			{ language: "html", scheme: "file" },
			{
				provideDocumentSemanticTokens(document) {
					const builder = new vscode.SemanticTokensBuilder(templateLegend)
					const text = document.getText()
					if (!looksLikeTemplate(text)) return builder.build()
					for (const token of templateTokens(text)) {
						builder.push(
							token.line,
							token.start,
							token.length,
							templateKinds[token.kind],
						)
					}
					return builder.build()
				},
			},
			templateLegend,
		),

		new CPathDiagnostics(),
		new VModDiagnostics(),

		vscode.languages.registerColorProvider(vSelector, {
			provideDocumentColors(document) {
				return findColors(document.getText()).map(
					(color) =>
						new vscode.ColorInformation(
							new vscode.Range(
								document.positionAt(color.start),
								document.positionAt(color.end),
							),
							new vscode.Color(
								color.red / 255,
								color.green / 255,
								color.blue / 255,
								color.alpha / 255,
							),
						),
				)
			},
			provideColorPresentations(color, { document, range }) {
				const written = findColors(document.getText(range))[0]
				return colorTexts(
					{
						red: color.red * 255,
						green: color.green * 255,
						blue: color.blue * 255,
						alpha: color.alpha * 255,
					},
					written?.form ?? "rgb",
					written?.module ?? "gg",
				).map((item) => {
					const presentation = new vscode.ColorPresentation(item.label)
					presentation.textEdit = new vscode.TextEdit(range, item.text)
					return presentation
				})
			},
		}),

		vscode.languages.registerHoverProvider(vSelector, {
			provideHover(document, position) {
				const line = document.lineAt(position.line).text
				const found = embeddedFileAt(line, position.character)
				if (!found || found.path.includes("$")) return undefined
				const dir =
					document.uri.scheme === "file"
						? path.dirname(document.uri.fsPath)
						: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath
				if (!dir) return undefined
				const file = resolveEmbedded(found.path, dir, rootsFor(dir, document.uri))
				if (!file) return undefined
				return new vscode.Hover(
					new vscode.MarkdownString(
						embeddedFileMarkdown(found.call, found.path, describeFile(file)),
					),
					new vscode.Range(position.line, found.start, position.line, found.end),
				)
			},
		}),

		vscode.languages.registerDefinitionProvider(vSelector, {
			provideDefinition(document, position) {
				const name = cNameAt(document.lineAt(position.line).text, position.character)
				if (!name || document.uri.scheme !== "file") return undefined
				const dir = path.dirname(document.uri.fsPath)
				const headers = moduleHeaders(moduleSources(document), rootsFor(dir, document.uri))
				for (const header of headers) {
					let text: string
					try {
						text = fs.readFileSync(header, "utf8")
					} catch {
						continue
					}
					const found = findCDeclaration(text, name)
					if (found) {
						return new vscode.Location(
							vscode.Uri.file(header),
							new vscode.Position(found.line, found.character),
						)
					}
				}
				return undefined
			},
		}),

		vscode.languages.registerHoverProvider(vmodSelector, {
			provideHover(document, position) {
				const place = vmodPlaceAt(document.getText(), document.offsetAt(position))
				if (!place) return undefined
				if (place.kind === "key") {
					const doc = vmodFieldDocs[place.key]
					return doc
						? new vscode.Hover(new vscode.MarkdownString(`**${place.key}**: ${doc}`))
						: undefined
				}
				if (place.key !== "dependencies" || document.uri.scheme !== "file") return undefined
				const [dependency] = resolveDependencies(
					[place.value],
					path.dirname(document.uri.fsPath),
					vmodulesPath(),
				)
				if (!dependency) return undefined
				const lines = [
					`**${dependency.name}**${dependency.version ? ` @ ${dependency.version}` : ""}`,
				]
				lines.push(
					dependency.dir
						? `Installed${dependency.installedVersion ? `, version ${dependency.installedVersion}` : ""}, in \`${dependency.dir}\`.`
						: "Not installed.",
				)
				return new vscode.Hover(
					new vscode.MarkdownString(lines.join("\n\n")),
					new vscode.Range(
						document.positionAt(place.start),
						document.positionAt(place.end),
					),
				)
			},
		}),

		vscode.languages.registerCompletionItemProvider(
			vmodSelector,
			{
				provideCompletionItems(document, position) {
					const text = document.getText()
					const offset = document.offsetAt(position)
					const typed = dependencyTyped(text, offset)
					if (typed !== undefined) {
						const listed = new Set(
							(
								checkVMod(text).fields.find((field) => field.key === "dependencies")
									?.values ?? []
							).map((item) => parseDependency(item.value).name),
						)
						const range = new vscode.Range(
							position.translate(0, -typed.length),
							position,
						)
						return installedModules(vmodulesPath())
							.filter((module) => !listed.has(module.importPath))
							.map((module) => {
								const item = new vscode.CompletionItem(
									module.importPath,
									vscode.CompletionItemKind.Module,
								)
								item.detail = module.version
									? `installed, ${module.version}`
									: "installed"
								item.documentation = module.description || undefined
								item.range = range
								return item
							})
					}
					if (!atFieldStart(text, offset)) return undefined
					const present = new Set(checkVMod(text).fields.map((field) => field.key))
					return Object.entries(vmodFieldDocs)
						.filter(([key]) => !present.has(key))
						.map(([key, doc]) => {
							const item = new vscode.CompletionItem(
								key,
								vscode.CompletionItemKind.Field,
							)
							item.documentation = new vscode.MarkdownString(doc)
							item.insertText = new vscode.SnippetString(
								key === "dependencies" || key === "workspaces"
									? `${key}: ['$1']`
									: key === "catalog"
										? `${key}: {\n\t$1\n}`
										: `${key}: '$1'`,
							)
							return item
						})
				},
			},
			"'",
			'"',
		),

		vscode.languages.registerCodeActionsProvider(
			vmodSelector,
			{
				provideCodeActions(document, _range, { diagnostics }) {
					return diagnostics
						.filter((diagnostic) => diagnostic.code === "missing-dependency")
						.map((diagnostic) => {
							const spec = document.getText(diagnostic.range).slice(1, -1)
							const action = new vscode.CodeAction(
								`Install ${parseDependency(spec).name}`,
								vscode.CodeActionKind.QuickFix,
							)
							action.diagnostics = [diagnostic]
							action.command = {
								title: action.title,
								command: "vdev.modules.install",
								arguments: [parseDependency(spec).name],
							}
							return action
						})
				},
			},
			{ providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] },
		),
	)
}
