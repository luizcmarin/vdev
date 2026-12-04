/** Duplicate functions: the functions of a V project that look alike,
 * grouped, with what it would take to make them one. No `vscode` here.
 *
 * It only suggests: nothing is changed, nothing leaves the machine. Each
 * function becomes two token sequences: the skeleton (only the kind of each
 * token) and the named form (locals by role, everything else by name). An
 * index of rare five-token runs finds the candidates, so not every function
 * is compared with every other, and the longest common subsequence of both
 * forms checks each pair. Both measures must pass.
 */

import { createHash } from "node:crypto"
import * as path from "node:path"
import { documentSymbols, sanitize, vKeywords } from "./vSource"

/** One token of V source. */
interface Token {
	kind: "ident" | "keyword" | "string" | "number" | "op"
	text: string
	line: number
}

/** A function as the comparison sees it. */
export interface VFunction {
	file: string
	/** The function's name; a method's is `Type.name`. */
	name: string
	/** Zero-based, the `fn` line and the closing brace's. */
	line: number
	endLine: number
	lines: number
	/** The folder of the file: V's module. */
	dir: string
	skeleton: string[]
	named: string[]
	/** Called names, sorted: `os.read_file`, `.trim` (a method), `helper`. */
	calls: string[]
	literals: string[]
	/** The source text, for the group's id. */
	text: string
}

export type DuplicateKind = "identical" | "literal" | "variant" | "similar"

export interface DuplicateGroup {
	/** Changes when any member's text changes. */
	id: string
	kind: DuplicateKind
	members: VFunction[]
	/** The weakest pair, 0..1. */
	structure: number
	names: number
	/** The lines a merge would remove: all copies but one. */
	lines: number
	sameCalls: boolean
	effects: string[]
	/** Name-by-name differences against the first member. */
	differences: [string, string][]
	/** Bare calls that name a function of each member's own module. */
	ownModuleCalls: string[]
	/** Can move as it is: equal but for literals, and no own-module call. */
	movable: boolean
	destination: string
}

export interface Homonym {
	name: string
	members: VFunction[]
	sharedCalls: string[]
	sharedLiterals: string[]
}

export interface FilePair {
	a: string
	b: string
	lines: number
	/** Of the smaller file's compared lines. */
	share: number
}

export interface DuplicatesResult {
	functions: number
	compared: number
	groups: DuplicateGroup[]
	homonyms: Homonym[]
	filePairs: FilePair[]
}

export interface DuplicatesOptions {
	/** Functions with fewer tokens are left out. */
	minTokens?: number
	structure?: number
	names?: number
	/** Called now and then, so a long run does not block (e.g. `setImmediate`). */
	pause?: () => Promise<void>
}

const keywords = new Set(vKeywords)

const operators = [
	">>>=",
	"<<=",
	">>=",
	">>>",
	"...",
	"!is",
	"!in",
	":=",
	"==",
	"!=",
	"<=",
	">=",
	"&&",
	"||",
	"<<",
	">>",
	"+=",
	"-=",
	"*=",
	"/=",
	"%=",
	"&=",
	"|=",
	"^=",
	"++",
	"--",
	"..",
	"<-",
	"?.",
]

const wordPattern = /[$@]?[A-Za-z_]\w*/y

const numberPattern =
	/(?:0x[0-9a-fA-F_]+|0b[01_]+|0o[0-7_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?)/y

/** Where the string starting at `i` (a quote) ends, in sanitized text. */
function stringEnd(code: string, i: number): number {
	const quote = code[i]
	let j = i + 1
	while (j < code.length) {
		const ch = code[j]
		if (ch === quote) return j
		if (ch === "$" && code[j + 1] === "{") {
			j = interpolationEnd(code, j + 2)
			continue
		}
		j += 1
	}
	return code.length - 1
}

function interpolationEnd(code: string, j: number): number {
	let depth = 1
	while (j < code.length) {
		const ch = code[j]
		if (ch === "'" || ch === '"' || ch === "`") {
			j = stringEnd(code, j) + 1
			continue
		}
		if (ch === "{") depth += 1
		else if (ch === "}") {
			depth -= 1
			if (depth === 0) return j + 1
		}
		j += 1
	}
	return j
}

/** The tokens of a V file, comments left out, string literals whole.
 * `code` is `sanitize(source)`, when the caller has it already. */
export function tokenize(source: string, code = sanitize(source)): Token[] {
	const tokens: Token[] = []
	let line = 0
	let i = 0
	while (i < code.length) {
		const ch = code[i] as string
		if (ch === "\n") {
			line += 1
			i += 1
			continue
		}
		if (ch === " " || ch === "\t" || ch === "\r") {
			i += 1
			continue
		}
		if (ch === "'" || ch === '"' || ch === "`") {
			const end = stringEnd(code, i)
			const previous = tokens[tokens.length - 1]
			let start = i
			// `r'...'` and `c'...'`: the prefix is part of the literal.
			if (
				previous?.kind === "ident" &&
				(previous.text === "r" || previous.text === "c") &&
				source[i - 1] === previous.text
			) {
				tokens.pop()
				start = i - 1
			}
			const text = source.slice(start, end + 1)
			tokens.push({ kind: "string", text, line })
			for (const c of text) if (c === "\n") line += 1
			i = end + 1
			continue
		}
		wordPattern.lastIndex = i
		const word = wordPattern.exec(code)
		if (word) {
			const text = word[0]
			tokens.push({
				kind: keywords.has(text) || text.startsWith("$") ? "keyword" : "ident",
				text,
				line,
			})
			i += text.length
			continue
		}
		numberPattern.lastIndex = i
		const number = numberPattern.exec(code)
		if (number) {
			tokens.push({ kind: "number", text: number[0], line })
			i += number[0].length
			continue
		}
		const op = operators.find((candidate) => code.startsWith(candidate, i)) ?? ch
		tokens.push({ kind: "op", text: op, line })
		i += op.length
	}
	return tokens
}

/** The names a parameter list declares: `(mut a App, b int)` gives a, b. */
function parameterNames(tokens: readonly Token[], open: number): { names: string[]; end: number } {
	const names: string[] = []
	let depth = 0
	let part: Token[] = []
	const flush = () => {
		const rest = part.filter((t) => t.text !== "mut" && t.text !== "shared" && t.text !== "...")
		const first = rest[0]
		if (rest.length >= 2 && first?.kind === "ident" && rest[1]?.text !== ".") {
			names.push(first.text)
		}
		part = []
	}
	for (let k = open; k < tokens.length; k++) {
		const token = tokens[k] as Token
		if (token.text === "(" || token.text === "[" || token.text === "{") {
			depth += 1
			if (depth === 1) continue
		} else if (token.text === ")" || token.text === "]" || token.text === "}") {
			depth -= 1
			if (depth === 0) {
				flush()
				return { names, end: k }
			}
		} else if (token.text === "," && depth === 1) {
			flush()
			continue
		}
		part.push(token)
	}
	return { names, end: tokens.length - 1 }
}

/** The local names of a function: receiver, parameters (also of the
 * closures inside), `:=` and `for` variables. */
function localsOf(tokens: readonly Token[]): Set<string> {
	const locals = new Set<string>()
	for (let k = 0; k < tokens.length; k++) {
		const token = tokens[k] as Token
		if (token.text === "fn") {
			let next = k + 1
			if (tokens[next]?.text === "[") next = parameterNames(tokens, next).end + 1
			for (let groups = 0; groups < 2; groups++) {
				if (tokens[next]?.text === "(") {
					const params = parameterNames(tokens, next)
					for (const name of params.names) locals.add(name)
					next = params.end + 1
				}
				// `fn (r R) name[T](...)`: past the name and its generics.
				if (tokens[next]?.kind === "ident") next += 1
				if (tokens[next]?.text === "[") next = parameterNames(tokens, next).end + 1
			}
		} else if (token.text === ":=") {
			for (let back = k - 1; back >= 0; back--) {
				const previous = tokens[back] as Token
				if (previous.kind === "ident") locals.add(previous.text)
				else if (previous.text !== "," && previous.text !== "mut") break
			}
		} else if (token.text === "for") {
			const found: string[] = []
			for (let ahead = k + 1; ahead < tokens.length; ahead++) {
				const next = tokens[ahead] as Token
				if (next.text === "in") {
					for (const name of found) locals.add(name)
					break
				}
				if (next.kind === "ident") found.push(next.text)
				else if (next.text !== "," && next.text !== "mut") break
			}
		}
	}
	return locals
}

/** The functions and methods of a V file. */
export function extractFunctions(file: string, source: string): VFunction[] {
	const code = sanitize(source)
	const tokens = tokenize(source, code)
	const sourceLines = source.split(/\r?\n/)
	const functions: VFunction[] = []
	let from = 0
	for (const symbol of documentSymbols(source, code)) {
		if (symbol.kind !== "function" && symbol.kind !== "method") continue
		while (from < tokens.length && (tokens[from] as Token).line < symbol.line) from += 1
		let to = from
		while (to < tokens.length && (tokens[to] as Token).line <= symbol.endLine) to += 1
		const own = tokens.slice(from, to)
		if (own.length === 0) continue
		const receiver =
			symbol.kind === "method" ? symbol.detail.replace(/^\((.*)\)$/, "$1") : undefined
		functions.push(
			describe(file, receiver ? `${receiver}.${symbol.name}` : symbol.name, symbol, own, {
				short: symbol.name,
				text: sourceLines.slice(symbol.line, symbol.endLine + 1).join("\n"),
			}),
		)
	}
	return functions
}

function describe(
	file: string,
	name: string,
	symbol: { line: number; endLine: number },
	tokens: readonly Token[],
	extra: { short: string; text: string },
): VFunction {
	const locals = localsOf(tokens)
	const roles = new Map<string, string>()
	const skeleton: string[] = []
	const named: string[] = []
	const calls = new Set<string>()
	const literals = new Set<string>()
	for (let k = 0; k < tokens.length; k++) {
		const token = tokens[k] as Token
		const before = tokens[k - 1]
		const after = tokens[k + 1]
		switch (token.kind) {
			case "ident": {
				skeleton.push("id")
				const field = before?.text === "."
				const key = after?.text === ":" && (before?.text === "{" || before?.text === ",")
				if (token.text === extra.short && !field && (k <= 6 || after?.text === "(")) {
					named.push("#fn")
				} else if (locals.has(token.text) && !field && !key) {
					let role = roles.get(token.text)
					if (!role) {
						role = `$${roles.size + 1}`
						roles.set(token.text, role)
					}
					named.push(role)
				} else {
					named.push(token.text)
				}
				if (after?.text === "(" && token.text !== extra.short) {
					const owner = tokens[k - 2]
					if (field && owner?.kind === "ident" && !locals.has(owner.text)) {
						calls.add(`${owner.text}.${token.text}`)
					} else {
						calls.add(field ? `.${token.text}` : token.text)
					}
				}
				break
			}
			case "keyword":
				skeleton.push(token.text)
				named.push(token.text)
				break
			case "string":
			case "number":
				skeleton.push(token.kind === "string" ? "str" : "num")
				named.push(token.text)
				literals.add(token.text)
				break
			default:
				skeleton.push(token.text)
				named.push(token.text)
		}
	}
	return {
		file,
		name,
		line: symbol.line,
		endLine: symbol.endLine,
		lines: symbol.endLine - symbol.line + 1,
		dir: path.dirname(file),
		skeleton,
		named,
		calls: [...calls].sort(),
		literals: [...literals].sort(),
		text: extra.text,
	}
}

/** Files left out: tests, generated, vendored, VPM's modules. `relative`
 * uses `/`. */
export function skippedFile(relative: string, source: string): boolean {
	const parts = relative.split("/")
	const file = parts[parts.length - 1] ?? ""
	if (file.endsWith("_test.v")) return true
	if (parts[0] === "modules") return true
	if (
		parts.some(
			(part) =>
				part.startsWith(".") ||
				[
					"tests",
					"testdata",
					"thirdparty",
					"third_party",
					"vendor",
					"node_modules",
					"out",
					"dist",
				].includes(part),
		)
	)
		return true
	const head = source.slice(0, 400)
	return /code generated|do not edit|auto-?generated/i.test(head)
}

const platformSuffix =
	/_(?:windows|linux|macos|darwin|mac|nix|freebsd|openbsd|netbsd|dragonfly|android|ios|solaris|qnx|haiku|serenity|plan9|termux|vinix|default|js|wasm|wasm32|bare|native|amd64|arm64|arm32|i386|rv64|x64|x32|d_\w+|notd_\w+)$/

/** The file a platform or backend variant stands in for: `os_windows.c.v`
 * and `os_nix.c.v` both give `os`. Undefined if it is no variant. */
function platformStem(file: string): string | undefined {
	let base = path.basename(file).replace(/\.(?:v|vsh)$/, "")
	const variant = /\.(?:c|js|wasm|native|amd64|i386|arm64|arm32|rv64|x64|x32)$/
	const backend = variant.test(base)
	base = base.replace(variant, "")
	const stem = base.replace(platformSuffix, "")
	return stem !== base || backend ? path.join(path.dirname(file), stem) : undefined
}

/** Two platform variants of one file repeat their functions by design. */
function platformVariants(a: VFunction, b: VFunction): boolean {
	if (a.dir !== b.dir || a.file === b.file) return false
	return platformStem(a.file) !== undefined && platformStem(b.file) !== undefined
}

/** `2 * LCS / (|a| + |b|)`, or 0 when it is surely under `floor`. */
function similarity(a: readonly number[], b: readonly number[], floor = 0): number {
	if (a.length === b.length && a.every((token, k) => token === b[k])) return 1
	// The tokens in common, counted with repeats, bound the LCS from above.
	const counts = new Map<number, number>()
	for (const token of a) counts.set(token, (counts.get(token) ?? 0) + 1)
	let common = 0
	for (const token of b) {
		const left = counts.get(token)
		if (left) {
			common += 1
			counts.set(token, left - 1)
		}
	}
	if ((2 * common) / (a.length + b.length) < floor) return 0
	let previous = new Uint16Array(b.length + 1)
	let current = new Uint16Array(b.length + 1)
	for (let i = 1; i <= a.length; i++) {
		const x = a[i - 1]
		for (let j = 1; j <= b.length; j++) {
			current[j] =
				x === b[j - 1]
					? (previous[j - 1] as number) + 1
					: Math.max(previous[j] as number, current[j - 1] as number)
		}
		;[previous, current] = [current, previous]
	}
	return (2 * (previous[b.length] as number)) / (a.length + b.length)
}

const effectRules: [RegExp, string][] = [
	[/^(?:db|sqlite|pg|mysql|mssql|orm)\.|^sql$/, "database"],
	[/^(?:net|http|websocket|veb|vweb|mbedtls|openssl|ssl|smtp|picoev)\./, "network"],
	[/^time\./, "clock"],
	[/^rand\./, "random"],
	[/^(?:println|print|eprintln|eprint|dump)$|^(?:term|gg|ui|sokol|readline)\./, "screen"],
	[/^(?:os|io)\./, "file"],
]

function effectsOf(functions: readonly VFunction[]): string[] {
	const found = new Set<string>()
	for (const fn of functions) {
		for (const call of fn.calls) {
			for (const [pattern, effect] of effectRules) if (pattern.test(call)) found.add(effect)
		}
		if (fn.skeleton.includes("sql")) found.add("database")
	}
	return [...found].sort()
}

const kindOrder: DuplicateKind[] = ["identical", "literal", "variant", "similar"]

function pairKind(a: VFunction, b: VFunction): DuplicateKind {
	if (a.skeleton.length !== b.skeleton.length || a.skeleton.some((t, k) => t !== b.skeleton[k]))
		return "similar"
	let literal = false
	for (let k = 0; k < a.named.length; k++) {
		if (a.named[k] === b.named[k]) continue
		const kind = a.skeleton[k]
		if (kind === "str" || kind === "num") literal = true
		else return "variant"
	}
	return literal ? "literal" : "identical"
}

function differencesOf(members: readonly VFunction[]): [string, string][] {
	const first = members[0] as VFunction
	const seen = new Set<string>()
	const out: [string, string][] = []
	for (const other of members.slice(1)) {
		if (other.skeleton.length !== first.skeleton.length) continue
		for (let k = 0; k < first.named.length; k++) {
			const a = first.named[k] as string
			const b = other.named[k] as string
			if (a === b || a.startsWith("$") || b.startsWith("$")) continue
			const key = `${a}\u0000${b}`
			if (seen.has(key)) continue
			seen.add(key)
			out.push([a, b])
			if (out.length >= 10) return out
		}
	}
	return out
}

function commonFolder(dirs: readonly string[]): string {
	let common = dirs[0] ?? ""
	for (const dir of dirs.slice(1)) {
		while (common && dir !== common && !dir.startsWith(common + path.sep)) {
			const up = path.dirname(common)
			if (up === common) return ""
			common = up
		}
	}
	return common
}

class UnionFind {
	private readonly parent: number[]
	constructor(size: number) {
		this.parent = Array.from({ length: size }, (_, k) => k)
	}
	find(k: number): number {
		let root = k
		while (this.parent[root] !== root) root = this.parent[root] as number
		while (this.parent[k] !== root) {
			const next = this.parent[k] as number
			this.parent[k] = root
			k = next
		}
		return root
	}
	union(a: number, b: number): void {
		this.parent[this.find(a)] = this.find(b)
	}
}

/** Groups the functions that look alike. `functions` is every function of
 * the project, short ones too: they tell which names a module declares. */
export async function findDuplicates(
	functions: readonly VFunction[],
	options: DuplicatesOptions = {},
): Promise<DuplicatesResult> {
	const minTokens = options.minTokens ?? 40
	const structureMin = options.structure ?? 0.85
	const namesMin = options.names ?? 0.7
	const pause = options.pause ?? (() => Promise.resolve())
	const compared = functions.filter(
		(fn) => fn.skeleton.length >= minTokens && fn.skeleton.length <= 4000,
	)
	// Tokens as numbers, for the comparisons.
	const ids = new Map<string, number>()
	const intern = (list: readonly string[]) =>
		list.map((t) => {
			let id = ids.get(t)
			if (id === undefined) {
				id = ids.size
				ids.set(t, id)
			}
			return id
		})
	const skel = compared.map((fn) => intern(fn.skeleton))
	const named = compared.map((fn) => intern(fn.named))

	// Candidates: the same skeleton, or rare five-token runs in common.
	const candidates = new Map<number, Set<number>>()
	const addPair = (a: number, b: number) => {
		if (a === b) return
		const [low, high] = a < b ? [a, b] : [b, a]
		let set = candidates.get(low)
		if (!set) candidates.set(low, (set = new Set()))
		set.add(high)
	}
	const bySkeleton = new Map<string, number[]>()
	compared.forEach((fn, k) => {
		const key = fn.skeleton.join(" ")
		bySkeleton.set(key, [...(bySkeleton.get(key) ?? []), k])
	})
	for (const list of bySkeleton.values()) {
		for (const k of list.slice(1)) addPair(list[0] as number, k)
	}
	const grams = new Map<string, number[]>()
	compared.forEach((_, k) => {
		const tokens = skel[k] as number[]
		const own = new Set<string>()
		for (let g = 0; g + 5 <= tokens.length; g++) own.add(tokens.slice(g, g + 5).join(","))
		for (const gram of own) {
			const list = grams.get(gram)
			if (list) list.push(k)
			else grams.set(gram, [k])
		}
	})
	const shared = new Map<string, number>()
	for (const list of grams.values()) {
		if (list.length < 2 || list.length > 24) continue
		for (let x = 0; x < list.length; x++) {
			for (let y = x + 1; y < list.length; y++) {
				const key = `${list[x]},${list[y]}`
				shared.set(key, (shared.get(key) ?? 0) + 1)
			}
		}
	}
	for (const [key, count] of shared) {
		if (count < 3) continue
		const [a, b] = key.split(",").map(Number) as [number, number]
		addPair(a, b)
	}
	shared.clear()

	// Each candidate pair, checked by both measures.
	const union = new UnionFind(compared.length)
	const edges: { a: number; b: number; structure: number; names: number; kind: DuplicateKind }[] =
		[]
	let work = 0
	for (const [a, set] of candidates) {
		for (const b of set) {
			const fa = compared[a] as VFunction
			const fb = compared[b] as VFunction
			if (platformVariants(fa, fb)) continue
			const la = (skel[a] as number[]).length
			const lb = (skel[b] as number[]).length
			if ((2 * Math.min(la, lb)) / (la + lb) < structureMin) continue
			const structure = similarity(skel[a] as number[], skel[b] as number[], structureMin)
			if (structure < structureMin) continue
			const names = similarity(named[a] as number[], named[b] as number[], namesMin)
			if (names < namesMin) continue
			edges.push({ a, b, structure, names, kind: pairKind(fa, fb) })
			union.union(a, b)
			work += la + lb
			if (work > 2_000_000) {
				work = 0
				await pause()
			}
		}
	}

	// The names each module (folder) declares, for the own-module calls.
	const declared = new Map<string, Set<string>>()
	for (const fn of functions) {
		if (fn.name.includes(".")) continue
		let set = declared.get(fn.dir)
		if (!set) declared.set(fn.dir, (set = new Set()))
		set.add(fn.name)
	}

	const byRoot = new Map<number, number[]>()
	for (const edge of edges) {
		const root = union.find(edge.a)
		if (!byRoot.has(root)) byRoot.set(root, [])
	}
	compared.forEach((_, k) => {
		const list = byRoot.get(union.find(k))
		if (list) list.push(k)
	})
	const groups: DuplicateGroup[] = []
	for (const [root, indexes] of byRoot) {
		const own = edges.filter((edge) => union.find(edge.a) === root)
		const members = indexes
			.map((k) => compared[k] as VFunction)
			.sort((x, y) => x.file.localeCompare(y.file) || x.line - y.line)
		const kind = own.reduce<DuplicateKind>(
			(worst, edge) =>
				kindOrder.indexOf(edge.kind) > kindOrder.indexOf(worst) ? edge.kind : worst,
			"identical",
		)
		const dirs = [...new Set(members.map((fn) => fn.dir))]
		const ownModuleCalls =
			dirs.length > 1
				? [
						...new Set(
							members.flatMap((fn) =>
								fn.calls.filter(
									(call) =>
										!call.includes(".") && declared.get(fn.dir)?.has(call),
								),
							),
						),
					].sort()
				: []
		const callSets = members.map((fn) => fn.calls.join("\n"))
		const files = [...new Set(members.map((fn) => fn.file))]
		const common = commonFolder(dirs)
		const destination =
			files.length === 1
				? `one function in ${path.basename(files[0] as string)}`
				: dirs.length === 1
					? "one function of the module, in one of its files"
					: common
						? `a module under ${common}, imported by each place`
						: "a module of its own, imported by each place"
		const lines = members.reduce((sum, fn) => sum + fn.lines, 0)
		groups.push({
			id: createHash("sha1")
				.update(
					members
						.map((fn) => fn.text)
						.sort()
						.join("\u0000"),
				)
				.digest("hex")
				.slice(0, 12),
			kind,
			members,
			structure: Math.min(...own.map((edge) => edge.structure)),
			names: Math.min(...own.map((edge) => edge.names)),
			lines: lines - Math.max(...members.map((fn) => fn.lines)),
			sameCalls: callSets.every((set) => set === callSets[0]),
			effects: effectsOf(members),
			differences: differencesOf(members),
			ownModuleCalls,
			movable: (kind === "identical" || kind === "literal") && ownModuleCalls.length === 0,
			destination,
		})
	}
	groups.sort((x, y) => y.lines - x.lines || x.id.localeCompare(y.id))

	// Homonyms: the same name in other files, another body, and calls and
	// literals in common.
	const grouped = new Map<VFunction, string>()
	for (const group of groups) for (const fn of group.members) grouped.set(fn, group.id)
	const byName = new Map<string, VFunction[]>()
	for (const fn of functions) {
		if (fn.skeleton.length < 15 || ignoredHomonyms.has(fn.name)) continue
		if (fn.name.startsWith("test_")) continue
		byName.set(fn.name, [...(byName.get(fn.name) ?? []), fn])
	}
	const homonyms: Homonym[] = []
	for (const [name, list] of byName) {
		if (new Set(list.map((fn) => fn.file)).size < 2) continue
		const first = grouped.get(list[0] as VFunction)
		if (first && list.every((fn) => grouped.get(fn) === first)) continue
		const sharedCalls = intersect(list.map((fn) => fn.calls))
		const sharedLiterals = intersect(list.map((fn) => fn.literals))
		const allCalls = new Set(list.flatMap((fn) => fn.calls))
		const overlap = allCalls.size === 0 ? 0 : sharedCalls.length / allCalls.size
		if (sharedCalls.length === 0 || (overlap < 0.6 && sharedLiterals.length === 0)) continue
		if (list.some((a, x) => list.slice(x + 1).some((b) => platformVariants(a, b)))) continue
		homonyms.push({ name, members: list, sharedCalls, sharedLiterals })
	}
	homonyms.sort((x, y) => x.name.localeCompare(y.name))

	// Files that copy each other.
	const fileLines = new Map<string, number>()
	for (const fn of compared) fileLines.set(fn.file, (fileLines.get(fn.file) ?? 0) + fn.lines)
	const pairLines = new Map<string, number>()
	for (const group of groups) {
		for (let x = 0; x < group.members.length; x++) {
			for (let y = x + 1; y < group.members.length; y++) {
				const a = group.members[x] as VFunction
				const b = group.members[y] as VFunction
				if (a.file === b.file) continue
				const [p, q] = a.file < b.file ? [a.file, b.file] : [b.file, a.file]
				const key = `${p}\u0000${q}`
				pairLines.set(key, (pairLines.get(key) ?? 0) + Math.min(a.lines, b.lines))
			}
		}
	}
	const filePairs: FilePair[] = [...pairLines]
		.map(([key, lines]) => {
			const [a, b] = key.split("\u0000") as [string, string]
			const smaller = Math.min(fileLines.get(a) ?? lines, fileLines.get(b) ?? lines)
			return { a, b, lines, share: Math.min(1, lines / Math.max(1, smaller)) }
		})
		.filter((pair) => pair.lines >= 20)
		.sort((x, y) => y.lines - x.lines)
		.slice(0, 20)

	return { functions: functions.length, compared: compared.length, groups, homonyms, filePairs }
}

/** Names many unrelated files declare on purpose. */
const ignoredHomonyms = new Set(["main", "init", "cleanup", "str", "free", "new", "run"])

function intersect(lists: readonly (readonly string[])[]): string[] {
	const [first, ...rest] = lists
	return (first ?? []).filter((item) => rest.every((list) => list.includes(item)))
}

/** What the reader decided about a group that stays as it is. */
export interface Decision {
	id: string
	verdict: "keep" | "false" | "domain"
	reason: string
}

/** Reads the decisions file; entries that are not usable are skipped. */
export function parseDecisions(text: string): { decisions: Decision[]; problems: string[] } {
	const problems: string[] = []
	let data: unknown
	try {
		data = JSON.parse(text)
	} catch (error) {
		return { decisions: [], problems: [`it is not JSON: ${(error as Error).message}`] }
	}
	const list = Array.isArray(data)
		? data
		: Array.isArray((data as { decisions?: unknown })?.decisions)
			? (data as { decisions: unknown[] }).decisions
			: undefined
	if (!list) return { decisions: [], problems: ["it has no `decisions` list"] }
	const decisions: Decision[] = []
	list.forEach((raw, index) => {
		const entry = raw as Partial<Decision> | null
		if (
			typeof entry?.id !== "string" ||
			!["keep", "false", "domain"].includes(entry.verdict as string)
		) {
			problems.push(`decisions[${index}] needs an id and a verdict (keep, false or domain)`)
			return
		}
		decisions.push({
			id: entry.id,
			verdict: entry.verdict as Decision["verdict"],
			reason: typeof entry.reason === "string" ? entry.reason : "",
		})
	})
	return { decisions, problems }
}

export interface ReportContext {
	/** The project root. */
	root: string
	files: number
	seconds: number
	decisions: readonly Decision[]
	/** Where the decisions live, relative to the root. */
	decisionsFile: string
	decisionProblems: readonly string[]
	/** A Markdown link target for a place, e.g. a `file:` URI with `#L12`. */
	link: (file: string, line: number) => string
}

const kindText: Record<DuplicateKind, string> = {
	identical: "identical",
	literal: "literal",
	variant: "variant",
	similar: "similar",
}

const kindHelp: [DuplicateKind | "homonym", string][] = [
	["identical", "the same tokens and names: only the local variables differ"],
	["literal", "only literals differ: they are a parameter"],
	["variant", "the same structure, with other names"],
	["similar", "almost the same structure"],
	["homonym", "the same name in another file with another body, sharing calls and literals"],
]

/** The report, in Markdown. Groups under 10 lines are left out of it. */
export function duplicatesReport(result: DuplicatesResult, context: ReportContext): string {
	const relative = (file: string) => path.relative(context.root, file).split(path.sep).join("/")
	const place = (fn: VFunction) =>
		`[${relative(fn.file)}:${fn.line + 1}](${context.link(fn.file, fn.line + 1)}) \`${fn.name}\` (${fn.lines} lines)`
	const decided = new Map(context.decisions.map((decision) => [decision.id, decision]))
	const live = new Set(result.groups.map((group) => group.id))
	const open = result.groups.filter((group) => !decided.has(group.id) && group.lines >= 10)
	const closed = result.groups.filter((group) => decided.has(group.id))
	const stale = context.decisions.filter((decision) => !live.has(decision.id))
	const out: string[] = []
	out.push("# Duplicate functions", "")
	out.push(
		`${result.functions} functions in ${context.files} files read, ${result.compared} compared (40 tokens or more), in ${context.seconds.toFixed(1)} s. ` +
			"These are only suggestions: no file was changed, and no code left the machine.",
		"",
	)
	out.push("| Class | Groups | Lines |", "| --- | ---: | ---: |")
	for (const kind of kindOrder) {
		const list = open.filter((group) => group.kind === kind)
		out.push(
			`| ${kindText[kind]} | ${list.length} | ${list.reduce((sum, g) => sum + g.lines, 0)} |`,
		)
	}
	out.push(`| homonym | ${result.homonyms.length} | |`, "")
	out.push(
		"Lines are what a merge would remove (every copy but one): a ceiling, and many groups are not worth merging.",
		"",
	)
	if (context.decisionProblems.length > 0 || stale.length > 0) {
		out.push("> **Decisions**  ")
		for (const problem of context.decisionProblems)
			out.push(`> ${context.decisionsFile}: ${problem}.  `)
		for (const decision of stale) {
			out.push(
				`> \`${decision.id}\` (${decision.verdict}${decision.reason ? `: ${decision.reason}` : ""}) is gone: one of its functions changed, so the group came back with a new id, or it is no longer alike. Read it again and remove the old entry.  `,
			)
		}
		out.push("")
	}

	const movable = open.filter((group) => group.movable)
	out.push("## Start with these", "")
	if (movable.length === 0) {
		out.push("No group moves as it is.", "")
	} else {
		out.push(
			"Equal but for literals, and calling nothing of their own module: they move as they are.",
			"",
		)
		for (const group of movable) {
			out.push(
				`- [\`${group.id}\`](#${group.id}) ${kindText[group.kind]}, ${group.members.length} places, ${group.lines} lines: ${group.members.map((fn) => `[\`${fn.name}\`](${context.link(fn.file, fn.line + 1)})`).join(", ")}`,
			)
		}
		out.push("")
	}

	out.push("## Files that copy each other", "")
	if (result.filePairs.length === 0) {
		out.push("No two files share 20 lines or more of alike functions.", "")
	} else {
		out.push("| Files | Lines | Of the smaller |", "| --- | ---: | ---: |")
		for (const pair of result.filePairs) {
			out.push(
				`| [${relative(pair.a)}](${context.link(pair.a, 1)})<br>[${relative(pair.b)}](${context.link(pair.b, 1)}) | ${pair.lines} | ${Math.round(pair.share * 100)}% |`,
			)
		}
		out.push("")
	}

	out.push("## Groups", "")
	if (open.length === 0) out.push("No group of 10 lines or more.", "")
	for (const group of open) {
		out.push(
			`<a id="${group.id}"></a>`,
			"",
			`### \`${group.id}\` ${kindText[group.kind]}: ${group.members.length} places, ${group.lines} lines`,
			"",
		)
		for (const fn of group.members) out.push(`- ${place(fn)}`)
		out.push("")
		out.push(
			`Structure ${Math.round(group.structure * 100)}%, names ${Math.round(group.names * 100)}%. ` +
				`Calls ${group.sameCalls ? "the same" : "differ"}. ` +
				`Effects seen: ${group.effects.length > 0 ? group.effects.join(", ") : "none"}.`,
			"",
		)
		if (group.differences.length > 0) {
			out.push(
				`Differences: ${group.differences.map(([a, b]) => `\`${a}\` → \`${b}\``).join(", ")}.`,
				"",
			)
		}
		if (group.ownModuleCalls.length > 0) {
			out.push(
				`Module names differ: ${group.ownModuleCalls.map((call) => `\`${call}\``).join(", ")} is a function of each place's own module, so they are not one function yet.`,
				"",
			)
		}
		out.push(`Destination: ${group.destination}.`, "")
	}

	out.push("## Homonyms", "")
	if (result.homonyms.length === 0) out.push("None.", "")
	for (const homonym of result.homonyms) {
		out.push(`### \`${homonym.name}\``, "")
		for (const fn of homonym.members) out.push(`- ${place(fn)}`)
		out.push("")
		const shared = [
			homonym.sharedCalls.length > 0
				? `calls ${homonym.sharedCalls.map((call) => `\`${call}\``).join(", ")}`
				: "",
			homonym.sharedLiterals.length > 0
				? `literals ${homonym.sharedLiterals
						.slice(0, 6)
						.map((literal) => `\`${literal.replace(/`/g, "'")}\``)
						.join(", ")}`
				: "",
		].filter(Boolean)
		out.push(`In common: ${shared.join("; ")}.`, "")
	}

	out.push("## Decided", "")
	if (closed.length === 0) {
		out.push(
			`Nothing yet. A group that stays as it is goes in \`${context.decisionsFile}\`, with its id, a verdict (\`keep\`, \`false\` or \`domain\`) and the reason:`,
			"",
			"```json",
			'{ "decisions": [{ "id": "0123456789ab", "verdict": "keep", "reason": "different on purpose" }] }',
			"```",
			"",
			"The id is made of the functions' text: when one of them changes, the group comes back.",
			"",
		)
	} else {
		for (const group of closed) {
			const decision = decided.get(group.id) as Decision
			out.push(
				`- \`${group.id}\` ${decision.verdict}${decision.reason ? `: ${decision.reason}` : ""} (${group.members.map((fn) => `\`${fn.name}\``).join(", ")})`,
			)
		}
		out.push("")
	}

	out.push("## How it compares", "")
	out.push("| Class | What it is |", "| --- | --- |")
	for (const [kind, help] of kindHelp) out.push(`| ${kind} | ${help} |`)
	out.push(
		"",
		"Two functions are alike when they match on 85% of their structure (the kind of each token) and 70% of their names and literals; local variable names do not count. " +
			"Left out: tests, generated and vendored files, VPM's `modules`, functions under 40 tokens, and platform variants of one file (`_windows.c.v` and `_nix.c.v`).",
		"",
		"It does not find the same logic written another way, repeated blocks inside functions that differ as a whole, SQL or C. " +
			'Side effects are guessed from the names of the functions called, so "none" does not prove a function is pure.',
		"",
	)
	return out.join("\n")
}
