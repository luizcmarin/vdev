/** C interop in V sources: the files that `#include` and `#flag` name, and the
 * C header that declares a `fn C.name`. No `vscode` here.
 *
 * Only paths V itself pins down are checked: those that start with
 * `@VMODROOT`, `@VEXEROOT` or `@DIR`, and absolute ones. A relative
 * `#include "x.h"` is looked up by the C compiler along its `-I` folders, so
 * its absence proves nothing, and VDev says nothing about it.
 */

import * as fs from "node:fs"
import * as path from "node:path"

export interface CPathMention {
	/** Zero-based line, and the columns of the path on it (the end exclusive). */
	line: number
	start: number
	end: number
	/** As written. */
	written: string
	kind: "include" | "includeDir" | "libraryDir" | "file"
	/** Angle brackets: `#include <x.h>`. */
	system?: boolean
}

const flagFile = /\.(?:o|obj|a|lib|c|m|cpp|cc|so|dylib|dll|def|res|rc)$/i

/** The paths named by `#include` and `#flag` lines. `#flag` reads like a C
 * compiler's command line, after an optional system name: `#flag windows -I
 * @VMODROOT/c`. */
export function cPathMentions(source: string): CPathMention[] {
	const mentions: CPathMention[] = []
	const lines = source.split("\n")
	for (const [index, raw] of lines.entries()) {
		const line = raw.replace(/\r$/, "")
		const include =
			/^(\s*#\s*(?:include|preinclude|postinclude|insert)\s+)(["<])([^">]+)[">]/.exec(line)
		if (include) {
			const start = (include[1] as string).length + 1
			const written = include[3] as string
			mentions.push({
				line: index,
				start,
				end: start + written.length,
				written,
				kind: "include",
				system: include[2] === "<",
			})
			continue
		}
		const flag = /^(\s*#\s*flag\s+)(.*)$/.exec(line)
		if (!flag) continue
		const offset = (flag[1] as string).length
		const tokens = [...(flag[2] as string).matchAll(/"[^"]*"|\S+/g)]
		for (let i = 0; i < tokens.length; i++) {
			const token = tokens[i] as RegExpMatchArray
			const text = token[0]
			const at = offset + (token.index ?? 0)
			const unquote = (value: string) => value.replace(/^"(.*)"$/, "$1")
			const push = (written: string, start: number, kind: CPathMention["kind"]) => {
				if (written)
					mentions.push({
						line: index,
						start,
						end: start + written.length,
						written,
						kind,
					})
			}
			const option = /^-(I|L)(.*)$/.exec(text)
			if (option) {
				const kind = option[1] === "I" ? "includeDir" : "libraryDir"
				if (option[2]) {
					const quoted = (option[2] as string).startsWith('"')
					push(unquote(option[2] as string), at + 2 + (quoted ? 1 : 0), kind)
				} else if (tokens[i + 1]) {
					const next = tokens[i + 1] as RegExpMatchArray
					const quoted = next[0].startsWith('"')
					push(unquote(next[0]), offset + (next.index ?? 0) + (quoted ? 1 : 0), kind)
					i++
				}
				continue
			}
			if (text.startsWith("-")) continue
			const value = unquote(text)
			if (flagFile.test(value) && /[/\\]|^@/.test(value)) {
				push(value, at + (text.startsWith('"') ? 1 : 0), "file")
			}
		}
	}
	return mentions
}

export interface PathRoots {
	vmodRoot?: string
	vexeRoot?: string
}

/** A mention's path, when V pins it down; undefined for a relative path the
 * C compiler resolves (or for a root that is not known). */
export function pinnedPath(
	written: string,
	sourceDir: string,
	roots: PathRoots,
): string | undefined {
	const root = /^(@VMODROOT|@VEXEROOT|@DIR)(?=$|[/\\])/.exec(written)
	if (root) {
		const base =
			root[1] === "@VMODROOT"
				? roots.vmodRoot
				: root[1] === "@VEXEROOT"
					? roots.vexeRoot
					: sourceDir
		return base ? path.join(base, written.slice(root[0].length)) : undefined
	}
	if (path.isAbsolute(written) || /^[A-Za-z]:[/\\]/.test(written)) return written
	return undefined
}

export interface MissingCPath extends CPathMention {
	resolved: string
	message: string
}

/** The mentions whose pinned path does not exist. */
export function missingCPaths(
	source: string,
	sourceDir: string,
	roots: PathRoots,
	exists: (file: string) => boolean = fs.existsSync,
): MissingCPath[] {
	const missing: MissingCPath[] = []
	for (const mention of cPathMentions(source)) {
		if (mention.system) continue
		const resolved = pinnedPath(mention.written, sourceDir, roots)
		if (!resolved || /[$*?]/.test(mention.written) || exists(resolved)) continue
		const what = {
			include: "header",
			includeDir: "include folder",
			libraryDir: "library folder",
			file: "file",
		}[mention.kind]
		missing.push({ ...mention, resolved, message: `The ${what} ${resolved} does not exist.` })
	}
	return missing
}

/** The headers that the files of a module include, as paths that exist: pinned
 * ones directly, the others looked up in the `-I` folders of the same files
 * and in the module's folder. */
export function moduleHeaders(
	sources: readonly { dir: string; text: string }[],
	roots: PathRoots,
	exists: (file: string) => boolean = fs.existsSync,
): string[] {
	const headers: string[] = []
	const relative: string[] = []
	const includeDirs: string[] = []
	for (const { dir, text } of sources) {
		if (!includeDirs.includes(dir)) includeDirs.push(dir)
		for (const mention of cPathMentions(text)) {
			const pinned = pinnedPath(mention.written, dir, roots)
			if (mention.kind === "includeDir" && pinned) includeDirs.push(pinned)
			if (mention.kind !== "include") continue
			if (pinned) headers.push(pinned)
			else relative.push(mention.written)
		}
	}
	for (const name of relative) {
		for (const dir of includeDirs) {
			const candidate = path.join(dir, name)
			if (exists(candidate)) {
				headers.push(candidate)
				break
			}
		}
	}
	return [...new Set(headers)].filter((file) => exists(file))
}

/** The line in `header` that declares or defines the C function, macro or
 * type `name`, skipping comments. Undefined when it is not there. */
export function findCDeclaration(
	header: string,
	name: string,
): { line: number; character: number } | undefined {
	const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
	const patterns = [
		new RegExp(`\\b${escaped}\\s*\\(`),
		new RegExp(`#\\s*define\\s+${escaped}\\b`),
		new RegExp(`\\b(?:struct|union|enum)\\s+${escaped}\\b`),
		new RegExp(`\\btypedef\\b.*\\b${escaped}\\s*;`),
	]
	const lines = header.split("\n")
	let inComment = false
	for (const [index, raw] of lines.entries()) {
		let line = raw
		if (inComment) {
			const close = line.indexOf("*/")
			if (close < 0) continue
			line = " ".repeat(close + 2) + line.slice(close + 2)
			inComment = false
		}
		line = line.replace(/\/\*.*?\*\//g, (comment) => " ".repeat(comment.length))
		const open = line.indexOf("/*")
		if (open >= 0) {
			line = line.slice(0, open)
			inComment = true
		}
		line = line.replace(/\/\/.*$/, "")
		for (const pattern of patterns) {
			const match = pattern.exec(line)
			if (!match) continue
			// A call inside a function body is not a declaration: those start
			// indented and end with `;` without a type before the name.
			if (
				pattern === patterns[0] &&
				/^\s+/.test(line) &&
				!/^\s*(?:extern|static|inline)/.test(line)
			) {
				const before = line.slice(0, match.index).trim()
				if (!before || /[=(,]$|return$/.test(before)) continue
			}
			const character = line.indexOf(name, match.index)
			return { line: index, character: character < 0 ? match.index : character }
		}
	}
	return undefined
}

/** `C.name` at `character` of `line` (on `C.` or on the name). */
export function cNameAt(line: string, character: number): string | undefined {
	for (const match of line.matchAll(/\bC\.([A-Za-z_]\w*)/g)) {
		const start = match.index
		const end = start + match[0].length
		if (character >= start && character <= end) return match[1]
	}
	return undefined
}
