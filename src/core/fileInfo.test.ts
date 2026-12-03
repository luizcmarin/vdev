import * as assert from "node:assert/strict"
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import { describe, it } from "node:test"
import {
	describeFile,
	embeddedFileAt,
	embeddedFileMarkdown,
	fileKind,
	formatBytes,
	resolveEmbedded,
} from "./fileInfo"

describe("embeddedFileAt", () => {
	it("finds the call around the cursor", () => {
		const line = "logo := $embed_file('assets/logo.png', .zlib)"
		assert.deepEqual(embeddedFileAt(line, 25), {
			call: "$embed_file",
			path: "assets/logo.png",
			start: 8,
			end: 37,
		})
		assert.equal(embeddedFileAt(line, 2), undefined)
		assert.equal(embeddedFileAt("$tmpl('index.html')", 3)?.path, "index.html")
	})
})

describe("resolveEmbedded", () => {
	it("resolves the compile-time roots, then the source folder", () => {
		const src = path.resolve("/p/src")
		assert.equal(resolveEmbedded("a.txt", src, {}), path.join(src, "a.txt"))
		assert.equal(resolveEmbedded("@DIR/a.txt", src, {}), path.join(src, "a.txt"))
		assert.equal(
			resolveEmbedded("@VMODROOT/x/a.txt", src, { vmodRoot: path.resolve("/p") }),
			path.join(path.resolve("/p"), "x", "a.txt"),
		)
		assert.equal(resolveEmbedded("@VEXEROOT/a", src, {}), undefined)
	})
})

describe("fileKind and formatBytes", () => {
	it("tells kinds from the first bytes", () => {
		assert.equal(fileKind(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10])), "PNG image")
		assert.equal(fileKind(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 ")), "WebP image")
		assert.equal(fileKind(new TextEncoder().encode("<svg xmlns='x'/>")), "SVG image")
		assert.equal(fileKind(new TextEncoder().encode("hello"), "a.md"), "text (.md)")
		assert.equal(fileKind(new Uint8Array([1, 0, 2])), "binary data")
	})
	it("writes sizes for people", () => {
		assert.equal(formatBytes(1), "1 byte")
		assert.equal(formatBytes(1536), "1.5 KiB")
		assert.equal(formatBytes(3 * 1024 * 1024), "3.0 MiB")
	})
})

describe("describeFile", () => {
	it("reads size, kind and lines; says when the file is missing", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vdev-file-"))
		try {
			const file = path.join(dir, "a.txt")
			fs.writeFileSync(file, "one\ntwo\n")
			const description = describeFile(file)
			assert.deepEqual(description, {
				path: file,
				exists: true,
				size: 8,
				kind: "text (.txt)",
				lines: 2,
			})
			assert.match(
				embeddedFileMarkdown("$embed_file", "a.txt", description),
				/8 bytes · 2 lines/,
			)
			const missing = describeFile(path.join(dir, "none"))
			assert.equal(missing.exists, false)
			assert.match(embeddedFileMarkdown("$embed_file", "none", missing), /was not found/)
		} finally {
			fs.rmSync(dir, { recursive: true, force: true })
		}
	})
})
