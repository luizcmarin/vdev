/** Text-level knowledge of V source that the editor needs without a compiler.
 *
 * Pure and vscode-free, so every rule here is testable as text. The compiler
 * answers the questions that need types (hover, definition, completion after a
 * dot); this module answers the ones that only need the shape of the file:
 * where the declarations are, which identifier the cursor is on, which
 * occurrences of a name are code rather than a string or a comment, and how a
 * UTF-16 editor column maps onto the byte column the compiler counts in.
 */

/** Blank every comment and string literal, keeping offsets and line breaks.
 *
 * The result has exactly the length of `source`, with the same newlines, so a
 * position found in it is a position in the source. Quotes stay, so a literal
 * still reads as a value; its contents become spaces. Interpolations stay code,
 * both `${expr}` and `$name.field`, because a variable mentioned inside a
 * string is a real use of it: renaming it must rename that mention too. Raw
 * strings (`r'...'`) have no escapes and no interpolation. Block comments nest,
 * as the V scanner nests them. `onComment` is told where each comment is
 * (offsets, the end exclusive).
 */
export function sanitize(
	source: string,
	onComment?: (start: number, end: number, block: boolean) => void,
): string {
	const out: string[] = []
	type Frame = { kind: "string"; quote: string; raw: boolean } | { kind: "interp"; depth: number }
	const stack: Frame[] = []
	const blank = (ch: string) => (ch === "\n" || ch === "\r" ? ch : " ")
	// Fast paths: a run of plain code is copied, a run of plain string
	// contents blanked, in one piece.
	const codeSpecial = /[/'"`{}]/g
	const stringSpecial = /[\\$'"`]/g
	let i = 0
	while (i < source.length) {
		const top = stack[stack.length - 1]
		const special = top?.kind === "string" ? stringSpecial : codeSpecial
		special.lastIndex = i
		const next = special.exec(source)?.index ?? source.length
		if (next > i) {
			const run = source.slice(i, next)
			out.push(top?.kind === "string" ? run.replace(/[^\r\n]/g, " ") : run)
			i = next
			continue
		}
		const ch = source[i] as string
		if (top?.kind === "string") {
			if (ch === "\\" && !top.raw) {
				out.push(" ")
				if (i + 1 < source.length) out.push(blank(source[i + 1] as string))
				i += 2
				continue
			}
			if (ch === top.quote) {
				stack.pop()
				out.push(ch)
				i += 1
				continue
			}
			if (ch === "$" && !top.raw && top.quote !== "`") {
				if (source[i + 1] === "{") {
					stack.push({ kind: "interp", depth: 1 })
					out.push("${")
					i += 2
					continue
				}
				const chain = /^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*/.exec(source.slice(i + 1, i + 200))
				if (chain) {
					out.push("$", chain[0])
					i += 1 + chain[0].length
					continue
				}
			}
			out.push(blank(ch))
			i += 1
			continue
		}
		// Code, either at the top level or inside an interpolation.
		if (ch === "/" && source[i + 1] === "/") {
			const start = i
			while (i < source.length && source[i] !== "\n") {
				out.push(blank(source[i] as string))
				i += 1
			}
			onComment?.(start, i, false)
			continue
		}
		if (ch === "/" && source[i + 1] === "*") {
			const start = i
			let depth = 0
			while (i < source.length) {
				if (source[i] === "/" && source[i + 1] === "*") {
					depth += 1
					out.push("  ")
					i += 2
				} else if (source[i] === "*" && source[i + 1] === "/") {
					depth -= 1
					out.push("  ")
					i += 2
					if (depth === 0) break
				} else {
					out.push(blank(source[i] as string))
					i += 1
				}
			}
			onComment?.(start, i, true)
			continue
		}
		if (ch === "'" || ch === '"' || ch === "`") {
			const prev = source[i - 1]
			const beforePrev = source[i - 2]
			const raw = prev === "r" && !(beforePrev !== undefined && /\w/.test(beforePrev))
			stack.push({ kind: "string", quote: ch, raw })
			out.push(ch)
			i += 1
			continue
		}
		if (top?.kind === "interp") {
			if (ch === "{") top.depth += 1
			if (ch === "}") {
				top.depth -= 1
				if (top.depth === 0) {
					stack.pop()
					out.push(ch)
					i += 1
					continue
				}
			}
		}
		out.push(ch)
		i += 1
	}
	return out.join("")
}

/** What a declaration declares, in the vocabulary of the editor's outline. */
export type VSymbolKind =
	| "module"
	| "function"
	| "method"
	| "struct"
	| "field"
	| "enum"
	| "enumMember"
	| "interface"
	| "type"
	| "constant"
	| "global"

/** One declaration and, for a container, its members. Lines and characters are
 * zero-based; characters are UTF-16 offsets, as the editor counts them. */
export interface VSymbol {
	name: string
	kind: VSymbolKind
	detail: string
	line: number
	character: number
	endLine: number
	children: VSymbol[]
}

const identifier = "[A-Za-z_]\\w*"
const methodPattern = new RegExp(`^(?:pub\\s+)?fn\\s*\\(([^)]*)\\)\\s*(${identifier}|[-+*/%<>=!]+)`)
const functionPattern = new RegExp(`^(?:pub\\s+)?fn\\s+(${identifier}(?:\\.${identifier})*)`)
const containerPattern = new RegExp(
	`^(?:pub\\s+)?(struct|union|interface|enum)\\s+(${identifier}(?:\\.${identifier})*)`,
)
const typePattern = new RegExp(`^(?:pub\\s+)?type\\s+(${identifier})\\s*=?\\s*(.*)$`)
const constPattern = new RegExp(`^(?:pub\\s+)?const\\s+(${identifier})\\s*=\\s*(.*)$`)
const constBlockPattern = /^(?:pub\s+)?const\s*\($/
const globalPattern = new RegExp(`^__global\\s+(${identifier})\\s*(.*)$`)
const globalBlockPattern = /^__global\s*\($/
const modulePattern = new RegExp(`^module\\s+(${identifier}(?:\\.${identifier})*)`)
const accessLabelPattern = /^(?:pub\s+mut|pub|mut|__global)\s*:$/

const wordPatterns = new Map<string, RegExp>()

/** The UTF-16 column of `name` as a whole word in `line`, searching from `from`. */
function wordColumn(line: string, name: string, from = 0): number {
	let pattern = wordPatterns.get(name)
	if (!pattern) {
		const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
		pattern = new RegExp(`(?<![\\w.])${escaped}(?!\\w)`, "g")
		if (wordPatterns.size > 2000) wordPatterns.clear()
		wordPatterns.set(name, pattern)
	}
	pattern.lastIndex = from
	const match = pattern.exec(line)
	if (match) return match.index
	const plain = line.indexOf(name, from)
	return plain < 0 ? 0 : plain
}

/** What follows `name` on a source line, without a trailing comment. */
function rawRest(raw: string, name: string, from = 0): string {
	const column = wordColumn(raw, name, from)
	return raw
		.slice(column + name.length)
		.replace(/\s*\/\/.*$/, "")
		.trim()
}

/** Net change in nesting a sanitized line makes, counting `{`, `(` and `[`. */
function nesting(line: string): number {
	let change = 0
	for (const ch of line) {
		if (ch === "{" || ch === "(" || ch === "[") change += 1
		else if (ch === "}" || ch === ")" || ch === "]") change -= 1
	}
	return change
}

/** The receiver type of a method, `Point` for `(mut p &Point)`. */
export function receiverType(receiver: string): string {
	const words = receiver
		.replace(/[&]/g, " ")
		.split(/\s+/)
		.filter((word) => word && word !== "mut" && word !== "shared")
	const type = words[words.length - 1] ?? ""
	return type.replace(/\[.*$/, "")
}

type Container = { symbol: VSymbol; member: "struct" | "enum" | "interface" | "const" | "global" }

function member(
	container: Container,
	line: string,
	raw: string,
	number: number,
): VSymbol | undefined {
	const trimmed = line.trim()
	if (!trimmed || accessLabelPattern.test(trimmed) || trimmed.startsWith("@[")) return undefined
	const make = (name: string, kind: VSymbolKind, detail: string): VSymbol => ({
		name,
		kind,
		detail: detail.trim(),
		line: number,
		character: wordColumn(raw, name),
		endLine: number,
		children: [],
	})
	const name = new RegExp(`^(${identifier}(?:\\.${identifier})*)`).exec(trimmed)?.[1]
	if (!name) return undefined
	// The shape is read from the sanitized line, the detail from the source, so
	// a string value shows its text rather than the blanks it was replaced by.
	const shape = trimmed.slice(name.length)
	const rest = rawRest(raw, name)
	switch (container.member) {
		case "enum":
			return make(name, "enumMember", rest.replace(/^\s*=\s*/, ""))
		case "const":
			return /^\s*=/.test(shape)
				? make(name, "constant", rest.replace(/^\s*=\s*/, ""))
				: undefined
		case "global":
			return make(name, "global", rest)
		case "interface":
			if (/^\s*\(/.test(shape)) return make(name, "method", rest)
			return make(name, "field", rest)
		case "struct":
			// A field, or an embedded struct named on its own.
			return make(name, "field", rest.replace(/@\[.*$/, "").replace(/\s*=.*$/, ""))
	}
}

/** The declarations of a V file, nested the way the outline shows them.
 * `sanitized` is `sanitize(source)`, when the caller has it already. */
export function documentSymbols(source: string, sanitized = sanitize(source)): VSymbol[] {
	const rawLines = source.split(/\r?\n/)
	const lines = sanitized.split(/\r?\n/)
	const symbols: VSymbol[] = []
	let depth = 0
	let container: Container | undefined
	let open: VSymbol | undefined
	for (let number = 0; number < lines.length; number++) {
		const line = lines[number] as string
		const raw = rawLines[number] ?? ""
		const trimmed = line.trim()
		const startDepth = depth
		depth = Math.max(0, depth + nesting(line))
		if (startDepth === 0) {
			const symbol = topLevel(trimmed, raw, number)
			if (symbol) {
				symbols.push(symbol)
				container = undefined
				open = depth > 0 ? symbol : undefined
				if (depth > 0) {
					const kind = symbol.kind
					if (kind === "struct" || kind === "enum" || kind === "interface") {
						container = { symbol, member: kind }
					} else if (constBlockPattern.test(trimmed)) {
						container = { symbol, member: "const" }
					} else if (globalBlockPattern.test(trimmed)) {
						container = { symbol, member: "global" }
					}
				}
				continue
			}
		} else if (startDepth === 1 && container) {
			const child = member(container, line, raw, number)
			if (child) container.symbol.children.push(child)
		}
		if (depth === 0 && open) {
			open.endLine = number
			open = undefined
			container = undefined
		}
	}
	if (open) open.endLine = lines.length - 1
	return symbols
}

function topLevel(trimmed: string, raw: string, number: number): VSymbol | undefined {
	const make = (name: string, kind: VSymbolKind, detail: string, from = 0): VSymbol => ({
		name,
		kind,
		detail: detail.trim(),
		line: number,
		character: wordColumn(raw, name, from),
		endLine: number,
		children: [],
	})
	let match = methodPattern.exec(trimmed)
	if (match) {
		const receiver = match[1] as string
		const name = match[2] as string
		const from = raw.indexOf(")") + 1
		return make(name, "method", `(${receiverType(receiver)})`, from)
	}
	match = functionPattern.exec(trimmed)
	if (match) {
		const name = match[1] as string
		const signature = trimmed.slice(match[0].length).replace(/\s*\{\s*\}?\s*$/, "")
		return make(name, "function", signature, raw.indexOf("fn") + 2)
	}
	match = containerPattern.exec(trimmed)
	if (match) {
		const keyword = match[1] as string
		const kind: VSymbolKind = keyword === "union" ? "struct" : (keyword as VSymbolKind)
		return make(
			match[2] as string,
			kind,
			keyword === "union" ? "union" : "",
			raw.indexOf(keyword) + keyword.length,
		)
	}
	const detailOf = (name: string, from: number) =>
		rawRest(raw, name, from)
			.replace(/^=\s*/, "")
			.replace(/\s*\{\s*$/, "")
	match = typePattern.exec(trimmed)
	if (match) {
		const name = match[1] as string
		return make(name, "type", detailOf(name, raw.indexOf("type") + 4), raw.indexOf("type") + 4)
	}
	if (constBlockPattern.test(trimmed)) return make("const", "constant", "", 0)
	match = constPattern.exec(trimmed)
	if (match) {
		const name = match[1] as string
		return make(
			name,
			"constant",
			detailOf(name, raw.indexOf("const") + 5),
			raw.indexOf("const") + 5,
		)
	}
	if (globalBlockPattern.test(trimmed)) return make("__global", "global", "", 0)
	match = globalPattern.exec(trimmed)
	if (match) {
		const name = match[1] as string
		return make(
			name,
			"global",
			detailOf(name, raw.indexOf("__global") + 8),
			raw.indexOf("__global") + 8,
		)
	}
	match = modulePattern.exec(trimmed)
	if (match) return make(match[1] as string, "module", "", raw.indexOf("module") + 6)
	return undefined
}

/** Every symbol of a tree, containers before their members. */
export function flattenSymbols(symbols: readonly VSymbol[]): VSymbol[] {
	const flat: VSymbol[] = []
	const visit = (list: readonly VSymbol[]) => {
		for (const symbol of list) {
			flat.push(symbol)
			visit(symbol.children)
		}
	}
	visit(symbols)
	return flat
}

/** The function or method whose body holds `line`, if any. */
export function enclosingFunction(symbols: readonly VSymbol[], line: number): VSymbol | undefined {
	return symbols.find(
		(symbol) =>
			(symbol.kind === "function" || symbol.kind === "method") &&
			symbol.line <= line &&
			line <= symbol.endLine,
	)
}

/** The identifier under (or just before) a UTF-16 column, with its span. */
export function wordAt(
	line: string,
	character: number,
): { word: string; start: number; end: number } | undefined {
	const pattern = /[A-Za-z_]\w*/g
	let match: RegExpExecArray | null
	while ((match = pattern.exec(line))) {
		const start = match.index
		const end = start + match[0].length
		if (start <= character && character <= end) return { word: match[0], start, end }
		if (start > character) break
	}
	return undefined
}

/** Whether `word` is a valid V identifier that is not a keyword. */
export function isIdentifier(word: string): boolean {
	return /^[A-Za-z_]\w*$/.test(word) && !vKeywords.includes(word)
}

/** Every whole-word mention of `name` that is code, as zero-based line and
 * UTF-16 character. Comments and string contents are skipped, interpolations
 * are not; a member access (`x.name`) counts, a longer identifier does not. */
export function codeOccurrences(
	source: string,
	name: string,
): { line: number; character: number }[] {
	const lines = sanitize(source).split(/\r?\n/)
	const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
	const pattern = new RegExp(`(?<![\\w$])${escaped}(?!\\w)`, "g")
	const hits: { line: number; character: number }[] = []
	lines.forEach((line, number) => {
		pattern.lastIndex = 0
		let match: RegExpExecArray | null
		while ((match = pattern.exec(line))) {
			hits.push({ line: number, character: match.index })
		}
	})
	return hits
}

/** The compiler counts columns in bytes of UTF-8; the editor counts UTF-16 units. */
export function utf16ToByteColumn(line: string, character: number): number {
	return Buffer.byteLength(line.slice(0, character), "utf8")
}

/** The inverse of `utf16ToByteColumn`, clamped to the line. */
export function byteToUtf16Column(line: string, byteColumn: number): number {
	let bytes = 0
	let units = 0
	for (const ch of line) {
		if (bytes >= byteColumn) break
		bytes += Buffer.byteLength(ch, "utf8")
		units += ch.length
	}
	return units
}

/** The `//` comment block directly above a declaration, without the markers.
 *
 * Attribute lines (`@[inline]`) between the comment and the declaration are
 * skipped, since V places them there; a blank line ends the block, as it does
 * for `v doc`.
 */
export function docCommentAbove(lines: readonly string[], line: number): string {
	let cursor = line - 1
	while (cursor >= 0 && /^\s*@\[.*\]\s*$/.test(lines[cursor] ?? "")) cursor -= 1
	const block: string[] = []
	while (cursor >= 0) {
		const match = /^\s*\/\/\s?(.*)$/.exec(lines[cursor] ?? "")
		if (!match) break
		block.unshift(match[1] ?? "")
		cursor -= 1
	}
	return block.join("\n").trim()
}

/** The module a file declares; `main` when it declares none, as V assumes. */
export function moduleName(source: string): string {
	const sanitized = sanitize(source)
	const match = /^\s*module\s+([A-Za-z_][\w.]*)/m.exec(sanitized)
	return match?.[1] ?? "main"
}

/** Whether a file declares `fn main`, which makes it a program on its own. */
export function declaresMain(source: string): boolean {
	return /^\s*fn\s+main\s*\(/m.test(sanitize(source))
}

/** The modules a file imports, by full name, with their aliases. */
export function importedModules(source: string): { module: string; alias: string; line: number }[] {
	const imports: { module: string; alias: string; line: number }[] = []
	sanitize(source)
		.split(/\r?\n/)
		.forEach((line, number) => {
			const match = /^\s*import\s+([A-Za-z_][\w.]*)(?:\s+as\s+([A-Za-z_]\w*))?/.exec(line)
			if (match) {
				const module = match[1] as string
				imports.push({
					module,
					alias: match[2] ?? module.split(".").pop() ?? module,
					line: number,
				})
			}
		})
	return imports
}

/** V's reserved words, offered as completions and refused as rename targets. */
export const vKeywords: readonly string[] = [
	"as",
	"asm",
	"assert",
	"atomic",
	"break",
	"const",
	"continue",
	"defer",
	"else",
	"enum",
	"false",
	"fn",
	"for",
	"go",
	"goto",
	"if",
	"implements",
	"import",
	"in",
	"interface",
	"is",
	"isreftype",
	"lock",
	"match",
	"module",
	"mut",
	"nil",
	"none",
	"or",
	"pub",
	"return",
	"rlock",
	"select",
	"shared",
	"sizeof",
	"spawn",
	"static",
	"struct",
	"true",
	"type",
	"typeof",
	"union",
	"unsafe",
	"volatile",
	"__global",
	"__offsetof",
]

/** Builtin types and functions every V file can name without an import. */
export const vBuiltins: readonly string[] = [
	"bool",
	"string",
	"rune",
	"char",
	"voidptr",
	"byteptr",
	"charptr",
	"i8",
	"i16",
	"i32",
	"int",
	"i64",
	"isize",
	"u8",
	"u16",
	"u32",
	"u64",
	"usize",
	"f32",
	"f64",
	"println",
	"print",
	"eprintln",
	"eprint",
	"panic",
	"error",
	"error_with_code",
	"exit",
	"dump",
	"malloc",
	"free",
]

/** The unclosed `(` before `offset` and which argument the cursor is in. */
export function openCall(
	source: string,
	offset: number,
): { openOffset: number; argument: number } | undefined {
	const code = sanitize(source.slice(0, offset))
	let depth = 0
	let commas = 0
	for (let i = code.length - 1; i >= 0; i--) {
		const ch = code[i]
		if (ch === ")" || ch === "]" || ch === "}") depth += 1
		else if (ch === "(" || ch === "[" || ch === "{") {
			if (depth === 0) {
				if (ch !== "(") return undefined
				return { openOffset: i, argument: commas }
			}
			depth -= 1
		} else if (ch === "," && depth === 0) commas += 1
		else if (ch === "\n" && i < code.length - 2000) return undefined
	}
	return undefined
}

/** Names declared in a function body so far: `:=` declarations, `for` loop
 * variables and the parameters of its header. */
export function localNames(body: string): string[] {
	const names = new Set<string>()
	const declaration =
		/(?:^|[\s;{(])((?:mut\s+)?[A-Za-z_]\w*(?:\s*,\s*(?:mut\s+)?[A-Za-z_]\w*)*)\s*:=/g
	let match: RegExpExecArray | null
	while ((match = declaration.exec(body))) {
		for (const part of (match[1] ?? "").split(",")) {
			const name = part.replace(/^\s*mut\s+/, "").trim()
			if (name && name !== "_") names.add(name)
		}
	}
	const loop = /\bfor\s+(?:mut\s+)?([A-Za-z_]\w*)(?:\s*,\s*(?:mut\s+)?([A-Za-z_]\w*))?\s+in\b/g
	while ((match = loop.exec(body))) {
		if (match[1] && match[1] !== "_") names.add(match[1])
		if (match[2] && match[2] !== "_") names.add(match[2])
	}
	const header = /^[^\n]*?fn\s*(?:\([^)]*\)\s*)?[\w.]*\s*(?:\[[^\]]*\])?\s*\(([^)]*)\)/.exec(body)
	if (header) {
		for (const parameter of (header[1] ?? "").split(",")) {
			const name = /^\s*(?:mut\s+|shared\s+)?([A-Za-z_]\w*)\s+\S/.exec(parameter)?.[1]
			if (name) names.add(name)
		}
	}
	// A method's receiver.
	const receiver = /^[^\n]*?fn\s*\(\s*(?:mut\s+|shared\s+)?([A-Za-z_]\w*)\s/.exec(body)
	if (receiver?.[1]) names.add(receiver[1])
	return [...names]
}

/** Where `import module` goes: after the last import, else after `module`. */
export function importInsertion(source: string, module: string): { line: number; text: string } {
	const lines = source.split(/\r?\n/)
	let after = -1
	let moduleLine = -1
	lines.forEach((line, number) => {
		if (/^import\s/.test(line)) after = number
		else if (/^module\s/.test(line)) moduleLine = number
	})
	if (after >= 0) return { line: after + 1, text: `import ${module}\n` }
	if (moduleLine >= 0) return { line: moduleLine + 1, text: `\nimport ${module}\n` }
	return { line: 0, text: `import ${module}\n\n` }
}

/** Whether `query`'s characters appear in `name` in order, ignoring case. */
export function fuzzyMatch(query: string, name: string): boolean {
	if (!query) return true
	const lower = name.toLowerCase()
	let index = 0
	for (const ch of query.toLowerCase()) {
		index = lower.indexOf(ch, index)
		if (index < 0) return false
		index += 1
	}
	return true
}

/** The name of the probe function `typeProbe` writes; never in user code. */
export const typeProbeName = "__vdev_type_probe"

/** A declaration line that names `types` (module qualified, as hovers print
 * them) the way the file sees them, so the compiler's go-to-definition can be
 * asked about each name: `fn __vdev_type_probe(_ Point, _ os.File) {}`.
 *
 * A type of the file's own module is written bare and one of an imported
 * module through its alias; a type of a module the file does not import is
 * left out (the compiler could not resolve it there). `refs` gives the column
 * of each type's own name on that line. Undefined when nothing can be written. */
export function typeProbe(
	types: readonly string[],
	ownModule: string,
	imports: readonly { module: string; alias: string }[],
): { text: string; refs: { type: string; character: number }[] } | undefined {
	const last = (name: string) => name.split(".").pop() ?? name
	const written: { type: string; text: string; short: string }[] = []
	for (const type of types) {
		const dot = type.lastIndexOf(".")
		const short = type.slice(dot + 1)
		if (dot < 0) {
			written.push({ type, text: short, short })
			continue
		}
		const module = type.slice(0, dot)
		if (module === "C" || module === "JS") {
			written.push({ type, text: type, short })
		} else if (module === ownModule || last(module) === last(ownModule)) {
			written.push({ type, text: short, short })
		} else {
			const imported = imports.find(
				(entry) =>
					entry.module === module ||
					entry.alias === module ||
					last(entry.module) === last(module),
			)
			if (imported) written.push({ type, text: `${imported.alias}.${short}`, short })
		}
	}
	if (written.length === 0) return undefined
	let text = `fn ${typeProbeName}(`
	const refs: { type: string; character: number }[] = []
	written.forEach((entry, index) => {
		if (index > 0) text += ", "
		text += "_ "
		refs.push({
			type: entry.type,
			character: text.length + entry.text.length - entry.short.length,
		})
		text += entry.text
	})
	return { text: `${text}) {}`, refs }
}

/** Every call written between two lines (inclusive) of a source: `name(`,
 * `x.name(`, `name[T](`, as zero-based line and UTF-16 character of the name.
 * Keywords (`if (`, `match (`), compile-time calls (`$if`, `$tmpl(`) and
 * comment or string text are not calls. Casts such as `int(x)` are listed: only
 * the compiler can tell a cast from a call. */
export function callSites(
	source: string,
	fromLine: number,
	toLine: number,
): { name: string; line: number; character: number }[] {
	const lines = sanitize(source).split(/\r?\n/)
	const pattern = /(?<![\w$@])([A-Za-z_]\w*)\s*(?:\[[^\]\n]*\]\s*)?\(/g
	const sites: { name: string; line: number; character: number }[] = []
	for (let line = Math.max(0, fromLine); line <= Math.min(toLine, lines.length - 1); line++) {
		const text = lines[line] as string
		pattern.lastIndex = 0
		let match: RegExpExecArray | null
		while ((match = pattern.exec(text))) {
			const name = match[1] as string
			if (!isIdentifier(name)) continue
			sites.push({ name, line, character: match.index })
		}
	}
	return sites
}

/** Whether a mention of `name` at a column of a sanitized line is a call:
 * followed by `(`, perhaps after generic arguments. */
export function isCallAt(line: string, character: number, name: string): boolean {
	return /^\s*(?:\[[^\]]*\]\s*)?\(/.test(line.slice(character + name.length))
}

/** Where the string literal around `column` opens on this line: the index of
 * its quote, or undefined when `column` sits in code, in a comment, in a rune
 * or inside a `${...}` interpolation. A string that spans lines is not
 * followed: its later lines read as code. */
export function stringOpenedBefore(line: string, column: number): number | undefined {
	type Frame = { quote: string; raw: boolean; start: number } | { depth: number }
	const stack: Frame[] = []
	const end = Math.min(column, line.length)
	let i = 0
	while (i < end) {
		const ch = line[i] as string
		const top = stack[stack.length - 1]
		if (top && "quote" in top) {
			if (ch === "\\" && !top.raw) i += 2
			else if (ch === top.quote) {
				stack.pop()
				i += 1
			} else if (ch === "$" && line[i + 1] === "{" && !top.raw) {
				stack.push({ depth: 1 })
				i += 2
			} else i += 1
			continue
		}
		if (ch === "/" && line[i + 1] === "/") return undefined
		if (ch === "/" && line[i + 1] === "*") {
			const close = line.indexOf("*/", i + 2)
			if (close < 0 || close + 2 > end) return undefined
			i = close + 2
			continue
		}
		if (ch === "'" || ch === '"') {
			const raw = /(?:^|[^\w])r$/.test(line.slice(0, i))
			stack.push({ quote: ch, raw, start: i })
			i += 1
			continue
		}
		if (ch === "`") {
			const close = /^`(?:\\.|[^`\\])*`/.exec(line.slice(i))
			if (!close || i + close[0].length > end) return undefined
			i += close[0].length
			continue
		}
		if (top && "depth" in top) {
			if (ch === "{") top.depth += 1
			else if (ch === "}" && --top.depth === 0) stack.pop()
		}
		i += 1
	}
	const top = stack[stack.length - 1]
	return top && "quote" in top ? top.start : undefined
}
