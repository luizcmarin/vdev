/** Source edits computed from the text: filling a struct literal and
 * organizing imports. No `vscode` here. */

import { sanitize } from "./vSource"

export interface TextEdit {
	/** Offsets in the source; the end exclusive. */
	start: number
	end: number
	text: string
}

export interface StructLiteral {
	/** The type as written (`Point`, `gg.Config`), and where its last name starts. */
	type: string
	nameOffset: number
	/** The offsets of `{` and of the matching `}`. */
	open: number
	close: number
	/** The fields the literal already names. */
	named: string[]
	/** Whether it already has positional values (`Point{1, 2}`): nothing to fill. */
	positional: boolean
}

/** Words that can stand before `{` without making a struct literal. */
const notTypes = new Set([
	"if",
	"else",
	"for",
	"match",
	"fn",
	"struct",
	"union",
	"enum",
	"interface",
	"unsafe",
	"defer",
	"or",
	"lock",
	"rlock",
	"select",
	"go",
	"spawn",
	"module",
	"const",
	"return",
	"in",
	"is",
	"as",
])

/** The struct literal (`Type{...}`) whose braces hold `offset`, innermost first. */
export function structLiteralAt(source: string, offset: number): StructLiteral | undefined {
	const code = sanitize(source)
	let depth = 0
	for (let open = Math.min(offset, code.length) - 1; open >= 0; open--) {
		const ch = code[open]
		if (ch === "}" || ch === ")" || ch === "]") depth += 1
		else if (ch === "{" || ch === "(" || ch === "[") {
			if (depth > 0) {
				depth -= 1
				continue
			}
			if (ch !== "{") continue
			const head = /((?:[A-Za-z_]\w*\.)*)([A-Z]\w*)(\[[^\]\n]*\])?\s*$/.exec(
				code.slice(0, open),
			)
			if (!head?.[2] || notTypes.has(head[2])) continue
			const before = code.slice(0, head.index).trimEnd()
			// `struct Point {` declares; `fn f() Point {` opens a body.
			if (/\b(?:struct|union|interface|enum|type)$/.test(before) || /\)\s*$/.test(before)) {
				continue
			}
			const close = matching(code, open)
			if (close < 0 || close < offset) return undefined
			const inner = code.slice(open + 1, close)
			const named = [...topLevel(inner).matchAll(/(?:^|[,\n])\s*([A-Za-z_]\w*)\s*:/g)].map(
				(match) => match[1] as string,
			)
			const positional = named.length === 0 && topLevel(inner).trim() !== ""
			return {
				type: `${head[1] ?? ""}${head[2]}`,
				nameOffset: head.index + (head[1]?.length ?? 0),
				open,
				close,
				named,
				positional,
			}
		}
	}
	return undefined
}

/** The offset of the bracket closing the one at `open`, or -1. */
function matching(code: string, open: number): number {
	let depth = 0
	for (let index = open; index < code.length; index++) {
		const ch = code[index]
		if (ch === "{" || ch === "(" || ch === "[") depth += 1
		else if (ch === "}" || ch === ")" || ch === "]") {
			depth -= 1
			if (depth === 0) return index
		}
	}
	return -1
}

/** `inner` with every nested bracket's contents blanked. */
function topLevel(inner: string): string {
	let depth = 0
	let out = ""
	for (const ch of inner) {
		if (ch === "{" || ch === "(" || ch === "[") depth += 1
		out += depth > 0 && ch !== "\n" ? " " : ch
		if (ch === "}" || ch === ")" || ch === "]") depth -= 1
	}
	return out
}

/** A value of type `type` to start a field with. */
export function defaultValue(type: string): string {
	const t = type.trim()
	if (/^(?:i8|i16|i32|int|i64|u8|byte|u16|u32|u64|isize|usize)$/.test(t)) return "0"
	if (/^f(?:32|64)$/.test(t)) return "0.0"
	if (t === "bool") return "false"
	if (t === "string") return "''"
	if (t === "rune") return "`0`"
	if (t.startsWith("?") || t.startsWith("!")) return "none"
	if (t.startsWith("&") || /^(?:voidptr|byteptr|charptr)$/.test(t) || t.startsWith("fn")) {
		return "unsafe { nil }"
	}
	if (t.startsWith("[") || t.startsWith("map[")) return `${t}{}`
	if (/^(?:[A-Za-z_]\w*\.)*[A-Z]\w*(?:\[[^\]]*\])?$/.test(t)) return `${t}{}`
	return `${t}{}`
}

/** The edit that names every missing field of a struct literal.
 * `fields` are the struct's fields with their types, in declaration order. */
export function fillStruct(
	source: string,
	literal: StructLiteral,
	fields: readonly { name: string; type: string }[],
): TextEdit | undefined {
	if (literal.positional) return undefined
	const missing = fields.filter((field) => !literal.named.includes(field.name))
	if (missing.length === 0) return undefined
	const lineStart = source.lastIndexOf("\n", literal.open) + 1
	const indent = /^[ \t]*/.exec(source.slice(lineStart))?.[0] ?? ""
	const eol = source.includes("\r\n") ? "\r\n" : "\n"
	const inner = source.slice(literal.open + 1, literal.close)
	const entries = missing.map((field) => `${field.name}: ${defaultValue(field.type)}`)
	if (inner.trim() === "") {
		const body = entries.map((entry) => `${indent}\t${entry}${eol}`).join("")
		return { start: literal.open + 1, end: literal.close, text: `${eol}${body}${indent}` }
	}
	if (inner.includes("\n")) {
		// Before the line of the closing brace.
		const closeLine = source.lastIndexOf("\n", literal.close) + 1
		const body = entries.map((entry) => `${indent}\t${entry}${eol}`).join("")
		if (source.slice(closeLine, literal.close).trim() === "") {
			return { start: closeLine, end: closeLine, text: body }
		}
		return { start: literal.close, end: literal.close, text: `${eol}${body}${indent}` }
	}
	const trimmed = inner.replace(/[\s,]*$/, "")
	const start = literal.open + 1 + trimmed.length
	return { start, end: literal.close, text: `, ${entries.join(", ")}` }
}

/** The import lines of a file sorted by module, duplicates and `unused`
 * modules (by full name or alias) removed. Undefined when nothing changes or
 * the imports are not one block (only blank lines between them). */
export function organizeImports(
	source: string,
	unused: readonly string[] = [],
): TextEdit | undefined {
	const eol = source.includes("\r\n") ? "\r\n" : "\n"
	const lines = source.split(/\r?\n/)
	const code = sanitize(source).split(/\r?\n/)
	const importLines: number[] = []
	code.forEach((line, number) => {
		if (/^import\s/.test(line)) importLines.push(number)
	})
	const first = importLines[0]
	const last = importLines[importLines.length - 1]
	if (first === undefined || last === undefined) return undefined
	for (let line = first; line <= last; line++) {
		if (!importLines.includes(line) && (code[line] ?? "").trim() !== "") return undefined
	}
	const entries = new Map<string, string>()
	for (const number of importLines) {
		const text = (lines[number] ?? "").trim()
		const match = /^import\s+([A-Za-z_][\w.]*)(?:\s+as\s+([A-Za-z_]\w*))?/.exec(text)
		if (!match) return undefined
		const module = match[1] as string
		const alias = match[2] ?? module.split(".").pop() ?? module
		if (unused.includes(module) || unused.includes(alias)) continue
		if (!entries.has(module) || text.length > (entries.get(module) as string).length) {
			entries.set(module, text)
		}
	}
	const sorted = [...entries.keys()].sort().map((module) => entries.get(module) as string)
	let start = 0
	for (let line = 0; line < first; line++) start += (lines[line] as string).length + 1
	if (eol === "\r\n") start += first
	let end = start
	for (let line = first; line <= last; line++) {
		end += (lines[line] as string).length + (line < last ? eol.length : 0)
	}
	let text = sorted.join(eol)
	if (sorted.length === 0) {
		// Drop the block and the line break after it.
		const after = source.slice(end)
		const extra = after.startsWith(eol + eol)
			? eol.length * 2
			: after.startsWith(eol)
				? eol.length
				: 0
		end += extra
		text = ""
	}
	return source.slice(start, end) === text ? undefined : { start, end, text }
}
