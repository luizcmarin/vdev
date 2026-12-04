/** The V compiler as a language server: arguments and answers.
 *
 * The V compiler answers the editor's questions itself. `v -check -vls-mode
 * -line-info <file>:<line>:<code><column>` type-checks the program and prints
 * the answer for one position (or several, separated by tabs): `hv^` hover,
 * `gd^` definition, `fn^` signature help, `ih^` the inlay hints of a file, and
 * a bare column completion. `v -check -json-errors` prints every diagnostic as
 * one JSON object per line. This is the protocol VLS itself speaks to the
 * compiler (`vlib/v/types/vls_query.v`), so an extension that speaks it
 * directly needs no server in between.
 *
 * Measured against V 0.5.2 (8ef6ef3): the answers go to stdout, the
 * diagnostics to stderr; a query line is 1-based and its column is the
 * 0-based byte column; a definition answers `path:line:column` with the same
 * convention; diagnostics carry 1-based lines and columns, the end exclusive;
 * inlay hints carry 0-based lines. A library module (no `module main`) only
 * checks with `-shared`. One query costs a process and about 0.3 s.
 *
 * Pure and vscode-free, so every shape here is tested as text.
 */

/** What a `-line-info` question asks. */
export type LineInfoMethod = "hover" | "definition" | "signature" | "completion" | "inlayHints"

const methodCode: Record<LineInfoMethod, string> = {
	hover: "hv^",
	definition: "gd^",
	signature: "fn^",
	inlayHints: "ih^",
	completion: "",
}

/** One position to ask about: a path as the compiler should read it, the
 * 1-based line and the 0-based byte column. */
export interface LineInfoQuestion {
	method: LineInfoMethod
	path: string
	line: number
	byteColumn: number
}

/** The `-line-info` value for one or several questions. */
export function lineInfoSpec(questions: readonly LineInfoQuestion[]): string {
	return questions
		.map(
			(q) => `${q.path.replace(/\\/g, "/")}:${q.line}:${methodCode[q.method]}${q.byteColumn}`,
		)
		.join("\t")
}

/** How a check is pointed at the program. */
export interface CheckTarget {
	/** The directory the compiler runs in. */
	cwd: string
	/** What it checks, relative to `cwd`: `.` or a single file name. */
	target: string
	/** A library module only checks as a shared library. */
	shared: boolean
}

/** Extra compiler flags from the settings: `-d` defines and free arguments. */
export interface CompilerFlags {
	defines?: readonly string[]
	extraArgs?: readonly string[]
}

function flagArgs(shared: boolean, flags: CompilerFlags): string[] {
	const args: string[] = []
	if (shared) args.push("-shared")
	for (const define of flags.defines ?? []) {
		if (define.trim()) args.push("-d", define.trim())
	}
	for (const arg of flags.extraArgs ?? []) {
		if (arg.trim()) args.push(arg)
	}
	return args
}

/** The argv of a `-line-info` query. `-w` keeps warnings out of the answer. */
export function lineInfoArgs(
	target: CheckTarget,
	questions: readonly LineInfoQuestion[],
	flags: CompilerFlags = {},
): string[] {
	return [
		"-w",
		"-check",
		"-nocolor",
		"-vls-mode",
		...flagArgs(target.shared, flags),
		"-line-info",
		lineInfoSpec(questions),
		target.target,
	]
}

/** The argv of a diagnostics check. Warnings and notices are kept. */
export function checkArgs(target: CheckTarget, flags: CompilerFlags = {}): string[] {
	return ["-check", "-nocolor", "-json-errors", ...flagArgs(target.shared, flags), target.target]
}

/** The first JSON object a compiler printed, or undefined.
 *
 * The answer is one line, but a compiler can print a notice before it; the
 * answer is the line that parses. */
function firstJson<T>(output: string): T | undefined {
	for (const line of output.split(/\r?\n/)) {
		const trimmed = line.trim()
		if (!trimmed.startsWith("{")) continue
		try {
			return JSON.parse(trimmed) as T
		} catch {
			continue
		}
	}
	return undefined
}

/** The markdown of a hover answer, or undefined when there is none. */
export function parseHover(output: string): string | undefined {
	const answer = firstJson<{ contents?: { value?: string } | string }>(output)
	const contents = answer?.contents
	const value = typeof contents === "string" ? contents : contents?.value
	return value && value.trim() ? value : undefined
}

/** Built-in types: they have no declaration in V source worth going to. */
const primitiveTypes = new Set([
	"bool",
	"string",
	"i8",
	"i16",
	"i32",
	"int",
	"i64",
	"u8",
	"byte",
	"u16",
	"u32",
	"u64",
	"usize",
	"isize",
	"f32",
	"f64",
	"rune",
	"char",
	"voidptr",
	"byteptr",
	"charptr",
	"any",
	"none",
	"void",
	"nil",
	"float_literal",
	"int_literal",
])

/** Words of a type expression that are not type names. */
const typeKeywords = new Set(["map", "chan", "fn", "mut", "shared", "atomic", "thread"])

/** The end of a balanced `(...)` group starting at `open`, past the `)`. */
function skipGroup(text: string, open: number): number {
	let depth = 0
	for (let index = open; index < text.length; index++) {
		const ch = text[index]
		if (ch === "(" || ch === "[") depth += 1
		else if (ch === ")" || ch === "]") {
			depth -= 1
			if (depth === 0) return index + 1
		}
	}
	return text.length
}

/** The type a hover's declaration line gives its subject: the type of a
 * variable or field (`p main.Point`), the return type of a function or method. */
function hoverType(line: string): string {
	const trimmed = line.trim()
	if (/^(?:pub\s+)?(?:struct|union|interface|enum|type|module|import)\b/.test(trimmed)) return ""
	if (/^(?:pub\s+)?fn\b/.test(trimmed)) {
		let rest = trimmed.replace(/^(?:pub\s+)?fn\s*/, "")
		if (rest.startsWith("(")) rest = rest.slice(skipGroup(rest, 0)).trimStart()
		const params = rest.indexOf("(")
		if (params < 0) return ""
		return rest.slice(skipGroup(rest, params)).trim()
	}
	const words = trimmed.replace(/^(?:const\s+|mut\s+)/, "")
	const space = words.search(/\s/)
	if (space < 0) return ""
	return words
		.slice(space)
		.replace(/^\s*=.*$/, "")
		.trim()
}

/** The declared types a hover answer names, most relevant first and module
 * qualified as the compiler prints them: `main.Point` for `p main.Point`, both
 * names of `map[main.Key]main.Value`, the return type of a function. Built-in
 * types are left out; an empty list when the hover is a type declaration. */
export function hoverTypeNames(markdown: string): string[] {
	const code = /```v\r?\n([^\n]*)/.exec(markdown)?.[1] ?? markdown.split(/\r?\n/)[0] ?? ""
	let type = hoverType(code)
	// The value type of a map is what one goes to first, then its key type.
	if (type.startsWith("map[")) {
		const keyEnd = skipGroup(type, 3)
		type = `${type.slice(keyEnd)} ${type.slice(4, keyEnd - 1)}`
	}
	const names: string[] = []
	for (const match of type.matchAll(/[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*/g)) {
		const name = match[0]
		if (typeKeywords.has(name) || primitiveTypes.has(name) || names.includes(name)) continue
		names.push(name)
	}
	return names
}

/** A source position the compiler answered: 1-based line, 0-based byte column. */
export interface CompilerLocation {
	path: string
	line: number
	byteColumn: number
}

/** A definition answer, `path:line:column`. A drive letter's colon is part of
 * the path, so the two numbers are read from the end. */
export function parseLocation(answer: string): CompilerLocation | undefined {
	const match = /^(.+):(\d+):(\d+)\s*$/.exec(answer.trim())
	if (!match) return undefined
	return {
		path: match[1] as string,
		line: Number(match[2]),
		byteColumn: Number(match[3]),
	}
}

/** The answers of a multi-question query, by question index.
 *
 * Several questions answer one per line as `index<TAB>answer`; a single
 * question answers bare, which is returned as index 0.
 */
export function parseAnswers(output: string, questionCount: number): Map<number, string> {
	const answers = new Map<number, string>()
	const lines = output.split(/\r?\n/)
	if (questionCount <= 1) {
		const text = lines.find((line) => line.trim()) ?? ""
		if (text.trim()) answers.set(0, text.trim())
		return answers
	}
	for (const line of lines) {
		const match = /^(\d+)\t(.*)$/.exec(line)
		if (match && (match[2] ?? "").trim())
			answers.set(Number(match[1]), (match[2] as string).trim())
	}
	return answers
}

/** A signature-help answer, in the LSP shape the compiler prints. */
export interface CompilerSignatureHelp {
	signatures: { label: string; documentation?: string; parameters: { label: string }[] }[]
	activeSignature: number
	activeParameter: number
}

export function parseSignatureHelp(output: string): CompilerSignatureHelp | undefined {
	const answer = firstJson<Partial<CompilerSignatureHelp>>(output)
	if (!answer?.signatures?.length) return undefined
	return {
		signatures: answer.signatures.map((signature) => ({
			label: signature.label,
			documentation: signature.documentation,
			parameters: signature.parameters ?? [],
		})),
		activeSignature: answer.activeSignature ?? 0,
		activeParameter: answer.activeParameter ?? 0,
	}
}

/** A completion the compiler offered. `kind` is an LSP CompletionItemKind. */
export interface CompilerCompletion {
	label: string
	kind: number
	detail: string
	documentation: string
}

export function parseCompletions(output: string): CompilerCompletion[] {
	const answer = firstJson<{ details?: Partial<CompilerCompletion>[] }>(output)
	return (answer?.details ?? [])
		.filter((item) => typeof item.label === "string" && item.label)
		.map((item) => ({
			label: item.label as string,
			kind: typeof item.kind === "number" ? item.kind : 6,
			detail: item.detail ?? "",
			documentation: item.documentation ?? "",
		}))
}

/** An inlay hint: 0-based line, 0-based byte column. `kind` 1 is a type, 2 a
 * parameter name, as LSP numbers them. */
export interface CompilerInlayHint {
	line: number
	byteColumn: number
	label: string
	kind: number
	tooltip: string
}

export function parseInlayHints(output: string): CompilerInlayHint[] {
	const answer = firstJson<{
		inlay_hints?: {
			line: number
			col: number
			label: string
			kind?: number
			tooltip?: string
		}[]
	}>(output)
	return (answer?.inlay_hints ?? [])
		.filter((hint) => typeof hint.line === "number" && typeof hint.label === "string")
		.map((hint) => ({
			line: hint.line,
			byteColumn: hint.col,
			label: hint.label,
			kind: hint.kind ?? 1,
			tooltip: hint.tooltip ?? "",
		}))
}

export type DiagnosticSeverity = "error" | "warning" | "notice"

/** One diagnostic: 1-based lines and byte columns, the end exclusive. */
export interface CompilerDiagnostic {
	path: string
	line: number
	column: number
	endLine: number
	endColumn: number
	severity: DiagnosticSeverity
	message: string
}

/** The diagnostics of a `-json-errors` check, one JSON object per line. Lines
 * that are not diagnostics (a C compiler note, a progress line) are skipped. */
export function parseDiagnostics(output: string): CompilerDiagnostic[] {
	const diagnostics: CompilerDiagnostic[] = []
	for (const line of output.split(/\r?\n/)) {
		const trimmed = line.trim()
		if (!trimmed.startsWith("{")) continue
		let record: Record<string, unknown>
		try {
			record = JSON.parse(trimmed) as Record<string, unknown>
		} catch {
			continue
		}
		if (typeof record.file !== "string" || typeof record.message !== "string") continue
		const lineNumber = Number(record.line) || 1
		const column = Number(record.col) || 1
		const severity = String(record.severity ?? "error")
		diagnostics.push({
			path: record.file,
			line: lineNumber,
			column,
			endLine: Number(record.end_line) || lineNumber,
			endColumn: Number(record.end_col) || column + 1,
			severity: severity === "warning" || severity === "notice" ? severity : "error",
			message: record.message,
		})
	}
	return diagnostics
}

/** Whether a diagnostic reports something unused, which the editor fades. */
export function reportsUnused(message: string): boolean {
	// The first form opens the message; the second comes after a module name.
	return (
		/^unused (?:variable|function|import|parameter|constant)\b/.test(message) ||
		message.includes("is imported but never used")
	)
}

/** Whether a diagnostic is a deprecation, which the editor strikes through. */
export function reportsDeprecation(message: string): boolean {
	return /\bdeprecated\b/i.test(message)
}

/** A file of the directory a document lives in, as the target choice reads it. */
export interface SiblingFile {
	name: string
	declaresMain: boolean
	module: string
}

/** What to check for a document: the file alone, or its whole directory.
 *
 * V compiles a directory as one module, so a file is normally checked with its
 * siblings: that is what makes a function declared next door resolve. Three
 * cases are checked alone: a `.vsh` script, a test file (V adds the module's
 * other files itself), and a directory of independent programs — more than one
 * file declaring `fn main`, as `examples/` folders are — where checking the
 * directory would only report the duplicate `main`.
 */
export function chooseCheckTarget(
	fileName: string,
	module: string,
	siblings: readonly SiblingFile[],
): { scope: "file" | "directory"; shared: boolean } {
	const shared = module !== "main"
	if (fileName.endsWith(".vsh") || fileName.endsWith("_test.v")) {
		return { scope: "file", shared: shared && !fileName.endsWith("_test.v") }
	}
	const programs = siblings.filter(
		(sibling) =>
			sibling.declaresMain && sibling.module === "main" && !sibling.name.endsWith("_test.v"),
	)
	if (module === "main" && programs.length > 1) return { scope: "file", shared: false }
	return { scope: "directory", shared }
}

/** A diagnostic message's possibly missing module name, for the "add import" fix.
 *
 * `os.getwd()` without `import os` reports `undefined variable: \`os\``
 * (measured, V 0.5.2); older checkers said `undefined ident`. Whether the name
 * really is a module is for the caller to decide, against the modules it knows.
 */
export function missingModule(message: string): string | undefined {
	const match =
		/^undefined (?:variable|ident): `([A-Za-z_]\w*)`/.exec(message) ??
		/unknown module `([A-Za-z_][\w.]*)`/.exec(message)
	return match?.[1]
}

/** The name an "unused variable" diagnostic is about. */
export function unusedVariable(message: string): string | undefined {
	return /^unused variable: `([A-Za-z_]\w*)`/.exec(message)?.[1]
}

/** The module an "unused import" diagnostic is about. */
export function unusedImport(message: string): string | undefined {
	return (
		/^module ['`]([A-Za-z_][\w.]*)['`] is imported but never used/.exec(message)?.[1] ??
		/^unused import: `([A-Za-z_][\w.]*)`/.exec(message)?.[1]
	)
}
