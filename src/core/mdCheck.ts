/** The checks of `v check-md`, as you type. No `vscode` here.
 *
 * Only what `cmd/tools/vcheck-md.v` enforces on the Markdown of vlang/v, read
 * the same way it reads it, so the editor and the CI agree:
 *
 * - line length: 100 bytes for prose (an error), 120 in code, 160 in a table,
 *   250 after `https` in a line with a link (warnings);
 * - `[text](#anchor)` links whose heading or `<a id="">` does not exist, or
 *   exists twice;
 * - the words after ```` ```v ```` (`oksyntax`, `ignore`, `nofmt`...);
 * - which ```` ```v ```` examples must pass `v fmt` (the editor side runs it).
 *
 * Compiling the examples stays with `v check-md` itself (the V Repo tab's
 * Markdown Check): it takes seconds per example.
 *
 * Lengths are in bytes, like V's `string.len`, not in characters.
 */

export type MdSeverity = "error" | "warning"

export interface MdProblem {
	/** Zero-based line. */
	line: number
	/** Zero-based UTF-16 columns of the part to underline. */
	start: number
	end: number
	severity: MdSeverity
	/** A short name of the check, for the Problems view. */
	code: "line-length" | "anchor" | "fence"
	message: string
}

/** A ```` ```v ```` block, as `check-md` collects it. */
export interface VExample {
	/** The opening fence's line. */
	start: number
	/** The closing fence's line; -1 when the file ends inside the block. */
	end: number
	/** The words after ```` ```v ````; `compile` when there are none. */
	command: string
	/** The lines between the fences. */
	body: string[]
}

type State = "markdown" | "vexample" | "codeblock"

export const lineLimits = {
	example: 120,
	codeblock: 120,
	table: 160,
	link: 250,
	other: 100,
} as const

/** The words `check-md` accepts after ```` ```v ````. `ignore` and `wip`
 * are accepted only alone. */
export const fenceCommands = [
	"compile",
	"cgen",
	"globals",
	"live",
	"shared",
	"failcompile",
	"oksyntax",
	"okfmt",
	"badsyntax",
	"nofmt",
	"play",
	"play-test",
	"mod",
] as const

/** The list `check-md` prints when a word is unknown, word for word. */
const commandList =
	"wip/ignore/compile/failcompile/okfmt/nofmt/oksyntax/badsyntax/cgen/globals/live/shared"

/** The commands under which `check-md` reports an example that `v fmt`
 * would change. */
const fmtCommands = new Set([
	"compile",
	"cgen",
	"globals",
	"live",
	"shared",
	"failcompile",
	"oksyntax",
	"okfmt",
])

/** Fence languages that start with `v` but are not V. */
const nonVLanguages = ["vml"]

function fenceLanguage(line: string): string {
	return line.replaceAll("```", "").trim().split(/\s+/)[0] ?? ""
}

function commandOf(line: string): string {
	const command = line.replaceAll("```v", "").trim()
	if (command === "") return "compile"
	if (command === "nofmt") return "nofmt compile"
	return command
}

interface Parsed {
	examples: VExample[]
	/** The state each line was read in, before the line itself changed it. */
	states: State[]
}

/** Walks the lines exactly as `check-md`'s `parse_line`: only fences at
 * column 0 count, any line starting with ```` ``` ```` closes a block, and
 * a ```` ```v ```` line inside a block neither opens nor closes anything. */
export function parseMarkdown(lines: readonly string[]): Parsed {
	const examples: VExample[] = []
	const states: State[] = []
	let state: State = "markdown"
	let current: VExample | undefined
	for (const [index, line] of lines.entries()) {
		states.push(state)
		if (line.startsWith("```v") && !nonVLanguages.includes(fenceLanguage(line))) {
			if (state === "markdown") {
				state = "vexample"
				current = { start: index, end: -1, command: commandOf(line), body: [] }
			}
			continue
		}
		if (line.startsWith("```")) {
			if (state === "vexample") {
				if (current) examples.push({ ...current, end: index })
				current = undefined
				state = "markdown"
			} else if (state === "codeblock") {
				state = "markdown"
			} else {
				state = "codeblock"
			}
			continue
		}
		if (state === "vexample") current?.body.push(line)
	}
	if (current) examples.push(current)
	return { examples, states }
}

/** The anchor `check-md` derives from a heading (its `create_ref_link`). */
export function refLink(heading: string): string {
	let result = ""
	for (const char of heading.trim()) {
		if (/[a-z0-9_]/.test(char)) result += char
		else if (/[A-Z]/.test(char)) result += char.toLowerCase()
		else if (char === " " || char === "-") result += "-"
		else if (char.codePointAt(0)! > 127) result += char
	}
	return result
}

function byteLength(text: string): number {
	return Buffer.byteLength(text, "utf8")
}

/** The UTF-16 column where the first `bytes` bytes of `line` end. */
function columnAtByte(line: string, bytes: number): number {
	let used = 0
	let column = 0
	for (const char of line) {
		used += byteLength(char)
		if (used > bytes) return column
		column += char.length
	}
	return line.length
}

/** V's `all_after`: the text after the first `sub`, or all of it. */
function allAfter(text: string, sub: string): string {
	const at = text.indexOf(sub)
	return at < 0 ? text : text.slice(at + sub.length)
}

const linkPattern = /\[([^\]]+)\]\(\s*#([a-z0-9\-_\u007f-￿]+)\)/g
const anchorTagPattern = /<a\s*id=["']([a-z0-9\-_\u007f-￿]+)["']\s*\/>/g

function lengthProblem(line: string, index: number, state: State): MdProblem | undefined {
	let limit: number
	let actual = byteLength(line)
	/** Where the measured part of the line starts. */
	let from = 0
	let severity: MdSeverity = "warning"
	let what: string
	if (state === "vexample") {
		limit = lineLimits.example
		what = "example lines must be less than"
	} else if (state === "codeblock") {
		limit = lineLimits.codeblock
		what = "code lines must be less than"
	} else if (line.startsWith("|")) {
		limit = lineLimits.table
		what = "table lines must be less than"
	} else if (line.includes("http")) {
		limit = lineLimits.link
		const after = allAfter(line, "https")
		from = line.length - after.length
		actual = byteLength(after)
		what = "link lines must be less than"
	} else {
		limit = lineLimits.other
		severity = "error"
		what = "must be less than"
	}
	if (actual <= limit) return undefined
	return {
		line: index,
		start: from + columnAtByte(line.slice(from), limit),
		end: line.length,
		severity,
		code: "line-length",
		message: `${what} ${limit} characters, actual: ${actual}`,
	}
}

interface Target {
	line: number
	length: number
}

function anchorProblems(lines: readonly string[], states: readonly State[]): MdProblem[] {
	const links = new Map<string, { line: number; start: number; end: number; label: string }[]>()
	const targets = new Map<string, Target[]>()
	const add = <T>(map: Map<string, T[]>, key: string, value: T) => {
		const list = map.get(key)
		if (list) list.push(value)
		else map.set(key, [value])
	}
	for (const [index, line] of lines.entries()) {
		if (states[index] !== "markdown") continue
		for (const match of line.matchAll(linkPattern)) {
			add(links, match[2]!, {
				line: index,
				start: match.index,
				end: match.index + match[0].length,
				label: match[1]!,
			})
		}
		if (line.trim().startsWith("#")) {
			const space = line.indexOf(" ")
			if (space >= 0) {
				add(targets, refLink(line.slice(space + 1)), { line: index, length: line.length })
			}
		} else {
			for (const match of line.matchAll(anchorTagPattern)) {
				add(targets, match[1]!, { line: index, length: line.length })
			}
		}
	}
	const problems: MdProblem[] = []
	for (const [link, uses] of links) {
		const found = targets.get(link)
		if (!found) {
			for (const use of uses) {
				problems.push({
					line: use.line,
					start: use.start,
					end: use.end,
					severity: "error",
					code: "anchor",
					message: `no link target found for existing link [${use.label}](#${link})`,
				})
			}
		} else if (found.length > 1) {
			for (const target of found) {
				problems.push({
					line: target.line,
					start: 0,
					end: target.length,
					severity: "error",
					code: "anchor",
					message: `multiple link targets of existing link (#${link})`,
				})
			}
		}
	}
	for (const [link, found] of targets) {
		if (links.has(link) || found.length < 2) continue
		for (const target of found) {
			problems.push({
				line: target.line,
				start: 0,
				end: target.length,
				severity: "warning",
				code: "anchor",
				message: `multiple link target for non existing link (#${link})`,
			})
		}
	}
	return problems
}

function fenceProblems(lines: readonly string[], examples: readonly VExample[]): MdProblem[] {
	const problems: MdProblem[] = []
	for (const example of examples) {
		if (example.command === "ignore" || example.command === "wip") continue
		const fence = lines[example.start] ?? ""
		for (const word of example.command.split(" ")) {
			if ((fenceCommands as readonly string[]).includes(word)) continue
			const at = word ? fence.indexOf(word, 4) : -1
			problems.push({
				line: example.start,
				start: at >= 0 ? at : 0,
				end: at >= 0 ? at + word.length : fence.length,
				severity: "error",
				code: "fence",
				message: `unrecognized command: "${word}", use one of: ${commandList}`,
			})
		}
	}
	return problems
}

/** Splits like V's `os.read_lines`: on `\n`, without the `\r`, and without
 * an empty last line after the final newline. */
export function markdownLines(text: string): string[] {
	const lines = text.split(/\r?\n/)
	if (lines.length > 0 && lines.at(-1) === "") lines.pop()
	return lines
}

/** Every problem `check-md` would print for this text, except the compiled
 * and formatted state of the examples. */
export function checkMarkdown(text: string): MdProblem[] {
	const lines = markdownLines(text)
	const { examples, states } = parseMarkdown(lines)
	const problems: MdProblem[] = []
	for (const [index, line] of lines.entries()) {
		const problem = lengthProblem(line, index, states[index] ?? "markdown")
		if (problem) problems.push(problem)
	}
	problems.push(...anchorProblems(lines, states), ...fenceProblems(lines, examples))
	return problems.sort((a, b) => a.line - b.line || a.start - b.start)
}

/** Whether `check-md` runs `v fmt -verify` on this example and reports it. */
export function needsFormatCheck(example: VExample): boolean {
	if (example.end < 0) return false
	const words = example.command.split(" ")
	return !words.includes("nofmt") && words.some((word) => fmtCommands.has(word))
}

/** The file `check-md` hands to `v fmt`: the body and a final newline. */
export function exampleSource(example: VExample): string {
	return example.body.join("\n") + "\n"
}

/** V's `string.match_glob`: `*`, `?`, `[seq]`, `[^seq]`; `/` is an ordinary
 * character, so `*` crosses folders. */
export function matchGlob(name: string, pattern: string): boolean {
	let px = 0
	let nx = 0
	let nextPx = 0
	let nextNx = 0
	while (px < pattern.length || nx < name.length) {
		if (px < pattern.length) {
			const c = pattern[px]
			if (c === "?") {
				if (nx < name.length) {
					px++
					nx++
					continue
				}
			} else if (c === "*") {
				nextPx = px
				nextNx = nx + 1
				px++
				continue
			} else if (c === "[") {
				if (nx < name.length) {
					const wanted = name[nx]
					let inverted = false
					let matched = false
					let inner = px + 1
					if (inner < pattern.length && pattern[inner] === "^") {
						inverted = true
						inner++
					}
					for (; inner < pattern.length && pattern[inner] !== "]"; inner++) {
						if (pattern[inner] === wanted) matched = true
					}
					if (inner < pattern.length && matched !== inverted) {
						px = inner + 1
						nx++
						continue
					}
				}
			} else if (nx < name.length && name[nx] === c) {
				px++
				nx++
				continue
			}
		}
		if (0 < nextNx && nextNx <= name.length) {
			px = nextPx
			nx = nextNx
			continue
		}
		return false
	}
	return true
}

function dirname(file: string): string {
	const at = file.lastIndexOf("/")
	return at <= 0 ? (at === 0 ? "/" : ".") : file.slice(0, at)
}

function basename(file: string): string {
	return file.slice(file.lastIndexOf("/") + 1)
}

function normalizeIgnoreLine(line: string): string {
	const trimmed = line.trim()
	const hash = trimmed.indexOf("#")
	return (hash >= 0 ? trimmed.slice(0, hash) : trimmed).trim()
}

function matchesDirectoryPattern(relative: string, pattern: string, anchored: boolean): boolean {
	const dir = dirname(relative)
	if (dir === "." || dir === "") return false
	const hit = (candidate: string) =>
		matchGlob(candidate, pattern) || matchGlob(candidate, pattern + "/*")
	if (anchored) return hit(dir)
	let candidate = dir
	for (;;) {
		if (hit(candidate)) return true
		const slash = candidate.indexOf("/")
		if (slash < 0) return false
		candidate = candidate.slice(slash + 1)
	}
}

function matchesIgnoreRule(file: string, baseDir: string, rawPattern: string): boolean {
	const prefix = baseDir + "/"
	if (!file.startsWith(prefix)) return false
	const relative = file.slice(prefix.length)
	let pattern = rawPattern.replaceAll("\\", "/")
	if (pattern.startsWith("!")) return false
	let anchored = false
	if (pattern.startsWith("/")) {
		anchored = true
		pattern = pattern.replace(/^\/+/, "")
	}
	if (pattern.endsWith("/")) {
		return matchesDirectoryPattern(relative, pattern.replace(/\/+$/, ""), anchored)
	}
	if (anchored || pattern.includes("/")) return matchGlob(relative, pattern)
	return matchGlob(basename(relative), pattern)
}

export interface Skipped {
	/** The `.vcheckignore` that matched, or the built-in rule. */
	source: string
	pattern: string
}

/** Whether `check-md`, scanning the repository, would skip this file: the
 * paths it never checks (`thirdparty`, `testdata`, changelogs) and the
 * `.vcheckignore` files from the file's folder up to `repoRoot`.
 * `readIgnore(dir)` returns that folder's `.vcheckignore`, if any. */
export function skippedByCheckMd(
	file: string,
	repoRoot: string,
	readIgnore: (dir: string) => string | undefined,
): Skipped | undefined {
	const normal = file.replaceAll("\\", "/")
	const root = repoRoot.replaceAll("\\", "/").replace(/\/+$/, "")
	for (const fixed of ["/thirdparty/", "CHANGELOG", "/testdata/"]) {
		if (normal.includes(fixed)) return { source: "check-md", pattern: fixed }
	}
	let dir = dirname(normal)
	for (;;) {
		const text = readIgnore(dir)
		if (text !== undefined) {
			for (const line of text.split(/\r?\n/)) {
				const pattern = normalizeIgnoreLine(line)
				if (pattern === "") continue
				if (matchesIgnoreRule(normal, dir, pattern)) {
					return { source: `${dir}/.vcheckignore`, pattern }
				}
			}
		}
		if (dir === root) break
		const parent = dirname(dir)
		if (parent === dir || parent === "." || parent === "") break
		dir = parent
	}
	return undefined
}
