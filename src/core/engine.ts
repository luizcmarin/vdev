/** V language features answered by the V compiler itself, with no server.
 *
 * Every typed question (hover, definition, signature help, completion after a
 * dot, inlay hints, diagnostics, the verification behind references and
 * rename) is one `v -check` process speaking the compiler's `-line-info`
 * protocol (`protocol.ts`), run in a mirror of the project where unsaved
 * buffers are the files (`overlay.ts`). Questions that only need the shape of
 * the source (outline, workspace symbols, keywords, locals) are answered from
 * the text (`vSource.ts`) without a process at all.
 *
 * No `vscode` here. Positions are zero-based lines and UTF-16 characters, as
 * both VS Code and LSP count them; files are absolute paths. The editor glue
 * lives in `src/language/`, and a language server for other editors can sit on
 * this module the same way.
 */

import * as fs from "node:fs"
import * as path from "node:path"
import { CompilerOverlay, isInside, type OverlayView, projectRoot, samePath } from "./overlay"
import { compilerModules, collectModules, listVFiles } from "./projectFiles"
import {
	type CheckTarget,
	checkArgs,
	chooseCheckTarget,
	type CompilerFlags,
	type CompilerLocation,
	type DiagnosticSeverity,
	hoverTypeNames,
	type LineInfoQuestion,
	lineInfoArgs,
	parseAnswers,
	parseCompletions,
	parseDiagnostics,
	parseHover,
	parseInlayHints,
	parseLocation,
	parseSignatureHelp,
	reportsDeprecation,
	reportsUnused,
	type SiblingFile,
} from "./protocol"
import { CompilerRunner, type Lane, type RunResult } from "./runner"
import {
	byteToUtf16Column,
	callSites,
	codeOccurrences,
	declaresMain,
	docCommentAbove,
	documentSymbols,
	enclosingFunction,
	flattenSymbols,
	fuzzyMatch,
	importedModules,
	isCallAt,
	isIdentifier,
	localNames,
	moduleName,
	openCall,
	sanitize,
	stringOpenedBefore,
	typeProbe,
	utf16ToByteColumn,
	vBuiltins,
	vKeywords,
	type VSymbol,
	type VSymbolKind,
	wordAt,
} from "./vSource"

export interface Position {
	line: number
	character: number
}

export interface Loc extends Position {
	file: string
}

export interface Span {
	file: string
	start: Position
	end: Position
}

/** A document as the engine sees it: its real path and current text.
 * `version` (any number that changes with the text) lets answers be cached. */
export interface Doc {
	file: string
	text: string
	version?: number
}

/** What the engine needs from its host (VS Code, or a language server). */
export interface EngineHost {
	/** The current text of a file: its open buffer, else what is on disk. */
	textOf(file: string): string | undefined
	/** The text of every unsaved V buffer, by absolute path. */
	buffers(): ReadonlyMap<string, string>
	/** The `v` to run for a file, or undefined when there is none. */
	vExecutable(file: string): string | undefined
	/** `-d` defines and extra arguments for a file. */
	flags(file: string): CompilerFlags
	log(message: string): void
}

export interface HoverAnswer {
	markdown: string
	/** The identifier hovered, on the asked line. */
	start: number
	end: number
}

export interface SignatureAnswer {
	signatures: { label: string; documentation?: string; parameters: string[] }[]
	activeSignature: number
	activeParameter: number
}

export type CompletionKind = VSymbolKind | "variable" | "keyword" | "builtin"

export interface CompletionAnswer {
	label: string
	kind: CompletionKind
	detail?: string
	documentation?: string
}

export interface InlayHintAnswer extends Position {
	label: string
	kind: "type" | "parameter"
	tooltip?: string
}

export interface DiagnosticAnswer {
	start: Position
	end: Position
	severity: DiagnosticSeverity
	message: string
	/** Something unused, which the editor fades. */
	unused: boolean
	/** A deprecation, which the editor strikes through. */
	deprecated: boolean
}

export interface CheckAnswer {
	/** The project root the check ran for. */
	root: string
	/** The diagnostics of each file the check reported on. */
	byFile: Map<string, DiagnosticAnswer[]>
}

export interface FunctionItem {
	name: string
	kind: "function" | "method"
	detail: string
	file: string
	/** The whole declaration, and the name in it. */
	range: { start: Position; end: Position }
	selection: { start: Position; end: Position }
	/** The file the hierarchy was opened from: a function declared outside the
	 * project (vlib) has its callers searched in that file's project. */
	origin: string
}

export interface CallAnswer {
	item: FunctionItem
	/** Where the calls are: in the caller (incoming) or in the item (outgoing). */
	ranges: { start: Position; end: Position }[]
}

/** A compiler question in context: where it runs and how its paths map back. */
interface Asked {
	view: OverlayView
	target: CheckTarget
	root: string
	/** The real path of the document asked about. */
	file: string
}

/** What the compiler said about one identifier, in the batch cache. */
interface Known {
	markdown?: string
	definition?: Loc
}

/** At most this many candidate positions are verified for one reference search. */
const maxCandidates = 5000

/** `-line-info` values stay well under Windows' 32 767-character command line. */
export const maxSpecLength = 20_000

/** How many identifiers a background batch asks about (two questions each). */
const prefetchWords = 150

const lspCompletionKinds: Record<number, CompletionKind> = {
	2: "method",
	3: "function",
	4: "function",
	5: "field",
	6: "variable",
	7: "struct",
	8: "interface",
	9: "module",
	10: "field",
	13: "enum",
	14: "keyword",
	20: "enumMember",
	21: "constant",
	22: "struct",
	25: "type",
}

export class VEngine {
	readonly overlay: CompilerOverlay
	private readonly runner: CompilerRunner
	/** Hover and definition answers of one version of a document, asked for a
	 * whole stretch of it in one compiler run. */
	private readonly known = new Map<string, { version: number; answers: Map<string, Known> }>()
	private readonly inlayCache = new Map<string, { version: number; hints: InlayHintAnswer[] }>()
	private readonly diskSymbols = new Map<string, { mtimeMs: number; symbols: VSymbol[] }>()
	private readonly textSymbols = new Map<string, { text: string; symbols: VSymbol[] }>()
	private modulesCache: { executable: string; modules: string[] } | undefined
	private prefetching: { controller: AbortController; done: Promise<void> } | undefined

	constructor(
		private readonly host: EngineHost,
		options: { overlayBase?: string; onBusy?: (running: number) => void } = {},
	) {
		CompilerOverlay.pruneStale()
		this.overlay = new CompilerOverlay(options.overlayBase)
		this.runner = new CompilerRunner((message) => host.log(message), options.onBusy)
	}

	dispose(): void {
		try {
			this.overlay.dispose()
		} catch (error) {
			this.host.log(`Could not remove the compiler mirror: ${String(error)}`)
		}
	}

	/** How many compilers the engine has started, for tests and diagnostics. */
	get compilerRuns(): number {
		return this.runner.started
	}

	/** Drop every cached answer: the program changed somewhere. */
	forgetAnswers(): void {
		this.stopPrefetch()
		this.known.clear()
		this.inlayCache.clear()
	}

	/** Resolves once the background batch of hover and definition answers (if
	 * one is running) has finished or been stopped. */
	prefetched(): Promise<void> {
		return this.prefetching?.done ?? Promise.resolve()
	}

	private stopPrefetch(): void {
		this.prefetching?.controller.abort()
		this.prefetching = undefined
	}

	/** Drop what is known about the modules (the compiler changed). */
	forgetModules(): void {
		this.modulesCache = undefined
	}

	/** Forget a document that was closed. */
	forget(file: string): void {
		const key = keyOf(file)
		this.known.delete(key)
		this.inlayCache.delete(key)
		this.textSymbols.delete(key)
	}

	// ---- plumbing -----------------------------------------------------------

	private run(
		args: string[],
		asked: Asked,
		lane: Lane,
		signal?: AbortSignal,
		background = false,
	): Promise<RunResult> {
		// A question from the editor never waits behind a background batch.
		if (lane === "query" && !background) this.stopPrefetch()
		return this.runner.run(
			this.host.vExecutable(asked.file),
			args,
			asked.target.cwd,
			lane,
			signal,
		)
	}

	/** Where to ask about a file, with the buffers in place. */
	private ask(file: string, text: string): Asked {
		const dir = path.dirname(file)
		const root = projectRoot(dir)
		const siblings: SiblingFile[] = []
		let names: string[] = []
		try {
			names = fs.readdirSync(dir).filter((name) => name.endsWith(".v"))
		} catch {
			// An unsaved file in a directory that is gone: checked alone.
		}
		for (const name of names) {
			const sibling = path.join(dir, name)
			const source = samePath(sibling, file) ? text : (this.host.textOf(sibling) ?? "")
			siblings.push({ name, declaresMain: declaresMain(source), module: moduleName(source) })
		}
		const choice = chooseCheckTarget(path.basename(file), moduleName(text), siblings)
		const buffers = new Map(this.host.buffers())
		buffers.set(path.resolve(file), text)
		const view = this.overlay.view(root, dir, buffers)
		return {
			view,
			root,
			file,
			target: {
				cwd: view.cwd,
				target: choice.scope === "file" ? path.basename(file) : ".",
				shared: choice.shared,
			},
		}
	}

	/** Write an unsaved, never-saved buffer to a scratch file of its own, so the
	 * compiler can read it. Returns the path to use as the document's file. */
	scratchFile(name: string, text: string): string {
		const scratch = path.join(this.overlay.base, "untitled")
		fs.mkdirSync(scratch, { recursive: true })
		const file = path.join(scratch, `${name.replace(/[^\w-]/g, "_") || "untitled"}.v`)
		fs.writeFileSync(file, text)
		return file
	}

	private async query(
		doc: Doc,
		questions: (asked: Asked) => LineInfoQuestion[],
		signal?: AbortSignal,
		background = false,
	): Promise<{ asked: Asked; stdout: string; count: number } | undefined> {
		const asked = this.ask(doc.file, doc.text)
		const list = questions(asked)
		const result = await this.run(
			lineInfoArgs(asked.target, list, this.host.flags(doc.file)),
			asked,
			"query",
			signal,
			background,
		)
		if (signal?.aborted) return undefined
		return { asked, stdout: result.stdout, count: list.length }
	}

	private question(
		doc: Doc,
		position: Position,
		method: LineInfoQuestion["method"],
		asked: Asked,
	): LineInfoQuestion {
		return {
			method,
			path: asked.view.toCompiler(asked.file),
			line: position.line + 1,
			byteColumn: utf16ToByteColumn(lineOf(doc.text, position.line), position.character),
		}
	}

	/** A compiler location as a location in the real project. */
	private toLoc(
		view: OverlayView,
		answer: CompilerLocation,
		lines?: Map<string, string[]>,
	): Loc | undefined {
		const file = view.toReal(answer.path)
		let all = lines?.get(file)
		if (!all) {
			const text = this.host.textOf(file)
			if (text === undefined) return undefined
			all = text.split(/\r?\n/)
			lines?.set(file, all)
		}
		const line = Math.max(0, answer.line - 1)
		return { file, line, character: byteToUtf16Column(all[line] ?? "", answer.byteColumn) }
	}

	// ---- hover and definition, asked in batches ------------------------------

	/** What the compiler says about the identifier at `position`.
	 *
	 * The identifier itself is asked at once (one compiler run, ~0.3 s). Then,
	 * in the background, hover and definition are asked for the identifiers
	 * around it in one more run, so the next hover or go-to-definition nearby,
	 * in the same version of the document, needs no process. Each question in a
	 * run costs some milliseconds (measured: 600 questions take ~5 s on
	 * `vlib/os/os.v`), which is why the batch is not what the editor waits for,
	 * and why any editor question stops it. */
	private async knownAt(
		doc: Doc,
		position: Position,
		signal?: AbortSignal,
	): Promise<{ known: Known; start: number; end: number } | undefined> {
		const word = wordAt(lineOf(doc.text, position.line), position.character)
		if (!word) return undefined
		const id = `${position.line}:${word.start}`
		const cached = this.knownOf(doc)
		const hit = cached?.get(id)
		if (hit) return { known: hit, start: word.start, end: word.end }

		const found = await this.askAbout(doc, [{ line: position.line, start: word.start }], signal)
		if (!found) return undefined
		this.startPrefetch(doc, position.line)
		return { known: found.get(id) ?? {}, start: word.start, end: word.end }
	}

	/** The answers known for this version of a document. */
	private knownOf(doc: Doc): Map<string, Known> | undefined {
		const cached = this.known.get(keyOf(doc.file))
		return doc.version !== undefined && cached?.version === doc.version
			? cached.answers
			: undefined
	}

	/** Ask hover and definition of each identifier, in one run, and remember
	 * the answers for this version of the document. */
	private async askAbout(
		doc: Doc,
		words: readonly { line: number; start: number }[],
		signal?: AbortSignal,
		background = false,
	): Promise<Map<string, Known> | undefined> {
		const answer = await this.query(
			doc,
			(asked) => {
				const where = asked.view.toCompiler(asked.file)
				const questions: LineInfoQuestion[] = []
				let length = 0
				for (const entry of words) {
					const cost = 2 * (where.length + 16)
					if (length + cost > maxSpecLength) break
					length += cost
					const byteColumn = utf16ToByteColumn(lineOf(doc.text, entry.line), entry.start)
					for (const method of ["hover", "definition"] as const) {
						questions.push({ method, path: where, line: entry.line + 1, byteColumn })
					}
				}
				return questions
			},
			signal,
			background,
		)
		if (!answer) return undefined
		const answers = parseAnswers(answer.stdout, answer.count)
		const lines = new Map<string, string[]>()
		const found = new Map<string, Known>()
		for (let index = 0; index * 2 < answer.count; index++) {
			const entry = words[index] as { line: number; start: number }
			const markdown = parseHover(answers.get(index * 2) ?? "")
			const located = parseLocation(answers.get(index * 2 + 1) ?? "")
			const definition = located ? this.toLoc(answer.asked.view, located, lines) : undefined
			found.set(`${entry.line}:${entry.start}`, { markdown, definition })
		}
		if (doc.version !== undefined) {
			const key = keyOf(doc.file)
			const cached = this.known.get(key)
			const same = cached?.version === doc.version ? cached.answers : new Map<string, Known>()
			for (const [where, known] of found) same.set(where, known)
			this.known.set(key, { version: doc.version, answers: same })
		}
		return found
	}

	/** Ask, in the background, about the identifiers around `line` that are not
	 * known yet. Stopped by any question from the editor. */
	private startPrefetch(doc: Doc, line: number): void {
		if (doc.version === undefined) return
		this.stopPrefetch()
		const known = this.knownOf(doc)
		const words = identifiersAround(doc.text, line)
			.filter((word) => !known?.has(`${word.line}:${word.start}`))
			.slice(0, prefetchWords)
		if (words.length === 0) return
		const controller = new AbortController()
		const done = this.askAbout(doc, words, controller.signal, true).then(
			() => undefined,
			() => undefined,
		)
		const current = { controller, done }
		this.prefetching = current
		void done.then(() => {
			if (this.prefetching === current) this.prefetching = undefined
		})
	}

	async hover(
		doc: Doc,
		position: Position,
		signal?: AbortSignal,
	): Promise<HoverAnswer | undefined> {
		const found = await this.knownAt(doc, position, signal)
		if (!found?.known.markdown) return undefined
		let markdown = found.known.markdown
		// The compiler's hover has no doc comment: it lives above the definition.
		const definition = found.known.definition
		if (definition) {
			const text = this.host.textOf(definition.file)
			const comment = text ? docCommentAbove(text.split(/\r?\n/), definition.line) : ""
			if (comment) markdown += `\n\n---\n\n${comment}`
		}
		return { markdown, start: found.start, end: found.end }
	}

	async definition(doc: Doc, position: Position, signal?: AbortSignal): Promise<Loc | undefined> {
		return (await this.knownAt(doc, position, signal))?.known.definition
	}

	// ---- other typed questions ------------------------------------------------

	async signatureHelp(
		doc: Doc,
		offset: number,
		signal?: AbortSignal,
	): Promise<SignatureAnswer | undefined> {
		const call = openCall(doc.text, offset)
		if (!call) return undefined
		const open = positionAt(doc.text, call.openOffset + 1)
		const answer = await this.query(
			doc,
			(asked) => [this.question(doc, open, "signature", asked)],
			signal,
		)
		const parsed = answer && parseSignatureHelp(answer.stdout)
		if (!parsed) return undefined
		return {
			signatures: parsed.signatures.map((signature) => ({
				label: signature.label,
				documentation: signature.documentation,
				parameters: signature.parameters.map((parameter) => parameter.label),
			})),
			activeSignature: parsed.activeSignature,
			activeParameter: call.argument,
		}
	}

	/** Completions at a position: modules after `import`, the compiler's members
	 * after a dot, else the names in scope from the text. Nothing in a string. */
	async completion(
		doc: Doc,
		position: Position,
		signal?: AbortSignal,
	): Promise<CompletionAnswer[] | undefined> {
		const line = lineOf(doc.text, position.line)
		const before = line.slice(0, position.character)
		if (stringOpenedBefore(line, position.character) !== undefined) return undefined
		if (/^\s*import\s+[\w.]*$/.test(before)) {
			return this.knownModules(doc.file).map((module) => ({ label: module, kind: "module" }))
		}
		if (/([A-Za-z_]\w*|\)|\])\s*\.\s*([A-Za-z_]\w*)?$/.test(before)) {
			const answer = await this.query(
				doc,
				(asked) => [this.question(doc, position, "completion", asked)],
				signal,
			)
			if (!answer) return undefined
			return parseCompletions(answer.stdout).map((item) => ({
				label: item.label,
				kind: lspCompletionKinds[item.kind] ?? "variable",
				detail: item.detail || undefined,
				documentation: item.documentation || undefined,
			}))
		}
		return this.localCompletions(doc, position)
	}

	async inlayHints(doc: Doc, signal?: AbortSignal): Promise<InlayHintAnswer[]> {
		const key = keyOf(doc.file)
		const cached = this.inlayCache.get(key)
		if (doc.version !== undefined && cached?.version === doc.version) return cached.hints
		const answer = await this.query(
			doc,
			(asked) => [
				{
					method: "inlayHints",
					path: asked.view.toCompiler(asked.file),
					line: 1,
					byteColumn: 0,
				},
			],
			signal,
		)
		if (!answer) return []
		const lines = doc.text.split(/\r?\n/)
		const hints: InlayHintAnswer[] = parseInlayHints(answer.stdout)
			.filter((hint) => hint.line < lines.length)
			.map((hint) => ({
				line: hint.line,
				character: byteToUtf16Column(lines[hint.line] ?? "", hint.byteColumn),
				label: hint.label,
				kind: hint.kind === 2 ? "parameter" : "type",
				tooltip: hint.tooltip || undefined,
			}))
		if (doc.version !== undefined) this.inlayCache.set(key, { version: doc.version, hints })
		return hints
	}

	// ---- diagnostics ----------------------------------------------------------

	/** Which check a file belongs to: one per directory (V compiles a directory
	 * as one module), and one per test file. */
	checkKey(file: string): string {
		const dir = path.dirname(path.resolve(file))
		return `${projectRoot(dir)}|${dir}|${file.endsWith("_test.v") ? file : ""}`
	}

	/** Check the program `file` belongs to. Undefined when the compiler did not
	 * run (missing, stopped, cancelled). */
	async check(
		file: string,
		text: string,
		signal?: AbortSignal,
	): Promise<CheckAnswer | undefined> {
		const asked = this.ask(file, text)
		const result = await this.run(
			checkArgs(asked.target, this.host.flags(file)),
			asked,
			"check",
			signal,
		)
		if (signal?.aborted || result.code === -1) return undefined
		const byFile = new Map<string, DiagnosticAnswer[]>()
		const lineCache = new Map<string, string[]>()
		const linesOf = (real: string) => {
			let lines = lineCache.get(real)
			if (!lines) {
				lines = (samePath(real, file) ? text : (this.host.textOf(real) ?? "")).split(
					/\r?\n/,
				)
				lineCache.set(real, lines)
			}
			return lines
		}
		for (const record of parseDiagnostics(`${result.stderr}\n${result.stdout}`)) {
			const real = asked.view.toReal(record.path)
			if (!isInside(real, asked.root) && !samePath(real, file)) continue
			const lines = linesOf(real)
			const startLine = Math.max(0, record.line - 1)
			const endLine = Math.max(startLine, record.endLine - 1)
			const start = {
				line: startLine,
				character: byteToUtf16Column(lines[startLine] ?? "", record.column - 1),
			}
			let end = {
				line: endLine,
				character: byteToUtf16Column(lines[endLine] ?? "", record.endColumn - 1),
			}
			if (end.line === start.line && end.character <= start.character) {
				end = { line: start.line, character: start.character + 1 }
			}
			const list = byFile.get(real) ?? []
			list.push({
				start,
				end,
				severity: record.severity,
				message: record.message,
				unused: reportsUnused(record.message),
				deprecated: reportsDeprecation(record.message),
			})
			byFile.set(real, list)
		}
		return { root: asked.root, byFile }
	}

	// ---- modules --------------------------------------------------------------

	/** Modules a file can import: vlib, the VPM folder and the project's own. */
	knownModules(file: string): string[] {
		const executable = this.host.vExecutable(file)
		if (executable && this.modulesCache?.executable !== executable) {
			this.modulesCache = { executable, modules: compilerModules(executable) }
		}
		const project = new Set<string>()
		collectModules(projectRoot(path.dirname(file)), "", project, 2)
		return [...new Set([...(this.modulesCache?.modules ?? []), ...project])]
	}

	/** Modules named `name` (or `x.name`) that a document does not import yet. */
	modulesNamed(name: string, doc: Doc): string[] {
		const imported = new Set(importedModules(doc.text).map((entry) => entry.alias))
		if (imported.has(name)) return []
		return this.knownModules(doc.file)
			.filter((module) => module === name || module.endsWith(`.${name}`))
			.slice(0, 5)
	}

	// ---- text-only questions --------------------------------------------------

	/** The declarations of a text, remembered while the text stays the same. */
	symbolsOfText(file: string, text: string): VSymbol[] {
		const key = keyOf(file)
		const cached = this.textSymbols.get(key)
		if (cached?.text === text) return cached.symbols
		const symbols = documentSymbols(text)
		this.textSymbols.set(key, { text, symbols })
		return symbols
	}

	/** The declarations of a file on disk, cached by modification time. */
	private symbolsOnDisk(file: string): VSymbol[] {
		// One handle for the time and the text, so the cache never pairs the
		// time of one version with the text of another.
		let handle: number
		try {
			handle = fs.openSync(file, "r")
		} catch {
			return []
		}
		const key = keyOf(file)
		let mtimeMs: number
		let symbols: VSymbol[] = []
		try {
			mtimeMs = fs.fstatSync(handle).mtimeMs
			const cached = this.diskSymbols.get(key)
			if (cached?.mtimeMs === mtimeMs) return cached.symbols
			try {
				symbols = documentSymbols(fs.readFileSync(handle, "utf8"))
			} catch {
				// Unreadable: no declarations.
			}
		} catch {
			return []
		} finally {
			fs.closeSync(handle)
		}
		this.diskSymbols.set(key, { mtimeMs, symbols })
		return symbols
	}

	/** The declarations of a file: its unsaved buffer's, else what is on disk. */
	private symbolsFor(file: string): VSymbol[] {
		const buffer = findBuffer(this.host.buffers(), file)
		return buffer !== undefined ? this.symbolsOfText(file, buffer) : this.symbolsOnDisk(file)
	}

	/** Declarations matching `query` (characters in order, any case) in `files`. */
	workspaceSymbols(
		files: readonly string[],
		query: string,
		signal?: AbortSignal,
		limit = 2000,
	): { symbol: VSymbol; file: string }[] {
		const results: { symbol: VSymbol; file: string }[] = []
		for (const file of files) {
			if (signal?.aborted) break
			for (const symbol of flattenSymbols(this.symbolsFor(file))) {
				if (symbol.kind === "module" || !fuzzyMatch(query, symbol.name)) continue
				results.push({ symbol, file })
				if (results.length >= limit) return results
			}
		}
		return results
	}

	private localCompletions(doc: Doc, position: Position): CompletionAnswer[] {
		const items = new Map<string, CompletionAnswer>()
		const add = (label: string, kind: CompletionKind, detail?: string) => {
			if (!items.has(label)) items.set(label, { label, kind, detail: detail || undefined })
		}
		const addDeclarations = (symbols: readonly VSymbol[]) => {
			for (const symbol of symbols) {
				if (symbol.kind === "module" || symbol.kind === "method") continue
				if (symbol.name === "const" || symbol.name === "__global") {
					for (const child of symbol.children) add(child.name, child.kind, child.detail)
				} else {
					add(symbol.name, symbol.kind, symbol.detail)
				}
			}
		}
		const symbols = this.symbolsOfText(doc.file, doc.text)
		// Locals and parameters of the function the cursor is in.
		const fn = enclosingFunction(symbols, position.line)
		if (fn) {
			const body = sanitize(doc.text)
				.split(/\r?\n/)
				.slice(fn.line, position.line + 1)
				.join("\n")
			for (const name of localNames(body)) add(name, "variable")
		}
		// Module-level declarations of this file and its siblings.
		addDeclarations(symbols)
		const dir = path.dirname(doc.file)
		let names: string[] = []
		try {
			names = fs.readdirSync(dir).filter((name) => name.endsWith(".v"))
		} catch {
			// No directory to read: this file's own declarations only.
		}
		for (const name of names) {
			const sibling = path.join(dir, name)
			if (!samePath(sibling, doc.file)) addDeclarations(this.symbolsFor(sibling))
		}
		for (const entry of importedModules(doc.text)) add(entry.alias, "module", entry.module)
		for (const builtin of vBuiltins) add(builtin, "builtin", "builtin")
		for (const keyword of vKeywords) add(keyword, "keyword")
		return [...items.values()]
	}

	/** The fields of the struct named at `position` (a struct literal's type),
	 * with their types, in declaration order. Embedded structs are left out. */
	async structFields(
		doc: Doc,
		position: Position,
		signal?: AbortSignal,
	): Promise<{ name: string; type: string }[] | undefined> {
		const declaration = await this.definition(doc, position, signal)
		if (!declaration) return undefined
		const struct = this.symbolsFor(declaration.file).find(
			(symbol) => symbol.kind === "struct" && symbol.line === declaration.line,
		)
		return struct?.children
			.filter((child) => child.kind === "field" && child.detail)
			.map((child) => ({ name: child.name, type: child.detail }))
	}

	// ---- go to type definition ------------------------------------------------

	/** The declaration of the type of what is under the cursor: the struct of a
	 * variable, the element type of an array, the return type of a function.
	 *
	 * The compiler's hover gives the type's name; the compiler's definition
	 * query then finds it from a probe declaration that names the type, added
	 * to the end of the buffer in the temporary mirror only. A type the file
	 * cannot name (its module is not imported here) is looked up by name among
	 * the project's declarations instead. */
	async typeDefinition(doc: Doc, position: Position, signal?: AbortSignal): Promise<Loc[]> {
		const found = await this.knownAt(doc, position, signal)
		const markdown = found?.known.markdown
		if (!markdown || signal?.aborted) return []
		const types = hoverTypeNames(markdown)
		if (types.length === 0) {
			// On a type's own declaration or name, its type is itself.
			const isType = /```v\r?\n\s*(?:pub\s+)?(?:struct|union|interface|enum|type)\b/.test(
				markdown,
			)
			return isType && found.known.definition ? [found.known.definition] : []
		}
		const locations = new Map<string, Loc>()
		const probe = typeProbe(types, moduleName(doc.text), importedModules(doc.text))
		if (probe) {
			const base = doc.text.replace(/\s*$/, "")
			const probeLine = base.split(/\r?\n/).length + 1
			const asked = this.ask(doc.file, `${base}\n\n${probe.text}\n`)
			const targets = await this.askDefinitions(
				asked,
				probe.refs.map((ref) => ({
					file: doc.file,
					line: probeLine,
					byteColumn: ref.character,
				})),
				signal,
			)
			if (signal?.aborted) return []
			probe.refs.forEach((ref, index) => {
				const target = targets[index]
				// An answer on the probe line itself is no declaration.
				const onProbe =
					target && samePath(target.file, doc.file) && target.line >= probeLine
				if (target && !onProbe) locations.set(ref.type, target)
			})
		}
		const result = [...locations.values()]
		const missing = types.filter((type) => !locations.has(type))
		if (missing.length > 0) result.push(...this.typesByName(missing, doc.file))
		return result
	}

	/** Declarations of types named like `types` (by their unqualified name) in
	 * the project a file belongs to. */
	private typesByName(types: readonly string[], file: string): Loc[] {
		const wanted = new Set(types.map((type) => type.split(".").pop() ?? type))
		const typeKinds = new Set<VSymbolKind>(["struct", "enum", "interface", "type"])
		const locations: Loc[] = []
		for (const candidate of listVFiles(projectRoot(path.dirname(file)))) {
			for (const symbol of this.symbolsFor(candidate)) {
				if (!typeKinds.has(symbol.kind) || !wanted.has(symbol.name)) continue
				locations.push({ file: candidate, line: symbol.line, character: symbol.character })
				if (locations.length >= 50) return locations
			}
		}
		return locations
	}

	// ---- call hierarchy -------------------------------------------------------

	/** The function or method declared at a location. */
	functionAt(location: Loc, origin: string): FunctionItem | undefined {
		const symbol = this.symbolsFor(location.file).find(
			(candidate) =>
				(candidate.kind === "function" || candidate.kind === "method") &&
				candidate.line === location.line,
		)
		if (!symbol || (symbol.kind !== "function" && symbol.kind !== "method")) return undefined
		const lines = (this.host.textOf(location.file) ?? "").split(/\r?\n/)
		const endLine = Math.max(symbol.line, Math.min(symbol.endLine, lines.length - 1))
		return {
			name: symbol.name,
			kind: symbol.kind,
			detail: symbol.detail,
			file: location.file,
			range: {
				start: { line: symbol.line, character: 0 },
				end: { line: endLine, character: (lines[endLine] ?? "").length },
			},
			selection: {
				start: { line: symbol.line, character: symbol.character },
				end: { line: symbol.line, character: symbol.character + symbol.name.length },
			},
			origin,
		}
	}

	async prepareCallHierarchy(
		doc: Doc,
		position: Position,
		signal?: AbortSignal,
	): Promise<FunctionItem | undefined> {
		const declaration = await this.definition(doc, position, signal)
		if (!declaration || signal?.aborted) return undefined
		return this.functionAt(declaration, doc.file)
	}

	/** The functions that call an item's function, each with its call sites. */
	async incomingCalls(item: FunctionItem, signal?: AbortSignal): Promise<CallAnswer[]> {
		const name = item.name.split(".").pop() ?? item.name
		const declaration: Loc = { file: item.file, ...item.selection.start }
		const mentions = await this.mentionsOf(declaration, name, item.origin, signal)
		if (signal?.aborted) return []
		const sanitized = new Map<string, string[]>()
		const callers = new Map<string, CallAnswer>()
		for (const mention of mentions) {
			if (samePath(mention.file, item.file) && samePosition(mention, item.selection.start)) {
				continue
			}
			let lines = sanitized.get(mention.file)
			if (!lines) {
				lines = sanitize(this.host.textOf(mention.file) ?? "").split(/\r?\n/)
				sanitized.set(mention.file, lines)
			}
			if (!isCallAt(lines[mention.line] ?? "", mention.character, name)) continue
			const fn = enclosingFunction(this.symbolsFor(mention.file), mention.line)
			if (!fn) continue
			const key = `${keyOf(mention.file)}:${fn.line}`
			let entry = callers.get(key)
			if (!entry) {
				const caller = this.functionAt(
					{ file: mention.file, line: fn.line, character: fn.character },
					item.origin,
				)
				if (!caller) continue
				entry = { item: caller, ranges: [] }
				callers.set(key, entry)
			}
			entry.ranges.push(spanOf(mention, name.length))
		}
		return [...callers.values()]
	}

	/** The functions an item's function calls, each with its call sites. */
	async outgoingCalls(item: FunctionItem, signal?: AbortSignal): Promise<CallAnswer[]> {
		const text = this.host.textOf(item.file)
		if (text === undefined) return []
		const lines = text.split(/\r?\n/)
		const own = item.selection.start
		const sites = callSites(text, item.range.start.line, item.range.end.line).filter(
			(site) => !samePosition(site, own),
		)
		if (sites.length === 0) return []
		const targets = await this.askDefinitions(
			this.ask(item.file, text),
			sites.map((site) => ({
				file: item.file,
				line: site.line,
				byteColumn: utf16ToByteColumn(lines[site.line] ?? "", site.character),
			})),
			signal,
		)
		if (signal?.aborted) return []
		const callees = new Map<string, CallAnswer>()
		sites.forEach((site, index) => {
			const target = targets[index]
			if (!target) return
			const key = `${keyOf(target.file)}:${target.line}`
			let entry = callees.get(key)
			if (!entry) {
				// Casts, variables and struct names resolve too, but are no function.
				const callee = this.functionAt(target, item.origin)
				if (!callee) return
				entry = { item: callee, ranges: [] }
				callees.set(key, entry)
			}
			entry.ranges.push(spanOf(site, site.name.length))
		})
		return [...callees.values()]
	}

	// ---- references and rename ------------------------------------------------

	/** The declaration a position refers to, and every verified mention of it. */
	async references(
		doc: Doc,
		position: Position,
		signal?: AbortSignal,
	): Promise<{ name: string; declaration: Loc; mentions: Loc[] } | undefined> {
		const word = wordAt(lineOf(doc.text, position.line), position.character)
		if (!word || !isIdentifier(word.word)) return undefined
		const declaration = await this.definition(doc, position, signal)
		if (!declaration || signal?.aborted) return undefined
		const mentions = await this.mentionsOf(declaration, word.word, doc.file, signal)
		return { name: word.word, declaration, mentions }
	}

	/** The edits that rename what `position` refers to. Throws, with a message
	 * for the user, when it cannot be renamed. */
	async rename(
		doc: Doc,
		position: Position,
		newName: string,
		signal?: AbortSignal,
	): Promise<Span[]> {
		if (!isIdentifier(newName)) throw new Error(`\`${newName}\` is not a valid V identifier.`)
		const resolved = await this.references(doc, position, signal)
		if (!resolved) throw new Error("The V compiler could not resolve this symbol.")
		const root = projectRoot(path.dirname(doc.file))
		if (!isInside(resolved.declaration.file, root)) {
			throw new Error(
				`\`${resolved.name}\` is declared outside this project (${resolved.declaration.file}); it cannot be renamed here.`,
			)
		}
		const seen = new Set<string>()
		const spans: Span[] = []
		for (const location of [resolved.declaration, ...resolved.mentions]) {
			const id = `${keyOf(location.file)}:${location.line}:${location.character}`
			if (seen.has(id)) continue
			seen.add(id)
			spans.push({ file: location.file, ...spanOf(location, resolved.name.length) })
		}
		return spans
	}

	/** Every mention of `name` that the compiler confirms refers to
	 * `declaration`, searched in the project of `askedFile` (the file the
	 * question came from) or of the declaration itself. */
	private async mentionsOf(
		declaration: Loc,
		name: string,
		askedFile: string,
		signal?: AbortSignal,
	): Promise<Loc[]> {
		const declarationText = this.host.textOf(declaration.file) ?? ""
		// A declaration inside a function body is local: only that body can
		// mention it. Anything else may be mentioned anywhere in the project.
		const fn = enclosingFunction(documentSymbols(declarationText), declaration.line)
		const declaresFunction = fn !== undefined && samePosition(fn, declaration)
		const local = fn !== undefined && !declaresFunction

		const candidates: Loc[] = []
		const addCandidates = (
			file: string,
			text: string,
			from = 0,
			to = Number.MAX_SAFE_INTEGER,
		) => {
			for (const hit of codeOccurrences(text, name)) {
				if (hit.line >= from && hit.line <= to) candidates.push({ file, ...hit })
			}
		}
		const addProject = (root: string) => {
			for (const file of listVFiles(root)) {
				const text = this.host.textOf(file)
				if (text !== undefined) addCandidates(file, text)
				if (candidates.length > maxCandidates) break
			}
		}
		const root = projectRoot(path.dirname(declaration.file))
		if (local && fn) addCandidates(declaration.file, declarationText, fn.line, fn.endLine)
		else if (isInside(declaration.file, root) && isInside(askedFile, root)) addProject(root)
		// Declared outside the project (vlib, a VPM module): mentions are
		// searched in the project the question was asked from.
		else addProject(projectRoot(path.dirname(askedFile)))
		return this.verify(candidates, declaration, signal)
	}

	/** Keep the candidates whose definition is `declaration`, asking the
	 * compiler about each group of files in the check that owns them. */
	private async verify(
		candidates: readonly Loc[],
		declaration: Loc,
		signal?: AbortSignal,
	): Promise<Loc[]> {
		const groups = new Map<string, Loc[]>()
		for (const candidate of candidates.slice(0, maxCandidates)) {
			const group = candidate.file.endsWith("_test.v")
				? candidate.file
				: path.dirname(candidate.file)
			const list = groups.get(group) ?? []
			list.push(candidate)
			groups.set(group, list)
		}
		const confirmed: Loc[] = []
		for (const list of groups.values()) {
			if (signal?.aborted) break
			const first = list[0]
			if (!first) continue
			const asked = this.ask(first.file, this.host.textOf(first.file) ?? "")
			const lines = new Map<string, string[]>()
			const lineText = (file: string, line: number) => {
				let all = lines.get(file)
				if (!all) {
					all = (this.host.textOf(file) ?? "").split(/\r?\n/)
					lines.set(file, all)
				}
				return all[line] ?? ""
			}
			const targets = await this.askDefinitions(
				asked,
				list.map((candidate) => ({
					file: candidate.file,
					line: candidate.line,
					byteColumn: utf16ToByteColumn(
						lineText(candidate.file, candidate.line),
						candidate.character,
					),
				})),
				signal,
			)
			list.forEach((candidate, index) => {
				const target = targets[index]
				if (
					target &&
					samePath(target.file, declaration.file) &&
					samePosition(target, declaration)
				) {
					confirmed.push(candidate)
				}
			})
		}
		return confirmed
	}

	/** The definition of each position, in as few compiler runs as the command
	 * line allows (one check answers many questions); `undefined` where the
	 * compiler has none. Positions are real paths, zero-based lines and byte
	 * columns. */
	private async askDefinitions(
		asked: Asked,
		positions: readonly { file: string; line: number; byteColumn: number }[],
		signal?: AbortSignal,
	): Promise<(Loc | undefined)[]> {
		const results: (Loc | undefined)[] = []
		const lines = new Map<string, string[]>()
		let batch: LineInfoQuestion[] = []
		let length = 0
		const flush = async () => {
			if (batch.length === 0) return
			const questions = batch
			batch = []
			length = 0
			const result = await this.run(
				lineInfoArgs(asked.target, questions, this.host.flags(asked.file)),
				asked,
				"query",
				signal,
			)
			const answers = parseAnswers(result.stdout, questions.length)
			questions.forEach((_question, index) => {
				const located = parseLocation(answers.get(index) ?? "")
				results.push(located ? this.toLoc(asked.view, located, lines) : undefined)
			})
		}
		for (const position of positions) {
			if (signal?.aborted) break
			const compilerPath = asked.view.toCompiler(position.file)
			const entry = compilerPath.length + 16
			if (length + entry > maxSpecLength) await flush()
			batch.push({
				method: "definition",
				path: compilerPath,
				line: position.line + 1,
				byteColumn: position.byteColumn,
			})
			length += entry
		}
		await flush()
		while (results.length < positions.length) results.push(undefined)
		return results
	}
}

/** The identifiers of a text worth asking about, nearest to `line` first:
 * code only (no comments, no string text), no keywords. */
export function identifiersAround(text: string, line: number): { line: number; start: number }[] {
	const lines = sanitize(text).split(/\r?\n/)
	const order: number[] = []
	for (let distance = 0; distance < lines.length; distance++) {
		if (line - distance >= 0 && distance > 0) order.push(line - distance)
		if (line + distance < lines.length) order.push(line + distance)
		if (line - distance < 0 && line + distance >= lines.length) break
	}
	const found: { line: number; start: number }[] = []
	const pattern = /(?<![\w$@])[A-Za-z_]\w*/g
	for (const number of order) {
		const content = lines[number] ?? ""
		pattern.lastIndex = 0
		let match: RegExpExecArray | null
		while ((match = pattern.exec(content))) {
			if (vKeywords.includes(match[0]) || /^\d/.test(match[0])) continue
			found.push({ line: number, start: match.index })
		}
	}
	return found
}

function lineOf(text: string, line: number): string {
	let start = 0
	for (let index = 0; index < line; index++) {
		const next = text.indexOf("\n", start)
		if (next < 0) return ""
		start = next + 1
	}
	const end = text.indexOf("\n", start)
	return text.slice(start, end < 0 ? text.length : end).replace(/\r$/, "")
}

/** The zero-based line and UTF-16 character of an offset in a text. */
export function positionAt(text: string, offset: number): Position {
	const before = text.slice(0, offset)
	const line = before.split("\n").length - 1
	return { line, character: offset - (before.lastIndexOf("\n") + 1) }
}

function samePosition(a: Position, b: Position): boolean {
	return a.line === b.line && a.character === b.character
}

function spanOf(at: Position, length: number): { start: Position; end: Position } {
	return {
		start: { line: at.line, character: at.character },
		end: { line: at.line, character: at.character + length },
	}
}

function keyOf(file: string): string {
	const resolved = path.resolve(file)
	return process.platform === "win32" ? resolved.toLowerCase() : resolved
}

function findBuffer(buffers: ReadonlyMap<string, string>, file: string): string | undefined {
	const direct = buffers.get(path.resolve(file))
	if (direct !== undefined) return direct
	for (const [other, text] of buffers) if (samePath(other, file)) return text
	return undefined
}
