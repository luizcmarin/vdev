/** The V language features in VS Code: the editor side of `core/engine.ts`.
 *
 * Each provider turns an editor question into an engine question and the
 * answer back into editor objects; the logic itself lives in `src/core/`.
 */

import * as os from "node:os"
import * as path from "node:path"
import * as vscode from "vscode"
import { type CompletionKind, type Doc, type FunctionItem, type Loc, VEngine } from "../core/engine"
import { fillStruct, organizeImports, structLiteralAt } from "../core/edits"
import { foldingRanges } from "../core/folding"
import { formatWithV } from "../core/format"
import { describeNumber, numberAt } from "../core/numbers"
import { samePath } from "../core/overlay"
import { missingModule, unusedImport } from "../core/protocol"
import { findVmodRoot, pathEntries, resolveVPath, vStringPathAt } from "../core/stringPaths"
import { importInsertion, isIdentifier, type VSymbolKind } from "../core/vSource"
import { Diagnostics } from "./diagnostics"
import { docOf, signalOf, toPosition, toRange, VSCodeHost } from "./host"

export const vSelector: vscode.DocumentSelector = [
	{ language: "v", scheme: "file" },
	{ language: "v", scheme: "untitled" },
]

const symbolKinds: Record<VSymbolKind, vscode.SymbolKind> = {
	module: vscode.SymbolKind.Module,
	function: vscode.SymbolKind.Function,
	method: vscode.SymbolKind.Method,
	struct: vscode.SymbolKind.Struct,
	field: vscode.SymbolKind.Field,
	enum: vscode.SymbolKind.Enum,
	enumMember: vscode.SymbolKind.EnumMember,
	interface: vscode.SymbolKind.Interface,
	type: vscode.SymbolKind.TypeParameter,
	constant: vscode.SymbolKind.Constant,
	global: vscode.SymbolKind.Variable,
}

const completionKinds: Record<CompletionKind, vscode.CompletionItemKind> = {
	module: vscode.CompletionItemKind.Module,
	function: vscode.CompletionItemKind.Function,
	method: vscode.CompletionItemKind.Method,
	struct: vscode.CompletionItemKind.Struct,
	field: vscode.CompletionItemKind.Field,
	enum: vscode.CompletionItemKind.Enum,
	enumMember: vscode.CompletionItemKind.EnumMember,
	interface: vscode.CompletionItemKind.Interface,
	type: vscode.CompletionItemKind.TypeParameter,
	constant: vscode.CompletionItemKind.Constant,
	global: vscode.CompletionItemKind.Variable,
	variable: vscode.CompletionItemKind.Variable,
	keyword: vscode.CompletionItemKind.Keyword,
	builtin: vscode.CompletionItemKind.Function,
}

const foldingKinds = {
	comment: vscode.FoldingRangeKind.Comment,
	imports: vscode.FoldingRangeKind.Imports,
	region: vscode.FoldingRangeKind.Region,
}

/** Registers every V language feature. Returns the engine, for the tests. */
export function registerLanguageFeatures(
	context: vscode.ExtensionContext,
	output: vscode.LogOutputChannel,
	onBusy: (running: number) => void,
): VEngine {
	const host = new VSCodeHost(output)
	const engine = new VEngine(host, { onBusy })
	const diagnostics = new Diagnostics(engine)

	/** The editor location of an engine location: a scratch file written for a
	 * never-saved buffer is that buffer. */
	const location = (loc: Loc, document: vscode.TextDocument, doc: Doc) =>
		new vscode.Location(
			document.uri.scheme !== "file" && samePath(loc.file, doc.file)
				? document.uri
				: vscode.Uri.file(loc.file),
			toPosition(loc),
		)

	/** Call hierarchy items carry the engine's item they were made from. */
	const hierarchy = new WeakMap<vscode.CallHierarchyItem, FunctionItem>()
	const callItem = (item: FunctionItem) => {
		const result = new vscode.CallHierarchyItem(
			item.kind === "method" ? vscode.SymbolKind.Method : vscode.SymbolKind.Function,
			item.name,
			item.detail,
			vscode.Uri.file(item.file),
			toRange(item.range),
			toRange(item.selection),
		)
		hierarchy.set(result, item)
		return result
	}

	const inlaySetting = (key: string, fallback: boolean, uri: vscode.Uri) =>
		vscode.workspace.getConfiguration("vdev.inlayHints", uri).get<boolean>(key, fallback)

	context.subscriptions.push(
		{ dispose: () => engine.dispose() },
		diagnostics,

		vscode.languages.registerHoverProvider(vSelector, {
			async provideHover(document, position, token) {
				const answer = await engine.hover(
					docOf(engine, document),
					position,
					signalOf(token),
				)
				if (!answer) return undefined
				return new vscode.Hover(
					new vscode.MarkdownString(answer.markdown),
					new vscode.Range(position.line, answer.start, position.line, answer.end),
				)
			},
		}),

		vscode.languages.registerHoverProvider(vSelector, {
			provideHover(document, position) {
				const number = numberAt(document.lineAt(position.line).text, position.character)
				if (!number) return undefined
				return new vscode.Hover(
					new vscode.MarkdownString(describeNumber(number)),
					new vscode.Range(position.line, number.start, position.line, number.end),
				)
			},
		}),

		vscode.languages.registerDefinitionProvider(vSelector, {
			async provideDefinition(document, position, token) {
				const doc = docOf(engine, document)
				const found = await engine.definition(doc, position, signalOf(token))
				return found ? location(found, document, doc) : undefined
			},
		}),

		vscode.languages.registerTypeDefinitionProvider(vSelector, {
			async provideTypeDefinition(document, position, token) {
				const doc = docOf(engine, document)
				const found = await engine.typeDefinition(doc, position, signalOf(token))
				return found.map((loc) => location(loc, document, doc))
			},
		}),

		vscode.languages.registerCallHierarchyProvider(vSelector, {
			async prepareCallHierarchy(document, position, token) {
				const item = await engine.prepareCallHierarchy(
					docOf(engine, document),
					position,
					signalOf(token),
				)
				return item ? callItem(item) : undefined
			},
			async provideCallHierarchyIncomingCalls(item, token) {
				const known = hierarchy.get(item)
				if (!known) return []
				const calls = await engine.incomingCalls(known, signalOf(token))
				return calls.map(
					(call) =>
						new vscode.CallHierarchyIncomingCall(
							callItem(call.item),
							call.ranges.map(toRange),
						),
				)
			},
			async provideCallHierarchyOutgoingCalls(item, token) {
				const known = hierarchy.get(item)
				if (!known) return []
				const calls = await engine.outgoingCalls(known, signalOf(token))
				return calls.map(
					(call) =>
						new vscode.CallHierarchyOutgoingCall(
							callItem(call.item),
							call.ranges.map(toRange),
						),
				)
			},
		}),

		vscode.languages.registerSignatureHelpProvider(
			vSelector,
			{
				async provideSignatureHelp(document, position, token) {
					const answer = await engine.signatureHelp(
						docOf(engine, document),
						document.offsetAt(position),
						signalOf(token),
					)
					if (!answer) return undefined
					const help = new vscode.SignatureHelp()
					help.signatures = answer.signatures.map((signature) => {
						const info = new vscode.SignatureInformation(
							signature.label,
							signature.documentation,
						)
						info.parameters = signature.parameters.map(
							(parameter) => new vscode.ParameterInformation(parameter),
						)
						return info
					})
					help.activeSignature = answer.activeSignature
					help.activeParameter = answer.activeParameter
					return help
				},
			},
			"(",
			",",
		),

		vscode.languages.registerCompletionItemProvider(
			vSelector,
			{
				async provideCompletionItems(document, position, token) {
					const answer = await engine.completion(
						docOf(engine, document),
						position,
						signalOf(token),
					)
					return answer?.map((entry) => {
						const item = new vscode.CompletionItem(
							entry.label,
							completionKinds[entry.kind],
						)
						if (entry.detail) item.detail = entry.detail
						if (entry.documentation) {
							item.documentation = new vscode.MarkdownString(entry.documentation)
						}
						return item
					})
				},
			},
			".",
		),

		vscode.languages.registerCompletionItemProvider(
			vSelector,
			{
				provideCompletionItems(document, position) {
					if (
						!vscode.workspace
							.getConfiguration("vdev", document.uri)
							.get("stringPaths", true)
					) {
						return undefined
					}
					const typed = vStringPathAt(document.getText(), document.offsetAt(position))
					if (typed === undefined) return undefined
					const dir =
						document.uri.scheme === "file"
							? path.dirname(document.uri.fsPath)
							: (vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? os.homedir())
					const executable = typed.startsWith("@VEXEROOT")
						? host.vExecutable(document.uri.fsPath)
						: undefined
					const resolved = resolveVPath(typed, dir, {
						vmodRoot: typed.startsWith("@VMODROOT") ? findVmodRoot(dir) : undefined,
						vexeRoot: executable ? path.dirname(executable) : undefined,
						home: os.homedir(),
					})
					if (!resolved) return undefined
					const range = new vscode.Range(
						position.line,
						position.character - resolved.partial.length,
						position.line,
						position.character,
					)
					return pathEntries(resolved.dir, resolved.partial).map((entry, index) => {
						const item = new vscode.CompletionItem(
							entry.name,
							entry.directory
								? vscode.CompletionItemKind.Folder
								: vscode.CompletionItemKind.File,
						)
						item.range = range
						item.sortText = String(index).padStart(5, "0")
						if (entry.directory) {
							item.insertText = `${entry.name}/`
							item.command = {
								command: "editor.action.triggerSuggest",
								title: "Suggest",
							}
						}
						return item
					})
				},
			},
			"/",
			"\\",
			"'",
			'"',
		),

		vscode.languages.registerInlayHintsProvider(vSelector, {
			async provideInlayHints(document, range, token) {
				const types = inlaySetting("variableTypes", true, document.uri)
				const names = inlaySetting("parameterNames", false, document.uri)
				if (!types && !names) return []
				const hints = await engine.inlayHints(docOf(engine, document), signalOf(token))
				return hints
					.filter((hint) => (hint.kind === "parameter" ? names : types))
					.filter((hint) => range.contains(toPosition(hint)))
					.map((hint) => {
						const inlay = new vscode.InlayHint(
							toPosition(hint),
							hint.label,
							hint.kind === "parameter"
								? vscode.InlayHintKind.Parameter
								: vscode.InlayHintKind.Type,
						)
						if (hint.tooltip) inlay.tooltip = hint.tooltip
						return inlay
					})
			},
		}),

		vscode.languages.registerDocumentSymbolProvider(vSelector, {
			provideDocumentSymbols(document) {
				const symbols = engine.symbolsOfText(
					document.uri.scheme === "file" ? document.uri.fsPath : document.uri.toString(),
					document.getText(),
				)
				const convert = (symbol: (typeof symbols)[number]): vscode.DocumentSymbol => {
					const endLine = Math.min(symbol.endLine, document.lineCount - 1)
					const range = new vscode.Range(
						symbol.line,
						0,
						endLine,
						document.lineAt(endLine).text.length,
					)
					const selection = new vscode.Range(
						symbol.line,
						symbol.character,
						symbol.line,
						symbol.character + symbol.name.length,
					)
					const result = new vscode.DocumentSymbol(
						symbol.name,
						symbol.detail,
						symbolKinds[symbol.kind],
						range,
						range.contains(selection) ? selection : range,
					)
					result.children = symbol.children.map(convert)
					return result
				}
				return symbols.map(convert)
			},
		}),

		vscode.languages.registerWorkspaceSymbolProvider({
			async provideWorkspaceSymbols(query, token) {
				const files = await vscode.workspace.findFiles(
					"**/*.{v,vsh}",
					"**/{node_modules,.git,.vmodules,out,dist}/**",
					5000,
					token,
				)
				return engine
					.workspaceSymbols(
						files.map((uri) => uri.fsPath),
						query,
						signalOf(token),
					)
					.map(
						({ symbol, file }) =>
							new vscode.SymbolInformation(
								symbol.name,
								symbolKinds[symbol.kind],
								symbol.detail,
								new vscode.Location(
									vscode.Uri.file(file),
									new vscode.Position(symbol.line, symbol.character),
								),
							),
					)
			},
		}),

		vscode.languages.registerReferenceProvider(vSelector, {
			async provideReferences(document, position, context, token) {
				const doc = docOf(engine, document)
				const found = await engine.references(doc, position, signalOf(token))
				if (!found) return undefined
				const length = found.name.length
				const span = (loc: Loc) => {
					const at = location(loc, document, doc)
					return new vscode.Location(
						at.uri,
						new vscode.Range(at.range.start, at.range.start.translate(0, length)),
					)
				}
				const isDeclaration = (loc: Loc) =>
					samePath(loc.file, found.declaration.file) &&
					loc.line === found.declaration.line &&
					loc.character === found.declaration.character
				const mentions = found.mentions.filter((loc) => !isDeclaration(loc)).map(span)
				return context.includeDeclaration
					? [span(found.declaration), ...mentions]
					: mentions
			},
		}),

		vscode.languages.registerRenameProvider(vSelector, {
			prepareRename(document, position) {
				const range = document.getWordRangeAtPosition(position, /[A-Za-z_]\w*/)
				if (!range || !isIdentifier(document.getText(range))) {
					throw new Error("Only an identifier can be renamed.")
				}
				return range
			},
			async provideRenameEdits(document, position, newName, token) {
				const spans = await engine.rename(
					docOf(engine, document),
					position,
					newName,
					signalOf(token),
				)
				const edit = new vscode.WorkspaceEdit()
				for (const span of spans) {
					edit.replace(vscode.Uri.file(span.file), toRange(span), newName)
				}
				return edit
			},
		}),

		vscode.languages.registerFoldingRangeProvider(vSelector, {
			provideFoldingRanges(document) {
				return foldingRanges(document.getText()).map(
					(fold) =>
						new vscode.FoldingRange(
							fold.start,
							fold.end,
							fold.kind ? foldingKinds[fold.kind] : undefined,
						),
				)
			},
		}),

		vscode.languages.registerDocumentFormattingEditProvider(vSelector, {
			async provideDocumentFormattingEdits(document) {
				const executable = host.vExecutable(document.uri.fsPath)
				if (!executable) {
					void vscode.window.showWarningMessage(
						"VDev cannot format: no V compiler found. Set `vdev.executablePath`.",
					)
					return []
				}
				const original = document.getText()
				const result = await formatWithV(
					executable,
					path.basename(document.fileName),
					original,
				)
				if (result.text === undefined) {
					output.warn(
						`v fmt left ${document.fileName} unformatted:\n${result.problem ?? ""}`,
					)
					vscode.window.setStatusBarMessage(
						"$(warning) v fmt: the file does not parse",
						5000,
					)
					return []
				}
				if (result.text === original) return []
				const all = new vscode.Range(0, 0, document.lineCount, 0)
				return [vscode.TextEdit.replace(document.validateRange(all), result.text)]
			},
		}),

		vscode.languages.registerCodeActionsProvider(
			vSelector,
			{
				async provideCodeActions(document, range, context, token) {
					const actions: vscode.CodeAction[] = []
					const doc = docOf(engine, document)
					const only = context.only
					const wants = (kind: vscode.CodeActionKind) =>
						!only || only.contains(kind) || kind.contains(only)

					if (wants(vscode.CodeActionKind.QuickFix)) {
						for (const diagnostic of context.diagnostics) {
							if (diagnostic.source !== "v") continue
							const missing = missingModule(diagnostic.message)
							if (missing) {
								for (const module of engine.modulesNamed(missing, doc)) {
									const action = new vscode.CodeAction(
										`Add \`import ${module}\``,
										vscode.CodeActionKind.QuickFix,
									)
									action.diagnostics = [diagnostic]
									action.isPreferred = true
									action.edit = new vscode.WorkspaceEdit()
									const { line, text } = importInsertion(doc.text, module)
									action.edit.insert(
										document.uri,
										new vscode.Position(line, 0),
										text,
									)
									actions.push(action)
								}
							}
							const unused = unusedImport(diagnostic.message)
							const line = diagnostic.range.start.line
							if (
								unused &&
								/^\s*import\s+[\w.]+(\s+as\s+\w+)?\s*$/.test(
									document.lineAt(line).text,
								)
							) {
								const action = new vscode.CodeAction(
									`Remove unused \`import ${unused}\``,
									vscode.CodeActionKind.QuickFix,
								)
								action.diagnostics = [diagnostic]
								action.isPreferred = true
								action.edit = new vscode.WorkspaceEdit()
								action.edit.delete(
									document.uri,
									document.lineAt(line).rangeIncludingLineBreak,
								)
								actions.push(action)
							}
						}
					}

					if (wants(vscode.CodeActionKind.SourceOrganizeImports)) {
						const unused = vscode.languages
							.getDiagnostics(document.uri)
							.map((diagnostic) => unusedImport(diagnostic.message))
							.filter((module): module is string => !!module)
						const edit = organizeImports(doc.text, unused)
						if (edit) {
							const action = new vscode.CodeAction(
								"Organize Imports",
								vscode.CodeActionKind.SourceOrganizeImports,
							)
							action.edit = new vscode.WorkspaceEdit()
							action.edit.replace(
								document.uri,
								new vscode.Range(
									document.positionAt(edit.start),
									document.positionAt(edit.end),
								),
								edit.text,
							)
							actions.push(action)
						}
					}

					if (wants(vscode.CodeActionKind.RefactorRewrite) && range.isEmpty) {
						const offset = document.offsetAt(range.start)
						const literal = structLiteralAt(doc.text, offset)
						if (literal && !literal.positional) {
							const fields = await engine.structFields(
								doc,
								document.positionAt(literal.nameOffset),
								signalOf(token),
							)
							const edit = fields && fillStruct(doc.text, literal, fields)
							if (edit) {
								const action = new vscode.CodeAction(
									`Fill \`${literal.type}\` fields`,
									vscode.CodeActionKind.RefactorRewrite,
								)
								action.edit = new vscode.WorkspaceEdit()
								action.edit.replace(
									document.uri,
									new vscode.Range(
										document.positionAt(edit.start),
										document.positionAt(edit.end),
									),
									edit.text,
								)
								actions.push(action)
							}
						}
					}
					return actions
				},
			},
			{
				providedCodeActionKinds: [
					vscode.CodeActionKind.QuickFix,
					vscode.CodeActionKind.SourceOrganizeImports,
					vscode.CodeActionKind.RefactorRewrite,
				],
			},
		),

		vscode.workspace.onDidChangeTextDocument((event) => {
			if (event.document.languageId === "v" && event.contentChanges.length > 0) {
				engine.forgetAnswers()
			}
		}),
		vscode.workspace.onDidSaveTextDocument((document) => {
			if (document.languageId === "v") engine.forgetAnswers()
		}),
		vscode.workspace.onDidCloseTextDocument((document) => {
			if (document.uri.scheme === "file") engine.forget(document.uri.fsPath)
		}),
		vscode.workspace.onDidChangeConfiguration((event) => {
			if (event.affectsConfiguration("vdev")) {
				engine.forgetAnswers()
				engine.forgetModules()
			}
		}),
	)
	diagnostics.start()
	return engine
}
