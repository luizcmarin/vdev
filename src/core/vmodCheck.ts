/** Editing `v.mod`: problems, field documentation and completion. No
 * `vscode` here.
 *
 * The rules follow V's own reader (`vlib/v/vmod/parser.v`): the file is
 * `Module { key: value ... }`, each value a string or an array of strings
 * (`catalog` an object), and a key V does not know is kept, not refused.
 */

export interface VModToken {
	kind:
		| "ident"
		| "key"
		| "string"
		| "lbrace"
		| "rbrace"
		| "lbracket"
		| "rbracket"
		| "comma"
		| "colon"
		| "other"
	text: string
	/** Offsets, the end exclusive. */
	start: number
	end: number
	/** For strings: the text between the quotes, escapes resolved. */
	value?: string
	/** A string without its closing quote. */
	unterminated?: boolean
}

/** Splits a `v.mod` into tokens, without comments. */
export function tokenizeVMod(text: string): VModToken[] {
	const tokens: VModToken[] = []
	let i = 0
	const single: Record<string, VModToken["kind"]> = {
		"{": "lbrace",
		"}": "rbrace",
		"[": "lbracket",
		"]": "rbracket",
		",": "comma",
		":": "colon",
	}
	while (i < text.length) {
		const ch = text[i] as string
		if (/\s/.test(ch)) {
			i++
			continue
		}
		if (ch === "/" && text[i + 1] === "/") {
			while (i < text.length && text[i] !== "\n") i++
			continue
		}
		if (ch === "/" && text[i + 1] === "*") {
			const close = text.indexOf("*/", i + 2)
			i = close < 0 ? text.length : close + 2
			continue
		}
		if (ch === "'" || ch === '"') {
			let j = i + 1
			let value = ""
			let closed = false
			while (j < text.length && text[j] !== "\n") {
				if (text[j] === "\\" && j + 1 < text.length) {
					value += text[j + 1]
					j += 2
					continue
				}
				if (text[j] === ch) {
					closed = true
					j++
					break
				}
				value += text[j]
				j++
			}
			tokens.push({
				kind: "string",
				text: text.slice(i, j),
				start: i,
				end: j,
				value,
				...(closed ? {} : { unterminated: true }),
			})
			i = j
			continue
		}
		const literal = /^[\d.]+\w*/.exec(text.slice(i, i + 64))
		if (literal) {
			tokens.push({ kind: "other", text: literal[0], start: i, end: i + literal[0].length })
			i += literal[0].length
			continue
		}
		const word = /^[A-Za-z_][\w]*/.exec(text.slice(i))
		if (word) {
			const end = i + word[0].length
			let after = end
			while (after < text.length && /[ \t]/.test(text[after] as string)) after++
			const isKey = text[after] === ":"
			tokens.push({ kind: isKey ? "key" : "ident", text: word[0], start: i, end })
			i = end
			continue
		}
		tokens.push({ kind: single[ch] ?? "other", text: ch, start: i, end: i + 1 })
		i++
	}
	return tokens
}

export interface VModField {
	key: string
	keyStart: number
	keyEnd: number
	/** The value: a string, or the strings of an array. */
	values: { value: string; start: number; end: number }[]
	array: boolean
	/** Where the value ends. */
	end: number
}

export type ProblemSeverity = "error" | "warning" | "information"

export interface VModProblem {
	start: number
	end: number
	severity: ProblemSeverity
	message: string
	/** For quick fixes: `missing-dependency` carries the dependency. */
	code?: string
	data?: string
}

export const vmodFieldDocs: Record<string, string> = {
	name: "The module's name, as `import` and VPM use it. Required to publish on vpm.vlang.io.",
	description: "One line about the module, shown by `v search` and on vpm.vlang.io.",
	version:
		"The module's version, as `major.minor.patch` (semantic versioning). VPM installs `name@version` from the git tag of that version.",
	license: "The license, as an SPDX identifier such as `MIT` or `GPL-3.0-only`.",
	author: "Who wrote the module.",
	repo_url: "Where the module's git repository is.",
	repo_branch: "The branch VPM installs from. Default: `master`.",
	base_url: "The base URL of the module's documentation or site.",
	backend: "The backend the module is built for, such as `c` or `js`.",
	dependencies:
		"Modules this one needs, installed by `v install` in the module's folder: a VPM name (`vsl`, `author.name`) or a git URL, each with an optional `@version`.",
	catalog: "An object mapping names to versions, shared by the members of a workspace.",
	workspaces: "Folders with their own `v.mod` that belong to this project.",
}

const semver = /^v?\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/

/** Reads the fields of a `v.mod`, and the problems V would refuse it for or a
 * user would want to know. */
export function checkVMod(text: string): { fields: VModField[]; problems: VModProblem[] } {
	const tokens = tokenizeVMod(text)
	const problems: VModProblem[] = []
	const fields: VModField[] = []
	const problem = (
		token: { start: number; end: number },
		severity: ProblemSeverity,
		message: string,
	) => problems.push({ start: token.start, end: token.end, severity, message })
	for (const token of tokens) {
		if (token.kind === "string" && token.unterminated)
			problem(token, "error", "This string has no closing quote.")
	}
	const head = tokens[0]
	if (!head || head.text !== "Module" || tokens[1]?.kind !== "lbrace") {
		problem(head ?? { start: 0, end: 0 }, "error", "A v.mod starts with `Module {`.")
		return { fields, problems }
	}
	let i = 2
	let closed = false
	while (i < tokens.length) {
		const token = tokens[i] as VModToken
		if (token.kind === "rbrace") {
			closed = true
			i++
			break
		}
		if (token.kind === "comma") {
			i++
			continue
		}
		if (token.kind !== "key") {
			problem(
				token,
				"error",
				`Expected a field such as \`name: 'x'\`, found \`${token.text}\`.`,
			)
			i++
			continue
		}
		const colon = tokens[i + 1]
		const value = tokens[i + 2]
		if (!value || colon?.kind !== "colon") {
			problem(token, "error", `The field \`${token.text}\` has no value.`)
			i += 2
			continue
		}
		const field: VModField = {
			key: token.text,
			keyStart: token.start,
			keyEnd: token.end,
			values: [],
			array: false,
			end: value.end,
		}
		if (value.kind === "string") {
			field.values.push({ value: value.value ?? "", start: value.start, end: value.end })
			i += 3
		} else if (value.kind === "lbracket") {
			field.array = true
			let j = i + 3
			let ended = false
			while (j < tokens.length) {
				const item = tokens[j] as VModToken
				if (item.kind === "rbracket") {
					ended = true
					field.end = item.end
					j++
					break
				}
				if (item.kind === "string") {
					field.values.push({ value: item.value ?? "", start: item.start, end: item.end })
				} else if (item.kind !== "comma") {
					problem(item, "error", `The items of \`${token.text}\` must be strings.`)
					if (item.kind === "key" || item.kind === "rbrace") break
				}
				j++
			}
			if (!ended)
				problem(value, "error", `The array of \`${token.text}\` has no closing \`]\`.`)
			i = j
		} else if (value.kind === "lbrace" && token.text === "catalog") {
			let j = i + 3
			while (j < tokens.length && (tokens[j] as VModToken).kind !== "rbrace") j++
			field.end = tokens[j]?.end ?? value.end
			i = j + 1
		} else {
			problem(
				value,
				"error",
				`The value of \`${token.text}\` must be a string or an array of strings.`,
			)
			i += 3
			continue
		}
		if (fields.some((other) => other.key === field.key)) {
			problem(token, "warning", `\`${field.key}\` appears twice; V keeps the last one.`)
		}
		fields.push(field)
	}
	if (!closed) problem(head, "error", "The `Module {` has no closing `}`.")
	else if (tokens[i])
		problem(tokens[i] as VModToken, "error", "Nothing may follow the closing `}`.")

	for (const field of fields) {
		const key = { start: field.keyStart, end: field.keyEnd }
		const first = field.values[0]
		if (!(field.key in vmodFieldDocs)) {
			problem(key, "information", `V keeps \`${field.key}\`, but neither V nor VPM reads it.`)
			continue
		}
		const listField = field.key === "dependencies" || field.key === "workspaces"
		if (listField && !field.array) {
			problem(key, "error", `\`${field.key}\` is a list: \`${field.key}: ['...']\`.`)
		}
		if (!listField && field.array && field.key !== "catalog") {
			problem(key, "warning", `\`${field.key}\` is one string; V keeps only the first item.`)
		}
		if (field.key === "version" && first && first.value && !semver.test(first.value)) {
			problems.push({
				start: first.start,
				end: first.end,
				severity: "warning",
				message: `\`${first.value}\` is not a version VPM understands: use \`major.minor.patch\`, such as \`0.1.0\`.`,
			})
		}
		if (field.key === "name" && first && !first.value.trim()) {
			problems.push({ ...first, severity: "warning", message: "The module has no name." })
		}
		if (field.key === "dependencies") {
			for (const item of field.values) {
				if (!item.value.trim()) {
					problems.push({ ...item, severity: "warning", message: "Empty dependency." })
				}
			}
		}
	}
	if (closed && !fields.some((field) => field.key === "name")) {
		problem(head, "warning", "The module has no `name`.")
	}
	problems.sort((a, b) => a.start - b.start)
	return { fields, problems }
}

/** What is under `offset`: a field's key, or a string of a field's value. */
export function vmodPlaceAt(
	text: string,
	offset: number,
):
	| { kind: "key"; key: string }
	| { kind: "value"; key: string; value: string; start: number; end: number }
	| undefined {
	const { fields } = checkVMod(text)
	for (const field of fields) {
		if (offset >= field.keyStart && offset <= field.keyEnd)
			return { kind: "key", key: field.key }
		for (const item of field.values) {
			if (offset >= item.start && offset <= item.end) {
				return {
					kind: "value",
					key: field.key,
					value: item.value,
					start: item.start,
					end: item.end,
				}
			}
		}
	}
	return undefined
}

/** True when `offset` is inside an open string of the `dependencies` array:
 * where a dependency name is being typed. Returns the text typed so far. */
export function dependencyTyped(text: string, offset: number): string | undefined {
	const before = text.slice(0, offset)
	const field = before.lastIndexOf("dependencies")
	if (field < 0) return undefined
	const tail = before.slice(field)
	if (!/^dependencies\s*:\s*\[/.test(tail) || tail.includes("]")) return undefined
	const quotes = [...tail.matchAll(/['"]/g)]
	if (quotes.length % 2 === 0) return undefined
	const last = quotes[quotes.length - 1] as RegExpMatchArray
	return tail.slice((last.index ?? 0) + 1)
}

/** True when `offset` is where a new field could start: inside `Module { }`,
 * at the start of a line (after indentation). */
export function atFieldStart(text: string, offset: number): boolean {
	const lineStart = text.lastIndexOf("\n", offset - 1) + 1
	if (!/^\s*[A-Za-z_]*$/.test(text.slice(lineStart, offset))) return false
	const before = text.slice(0, lineStart)
	return /Module\s*\{/.test(before) && !/\}\s*$/.test(before.replace(/\/\/[^\n]*/g, "").trimEnd())
}
