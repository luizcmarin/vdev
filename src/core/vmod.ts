/** Reading `v.mod`, the manifest of a V module. No `vscode` here.
 *
 * A `v.mod` is a V struct literal:
 *
 *     Module {
 *         name: 'ved'
 *         version: '0.0.4'
 *         dependencies: ['vsl', 'https://github.com/x/y@v1.2.0']
 *     }
 *
 * It is read as text, without running V, so the Project view can show it the
 * moment the folder opens and keep showing it while the file is half edited.
 */

export interface VMod {
	name: string
	version: string
	description: string
	license: string
	author: string
	repoUrl: string
	/** As written: a registered name, `author.name`, or a git URL, each with
	 * an optional `@version`. */
	dependencies: string[]
	/** Every `key: value` found, strings as their text, arrays joined by `, `. */
	fields: Record<string, string>
}

function unquote(literal: string): string {
	const body = literal.slice(1, -1)
	return body.replace(/\\(.)/g, "$1")
}

const stringPattern = String.raw`'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"`

/** Reads a `v.mod`. Undefined when the text is not a `Module { ... }`. */
export function parseVMod(text: string): VMod | undefined {
	// Comments out, strings kept: a `//` inside a URL is not a comment.
	const code = text.replace(new RegExp(`(${stringPattern})|//[^\\n]*`, "g"), (match, string) =>
		string ? match : "",
	)
	if (!/^\s*Module\s*\{/.test(code)) return undefined
	const fields: Record<string, string> = {}
	const lists: Record<string, string[]> = {}
	const field = new RegExp(`(\\w+)\\s*:\\s*(${stringPattern}|\\[[^\\]]*\\])`, "g")
	for (const match of code.matchAll(field)) {
		const key = match[1] as string
		const value = match[2] as string
		if (value.startsWith("[")) {
			const items = [...value.matchAll(new RegExp(stringPattern, "g"))].map((item) =>
				unquote(item[0]),
			)
			lists[key] = items
			fields[key] = items.join(", ")
		} else {
			fields[key] = unquote(value)
		}
	}
	return {
		name: fields.name ?? "",
		version: fields.version ?? "",
		description: fields.description ?? "",
		license: fields.license ?? "",
		author: fields.author ?? "",
		repoUrl: fields.repo_url ?? "",
		dependencies: (lists.dependencies ?? []).filter((dependency) => dependency.trim() !== ""),
		fields,
	}
}

export interface Dependency {
	/** As written in `v.mod`. */
	spec: string
	/** Without the version: what `v install`, `v update` and `v why` take. */
	name: string
	/** After `@`, if any. */
	version?: string
	/** Written as a git URL rather than a registered name. */
	url: boolean
	/** Folders it may be installed in, relative to a module root, each a list
	 * of path parts: `author.name` lives in `author/name`. */
	folders: string[][]
}

/** VPM's folder name for a module: lower case, `-` as `_`. */
export function normalizeModuleFolder(name: string): string {
	return name.replace(/-/g, "_").toLowerCase()
}

/** Splits a dependency of `v.mod` into what VPM takes and where it lands. */
export function parseDependency(spec: string): Dependency {
	const trimmed = spec.trim()
	let name = trimmed
	let version: string | undefined
	const at = trimmed.lastIndexOf("@")
	// `git@host:owner/repo` has an `@` that is not a version.
	if (at > 0 && !/[/:]/.test(trimmed.slice(at + 1)) && trimmed.slice(at + 1) !== "") {
		name = trimmed.slice(0, at)
		version = trimmed.slice(at + 1)
	}
	const url = /^[a-z][\w+.-]*:\/\//i.test(name) || /^[\w.-]+@[\w.-]+:/.test(name)
	let folders: string[][]
	if (url) {
		const parts = name
			.replace(/[?#].*$/, "")
			.replace(/\/+$/, "")
			.split(/[/:]/)
			.filter(Boolean)
		const repo = normalizeModuleFolder((parts.pop() ?? "").replace(/\.git$/, ""))
		const owner = normalizeModuleFolder(parts.pop() ?? "")
		folders = owner ? [[repo], [owner, repo]] : [[repo]]
	} else {
		folders = [name.split(".").filter(Boolean).map(normalizeModuleFolder)]
	}
	return version === undefined
		? { spec, name, url, folders }
		: { spec, name, version, url, folders }
}
