/** What a file is, for the hover over `$embed_file('...')`: its size and its
 * kind, told from its first bytes rather than its name. No `vscode` here. */

import * as fs from "node:fs"
import * as path from "node:path"

/** `$embed_file('x')` or `$tmpl('x')` around `character` of `line`: the call,
 * the path as written and where the string is. */
export function embeddedFileAt(
	line: string,
	character: number,
): { call: string; path: string; start: number; end: number } | undefined {
	const pattern = /(\$embed_file|\$tmpl)\s*\(\s*(['"])((?:(?!\2).)*)\2/g
	for (const match of line.matchAll(pattern)) {
		const start = match.index
		const end = start + match[0].length
		if (character >= start && character <= end) {
			return { call: match[1] as string, path: match[3] as string, start, end }
		}
	}
	return undefined
}

/** The path of an embedded file as V resolves it: `@VMODROOT`, `@VEXEROOT`
 * and `@DIR` first, then relative to the source file's folder. */
export function resolveEmbedded(
	written: string,
	sourceDir: string,
	roots: { vmodRoot?: string; vexeRoot?: string },
): string | undefined {
	const root = /^(@VMODROOT|@VEXEROOT|@DIR)(?=$|[/\\])/.exec(written)
	if (root) {
		const base =
			root[1] === "@VMODROOT"
				? (roots.vmodRoot ?? sourceDir)
				: root[1] === "@VEXEROOT"
					? roots.vexeRoot
					: sourceDir
		if (!base) return undefined
		return path.join(base, written.slice(root[0].length))
	}
	return path.resolve(sourceDir, written)
}

/** `1536` → `1.5 KiB`. */
export function formatBytes(size: number): string {
	if (size < 1024) return `${size} byte${size === 1 ? "" : "s"}`
	const units = ["KiB", "MiB", "GiB"]
	let value = size
	let unit = "bytes"
	for (const next of units) {
		if (value < 1024) break
		value /= 1024
		unit = next
	}
	return `${value.toFixed(value < 10 ? 1 : 0)} ${unit}`
}

const signatures: readonly [number[], string][] = [
	[[0x89, 0x50, 0x4e, 0x47], "PNG image"],
	[[0xff, 0xd8, 0xff], "JPEG image"],
	[[0x47, 0x49, 0x46, 0x38], "GIF image"],
	[[0x42, 0x4d], "BMP image"],
	[[0x00, 0x00, 0x01, 0x00], "Windows icon"],
	[[0x25, 0x50, 0x44, 0x46], "PDF document"],
	[[0x50, 0x4b, 0x03, 0x04], "ZIP archive"],
	[[0x1f, 0x8b], "gzip archive"],
	[[0x28, 0xb5, 0x2f, 0xfd], "Zstandard archive"],
	[[0x00, 0x61, 0x73, 0x6d], "WebAssembly module"],
	[[0x7f, 0x45, 0x4c, 0x46], "ELF executable"],
	[[0x4d, 0x5a], "Windows executable"],
	[[0x00, 0x01, 0x00, 0x00], "TrueType font"],
	[[0x4f, 0x54, 0x54, 0x4f], "OpenType font"],
	[[0x77, 0x4f, 0x46, 0x46], "WOFF font"],
	[[0x77, 0x4f, 0x46, 0x32], "WOFF2 font"],
	[[0x4f, 0x67, 0x67, 0x53], "Ogg audio"],
	[[0x49, 0x44, 0x33], "MP3 audio"],
	[[0x66, 0x4c, 0x61, 0x43], "FLAC audio"],
	[[0x53, 0x51, 0x4c, 0x69, 0x74, 0x65], "SQLite database"],
]

/** The kind of a file from its first bytes: a known signature, else text
 * (UTF-8 without NUL bytes) or binary data. */
export function fileKind(head: Uint8Array, name = ""): string {
	const starts = (bytes: number[]) => bytes.every((value, index) => head[index] === value)
	if (starts([0x52, 0x49, 0x46, 0x46]) && head.length >= 12) {
		const form = String.fromCharCode(...head.slice(8, 12))
		if (form === "WEBP") return "WebP image"
		if (form === "WAVE") return "WAV audio"
	}
	for (const [bytes, kind] of signatures) if (starts(bytes)) return kind
	if (head.includes(0)) return "binary data"
	let text: string
	try {
		text = new TextDecoder("utf-8", { fatal: true }).decode(head)
	} catch {
		// A multi-byte character cut at the end of the sample is still text.
		if (head.length < 4) return "binary data"
		try {
			text = new TextDecoder("utf-8", { fatal: true }).decode(head.slice(0, -3))
		} catch {
			return "binary data"
		}
	}
	const trimmed = text.trimStart()
	if (/^<svg[\s>]/i.test(trimmed) || (/^<\?xml/.test(trimmed) && /<svg[\s>]/i.test(text)))
		return "SVG image"
	if (/^<!doctype html|^<html[\s>]/i.test(trimmed)) return "HTML text"
	if (/^<\?xml/.test(trimmed)) return "XML text"
	const extension = path.extname(name).slice(1).toLowerCase()
	return extension ? `text (.${extension})` : "text"
}

export interface FileDescription {
	path: string
	exists: boolean
	size?: number
	kind?: string
	/** Lines, for text files. */
	lines?: number
	directory?: boolean
}

/** Size and kind of `file`, reading at most its first 64 KiB. */
export function describeFile(file: string): FileDescription {
	// Everything comes from the one file this handle opened.
	let handle: number
	try {
		handle = fs.openSync(file, "r")
	} catch (error) {
		// Windows refuses to open a folder; elsewhere it opens and fstat says so.
		const code = (error as NodeJS.ErrnoException).code
		if (code === "EISDIR" || code === "EPERM" || code === "EACCES") {
			try {
				if (fs.statSync(file).isDirectory())
					return { path: file, exists: true, directory: true }
			} catch {
				// Gone meanwhile.
			}
		}
		return { path: file, exists: code !== "ENOENT" && code !== "ENOTDIR" }
	}
	let stat: fs.Stats
	let head: Uint8Array
	try {
		stat = fs.fstatSync(handle)
		if (stat.isDirectory()) return { path: file, exists: true, directory: true }
		const buffer = new Uint8Array(Math.min(stat.size, 64 * 1024))
		try {
			head = buffer.subarray(0, fs.readSync(handle, buffer, 0, buffer.length, 0))
		} catch {
			return { path: file, exists: true, size: stat.size }
		}
	} finally {
		fs.closeSync(handle)
	}
	const sample = head.length
	const kind = stat.size === 0 ? "empty file" : fileKind(head, file)
	const description: FileDescription = { path: file, exists: true, size: stat.size, kind }
	if (kind.startsWith("text") && stat.size === sample) {
		const text = Buffer.from(head).toString("utf8")
		description.lines =
			text.length === 0 ? 0 : text.split("\n").length - (text.endsWith("\n") ? 1 : 0)
	}
	return description
}

/** The hover text for an embedded file. */
export function embeddedFileMarkdown(call: string, written: string, file: FileDescription): string {
	if (!file.exists) return `**${call}**: \`${written}\` was not found at \`${file.path}\`.`
	if (file.directory) return `**${call}**: \`${file.path}\` is a folder, not a file.`
	const parts = [file.kind ?? "file"]
	if (file.size !== undefined) {
		parts.push(
			file.size < 1024
				? formatBytes(file.size)
				: `${formatBytes(file.size)} (${file.size.toLocaleString("en-US")} bytes)`,
		)
	}
	if (file.lines !== undefined) parts.push(`${file.lines} line${file.lines === 1 ? "" : "s"}`)
	return `**${call}**: ${parts.join(" · ")}\n\n\`${file.path}\``
}
