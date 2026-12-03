/** Reading LCOV reports, the format `v cover --lcov` writes. No `vscode` here.
 *
 * Only the records VS Code's coverage view can show are read: `SF` (the
 * file), `DA` (line, hits), `FN`/`FNDA` (functions and their hits) and
 * `BRDA` (branches).
 */

import * as path from "node:path"

export interface LineHits {
	/** Zero-based. */
	line: number
	hits: number
}

export interface FunctionHits {
	name: string
	/** Zero-based line of the declaration. */
	line: number
	hits: number
}

export interface FileCoverageData {
	file: string
	lines: LineHits[]
	functions: FunctionHits[]
}

export function parseLcov(text: string): FileCoverageData[] {
	const files: FileCoverageData[] = []
	let current: FileCoverageData | undefined
	let functionLines = new Map<string, number>()
	for (const raw of text.split(/\r?\n/)) {
		const line = raw.trim()
		const colon = line.indexOf(":")
		const tag = colon < 0 ? line : line.slice(0, colon)
		const value = colon < 0 ? "" : line.slice(colon + 1)
		if (tag === "SF") {
			current = { file: value, lines: [], functions: [] }
			functionLines = new Map()
			files.push(current)
		} else if (tag === "end_of_record") {
			current = undefined
		} else if (!current) {
			continue
		} else if (tag === "DA") {
			const [lineNumber, hits] = value.split(",")
			const number = Number(lineNumber)
			if (Number.isInteger(number) && number > 0) {
				current.lines.push({ line: number - 1, hits: Number(hits) || 0 })
			}
		} else if (tag === "FN") {
			const comma = value.indexOf(",")
			const number = Number(value.slice(0, comma))
			const name = value.slice(comma + 1)
			if (comma > 0 && Number.isInteger(number) && number > 0) {
				functionLines.set(name, number - 1)
				current.functions.push({ name, line: number - 1, hits: 0 })
			}
		} else if (tag === "FNDA") {
			const comma = value.indexOf(",")
			const hits = Number(value.slice(0, comma)) || 0
			const name = value.slice(comma + 1)
			const known = current.functions.find((fn) => fn.name === name)
			if (known) known.hits = hits
			else if (functionLines.has(name)) {
				current.functions.push({ name, line: functionLines.get(name) as number, hits })
			}
		}
	}
	return files
}

/** The same file covered by several runs (two coverage folders, or a file
 * listed twice) becomes one entry with the hits added up. */
export function mergeCoverage(
	entries: readonly FileCoverageData[],
	key: (file: string) => string = (file) => path.resolve(file),
): FileCoverageData[] {
	const merged = new Map<string, FileCoverageData>()
	for (const entry of entries) {
		const id = key(entry.file)
		let target = merged.get(id)
		if (!target) {
			target = { file: entry.file, lines: [], functions: [] }
			merged.set(id, target)
		}
		for (const hit of entry.lines) {
			const known = target.lines.find((line) => line.line === hit.line)
			if (known) known.hits += hit.hits
			else target.lines.push({ ...hit })
		}
		for (const fn of entry.functions) {
			const known = target.functions.find((other) => other.name === fn.name)
			if (known) known.hits += fn.hits
			else target.functions.push({ ...fn })
		}
	}
	for (const entry of merged.values()) entry.lines.sort((a, b) => a.line - b.line)
	return [...merged.values()]
}
