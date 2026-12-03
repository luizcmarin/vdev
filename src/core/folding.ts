/** Folding ranges of a V file, from its text. No `vscode` here.
 *
 * Blocks fold from the line that opens them to the line before the one that
 * closes them, so the closing brace stays in sight. Runs of imports, runs of
 * `//` lines, block comments and `// region` ... `// endregion` fold too.
 */

import { sanitize } from "./vSource"

export interface Fold {
	/** Zero-based first and last line. */
	start: number
	end: number
	kind?: "comment" | "imports" | "region"
}

const regionStart = /^\s*\/\/\s*#?region\b/
const regionEnd = /^\s*\/\/\s*#?endregion\b/

export function foldingRanges(text: string): Fold[] {
	const folds: Fold[] = []
	const lines = text.split(/\r?\n/)
	const lineStarts: number[] = [0]
	for (let index = 0; index < text.length; index++) {
		if (text[index] === "\n") lineStarts.push(index + 1)
	}
	const lineAt = (offset: number) => {
		let low = 0
		let high = lineStarts.length - 1
		while (low < high) {
			const middle = (low + high + 1) >> 1
			if ((lineStarts[middle] as number) <= offset) low = middle
			else high = middle - 1
		}
		return low
	}

	// Comments: block comments over several lines, and runs of line comments.
	const lineComments = new Set<number>()
	const code = sanitize(text, (start, end, block) => {
		const first = lineAt(start)
		if (block) {
			const last = lineAt(Math.max(start, end - 1))
			if (last > first) folds.push({ start: first, end: last, kind: "comment" })
		} else if (/^\s*$/.test(text.slice(lineStarts[first], start))) {
			lineComments.add(first)
		}
	})
	let run = -1
	for (let line = 0; line <= lines.length; line++) {
		const isComment =
			lineComments.has(line) &&
			!regionStart.test(lines[line] ?? "") &&
			!regionEnd.test(lines[line] ?? "")
		if (isComment && run < 0) run = line
		if (!isComment && run >= 0) {
			if (line - 1 > run) folds.push({ start: run, end: line - 1, kind: "comment" })
			run = -1
		}
	}

	// Regions.
	const regions: number[] = []
	lines.forEach((line, number) => {
		if (regionStart.test(line)) regions.push(number)
		else if (regionEnd.test(line)) {
			const start = regions.pop()
			if (start !== undefined && number > start) {
				folds.push({ start, end: number, kind: "region" })
			}
		}
	})

	// Runs of imports.
	let first = -1
	let last = -1
	const codeLines = code.split(/\r?\n/)
	codeLines.forEach((line, number) => {
		if (/^\s*import\s/.test(line)) {
			if (first < 0) first = number
			last = number
		} else if (line.trim() !== "" && first >= 0) {
			if (last > first) folds.push({ start: first, end: last, kind: "imports" })
			first = -1
		}
	})
	if (first >= 0 && last > first) folds.push({ start: first, end: last, kind: "imports" })

	// Blocks: braces, parentheses and brackets that span lines.
	const open: { line: number; ch: string }[] = []
	const seen = new Set<number>()
	codeLines.forEach((line, number) => {
		for (const ch of line) {
			if (ch === "{" || ch === "(" || ch === "[") open.push({ line: number, ch })
			else if (ch === "}" || ch === ")" || ch === "]") {
				const start = open.pop()
				if (!start || start.line >= number) continue
				const closesLine = line.trimStart().startsWith(ch)
				const end = closesLine ? number - 1 : number
				if (end > start.line && !seen.has(start.line)) {
					seen.add(start.line)
					folds.push({ start: start.line, end })
				}
			}
		}
	})
	return folds.sort((a, b) => a.start - b.start || b.end - a.end)
}
