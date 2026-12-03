/** File names inside V strings that name a file.
 *
 * Paths are offered only where a string is a path: the argument of
 * `$embed_file` or `$tmpl`, a `#include` or `#flag`, a file function of `os`,
 * an image loader, or a string that already reads as a path (`./`, `../`, `~/`,
 * `@VMODROOT/`). Elsewhere a string is text, and listing a folder there is
 * noise. No `vscode` here.
 */

import * as fs from "node:fs"
import * as path from "node:path"
import { openCall, sanitize, stringOpenedBefore } from "./vSource"

/** Directives whose arguments are files: `#include "x.h"`, `#flag -I @VMODROOT/c`. */
const directive = /^\s*#\s*(?:include|preinclude|postinclude|insert|flag)\b/

/** Compile-time calls that read a file next to the source. */
const compileTimeCalls = new Set(["$embed_file", "$tmpl"])

/** `os` functions whose string arguments are paths. */
const osPathFunctions = new Set([
	"abs_path",
	"chdir",
	"chmod",
	"cp",
	"cp_all",
	"create",
	"exists",
	"file_last_mod_unix",
	"file_size",
	"is_dir",
	"is_dir_empty",
	"is_executable",
	"is_file",
	"is_link",
	"is_readable",
	"is_writable",
	"ls",
	"mkdir",
	"mkdir_all",
	"mv",
	"mv_by_cp",
	"open",
	"open_append",
	"open_file",
	"read_bytes",
	"read_file",
	"read_lines",
	"real_path",
	"resource_abs_path",
	"rm",
	"rmdir",
	"rmdir_all",
	"walk",
	"walk_ext",
	"write_bytes",
	"write_file",
	"write_lines",
])

/** Calls outside `os` that load a file, by their last name (`gg`, `stbi`). */
const otherPathCalls = new Set(["create_image", "load_from_file"])

/** A string that already reads as a path wherever it is. A bare `/` does not:
 * in V it is as often a route (`@['/index']`) as the filesystem root. */
const pathLike = /^(?:\.{1,2}[/\\]|~[/\\]|@VMODROOT(?:[/\\]|$)|@VEXEROOT(?:[/\\]|$))/

/** The name called by the innermost open call around `offset`, when the string
 * opening at `offset` is one of its arguments on its own, not part of an
 * expression such as `dir + '/x'`. */
function directCallee(source: string, offset: number): string | undefined {
	const call = openCall(source, offset)
	if (!call) return undefined
	const between = sanitize(source.slice(call.openOffset + 1, offset))
	for (let i = between.length - 1; i >= 0; i--) {
		const ch = between[i] as string
		if (ch === ",") break
		if (!/\s/.test(ch)) return undefined
	}
	return /(\$?[A-Za-z_][\w.]*)\s*$/.exec(source.slice(0, call.openOffset))?.[1]
}

/** The path typed so far when `offset` is inside a V string that names a file,
 * or undefined for any other string and for code. */
export function vStringPathAt(source: string, offset: number): string | undefined {
	const lineStart = source.lastIndexOf("\n", offset - 1) + 1
	const line = source.slice(lineStart, offset)
	const quote = stringOpenedBefore(line, line.length)
	if (directive.test(line)) {
		if (quote !== undefined) return line.slice(quote + 1)
		const token = /(?:^|\s)([^\s"'<>]*)$/.exec(line)?.[1] ?? ""
		return pathLike.test(token) ? token : undefined
	}
	if (quote === undefined) return undefined
	const typed = line.slice(quote + 1)
	if (typed.includes("${")) return undefined
	const callee = directCallee(source, lineStart + quote)
	if (callee) {
		const last = callee.slice(callee.lastIndexOf(".") + 1)
		if (compileTimeCalls.has(callee)) return typed
		if (callee.startsWith("os.") && osPathFunctions.has(last)) return typed
		if (otherPathCalls.has(last)) return typed
	}
	return pathLike.test(typed) ? typed : undefined
}

export interface PathRoots {
	/** The folder of the nearest `v.mod`, for `@VMODROOT`. */
	vmodRoot?: string
	/** The folder of the `v` executable, for `@VEXEROOT`. */
	vexeRoot?: string
	home: string
}

/** The folder to list and the name typed so far in it. Relative paths start
 * at the file's folder: that is where `$embed_file` and `#include` look, and
 * where Run runs the program. */
export function resolveVPath(
	typed: string,
	documentDir: string,
	roots: PathRoots,
): { dir: string; partial: string } | undefined {
	let expanded = typed
	const root = /^(@VMODROOT|@VEXEROOT|~)(?=$|[/\\])/.exec(expanded)
	if (root) {
		const base =
			root[1] === "@VMODROOT"
				? (roots.vmodRoot ?? documentDir)
				: root[1] === "@VEXEROOT"
					? roots.vexeRoot
					: roots.home
		if (!base) return undefined
		expanded = base + expanded.slice(root[0].length)
	}
	const slash = Math.max(expanded.lastIndexOf("/"), expanded.lastIndexOf("\\"))
	return {
		dir: path.resolve(documentDir, expanded.slice(0, slash + 1) || "."),
		partial: expanded.slice(slash + 1),
	}
}

/** The folder of the nearest `v.mod` at or above `dir`, if there is one. */
export function findVmodRoot(
	dir: string,
	exists: (file: string) => boolean = fs.existsSync,
): string | undefined {
	for (let current = path.resolve(dir); ;) {
		if (exists(path.join(current, "v.mod"))) return current
		const parent = path.dirname(current)
		if (parent === current) return undefined
		current = parent
	}
}

export interface PathEntry {
	name: string
	directory: boolean
}

/** The entries of `dir` whose names start with `partial` (any case), folders
 * first, each group alphabetical. Hidden entries only when `partial` starts
 * with a dot. A folder that cannot be read has no entries. */
export function pathEntries(dir: string, partial: string): PathEntry[] {
	let entries: fs.Dirent[]
	try {
		entries = fs.readdirSync(dir, { withFileTypes: true })
	} catch {
		return []
	}
	const wanted = partial.toLowerCase()
	const showHidden = partial.startsWith(".")
	return entries
		.filter((entry) => showHidden || !entry.name.startsWith("."))
		.filter((entry) => entry.name.toLowerCase().startsWith(wanted))
		.map((entry) => {
			let directory = entry.isDirectory()
			if (entry.isSymbolicLink()) {
				try {
					directory = fs.statSync(path.join(dir, entry.name)).isDirectory()
				} catch {
					directory = false
				}
			}
			return { name: entry.name, directory }
		})
		.sort((a, b) =>
			a.directory === b.directory ? a.name.localeCompare(b.name) : a.directory ? -1 : 1,
		)
}
