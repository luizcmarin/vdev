/** TODO, FIXME, HACK, NOTE and XXX in V comments. No `vscode` here.
 *
 * Two rules keep the list worth reading:
 *
 *  - A marker counts only inside a comment, as the first word of it (or of a
 *    line of a block comment). The word in a string, a URL, or in the middle
 *    of a sentence ("see the TODO list") is not a task.
 *  - Case matters: `TODO` is a marker, "todo" is a word. A case-insensitive
 *    search turns every "Note that..." into a task nobody wrote.
 */

import * as fs from "node:fs"
import { listVFiles } from "./projectFiles"
import { sanitize } from "./vSource"

export const defaultMarkers: readonly string[] = ["TODO", "FIXME", "HACK", "NOTE", "XXX"]

export interface Todo {
	/** Zero-based, as editors count. */
	line: number
	/** UTF-16 column of the marker. */
	character: number
	/** As written, e.g. `TODO`. */
	marker: string
	/** What follows the marker, without `:`, `(owner)` or a closing `*\/`. */
	text: string
}

function escape(text: string): string {
	return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

/** Matches a comment line (its opener already removed): spaces, the marker,
 * an optional `(owner)`, an optional `:` or `-`, then the text. */
export function markerPattern(markers: readonly string[]): RegExp | undefined {
	const words = markers.map((marker) => marker.trim()).filter(Boolean)
	if (words.length === 0) return undefined
	return new RegExp(`^(\\s*)(${words.map(escape).join("|")})\\b(?:\\([^)]*\\))?[:-]?\\s*(.*)$`)
}

/** The markers in the comments of a V source. */
export function findTodos(source: string, markers: readonly string[] = defaultMarkers): Todo[] {
	const pattern = markerPattern(markers)
	if (!pattern) return []
	// Most files have no marker at all: skip reading their comments.
	if (!markers.some((marker) => marker.trim() && source.includes(marker.trim()))) return []
	const comments: { start: number; end: number; block: boolean }[] = []
	sanitize(source, (start, end, block) => comments.push({ start, end, block }))
	if (comments.length === 0) return []
	const lineStarts = [0]
	for (let i = 0; i < source.length; i++) if (source[i] === "\n") lineStarts.push(i + 1)
	const lineOf = (offset: number) => {
		let low = 0
		let high = lineStarts.length - 1
		while (low < high) {
			const mid = (low + high + 1) >> 1
			if ((lineStarts[mid] as number) <= offset) low = mid
			else high = mid - 1
		}
		return low
	}
	const todos: Todo[] = []
	for (const comment of comments) {
		const text = source.slice(comment.start, comment.end)
		let offset = comment.start
		for (const [index, raw] of text.split("\n").entries()) {
			const lineOffset = offset
			offset += raw.length + 1
			let body = raw.replace(/\r$/, "")
			let skipped: number
			if (!comment.block) {
				skipped = /^\/\/+/.exec(body)?.[0].length ?? 0
			} else if (index === 0) {
				skipped = /^\/\*+/.exec(body)?.[0].length ?? 0
			} else {
				// A continuation line: indentation, then a leading `*` or the
				// opener of a nested block comment.
				skipped = /^\s*(?:\/\*+|\*(?!\/))?/.exec(body)?.[0].length ?? 0
			}
			body = body.slice(skipped)
			if (comment.block) body = body.replace(/\s*\*+\/\s*$/, "")
			const match = pattern.exec(body)
			if (!match) continue
			const character = lineOffset + skipped + (match[1] as string).length
			const line = lineOf(character)
			todos.push({
				line,
				character: character - (lineStarts[line] as number),
				marker: match[2] as string,
				text: (match[3] as string).trim(),
			})
		}
	}
	return todos
}

export interface TodoScanOptions {
	markers?: readonly string[]
	/** Files read at most. */
	maxFiles?: number
	/** Larger files are skipped: generated code hides in size. */
	maxBytes?: number
	/** Asked between files; true stops the scan. */
	cancelled?: () => boolean
}

/** Every marker under `root`, by file. Yields to the event loop as it goes,
 * so a large tree (a checkout of `vlang/v` has thousands of files) never
 * freezes the editor. Unreadable files are skipped without a word. */
export async function scanTodos(
	root: string,
	options: TodoScanOptions = {},
): Promise<Map<string, Todo[]>> {
	const maxBytes = options.maxBytes ?? 512 * 1024
	const found = new Map<string, Todo[]>()
	const files = listVFiles(root, options.maxFiles ?? 20_000)
	for (const [index, file] of files.entries()) {
		if (options.cancelled?.()) break
		if (index % 50 === 49) await new Promise((resolve) => setImmediate(resolve))
		const todos = await todosInFile(file, options.markers, maxBytes)
		if (todos.length > 0) found.set(file, todos)
	}
	return found
}

/** The markers of one file; none when it cannot be read or is too large. */
export async function todosInFile(
	file: string,
	markers: readonly string[] = defaultMarkers,
	maxBytes = 512 * 1024,
): Promise<Todo[]> {
	try {
		// One handle for the size and the text, so both are of the same file.
		const handle = await fs.promises.open(file, "r")
		try {
			const stat = await handle.stat()
			if (!stat.isFile() || stat.size > maxBytes) return []
			return findTodos(await handle.readFile("utf8"), markers)
		} finally {
			await handle.close()
		}
	} catch {
		return []
	}
}
