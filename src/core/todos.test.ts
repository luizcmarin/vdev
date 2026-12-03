import * as assert from "node:assert/strict"
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import { describe, it } from "node:test"
import { findTodos, markerPattern, scanTodos } from "./todos"

const found = (source: string, markers?: string[]) =>
	findTodos(source, markers).map((todo) => [todo.line, todo.character, todo.marker, todo.text])

describe("findTodos", () => {
	it("finds each marker after //", () => {
		assert.deepEqual(
			found(
				[
					"fn main() {",
					"\t// TODO: read the config",
					"\tx := 1 // FIXME overflow",
					"\t//NOTE- no space",
					"\t/// HACK: three slashes",
					"\t// XXX",
					"}",
				].join("\n"),
			),
			[
				[1, 4, "TODO", "read the config"],
				[2, 11, "FIXME", "overflow"],
				[3, 3, "NOTE", "no space"],
				[4, 5, "HACK", "three slashes"],
				[5, 4, "XXX", ""],
			],
		)
	})

	it("reads an owner in parentheses", () => {
		assert.deepEqual(found("// TODO(spytheman): remove"), [[0, 3, "TODO", "remove"]])
	})

	it("finds markers on each line of a block comment, nested ones too", () => {
		assert.deepEqual(
			found(
				[
					"/* TODO: first */",
					"/*",
					" * FIXME: second",
					"   NOTE third",
					" /* XXX: nested */",
					" */",
				].join("\n"),
			),
			[
				[0, 3, "TODO", "first"],
				[2, 3, "FIXME", "second"],
				[3, 3, "NOTE", "third"],
				[4, 4, "XXX", "nested"],
			],
		)
	})

	it("ignores markers in strings and URLs", () => {
		assert.deepEqual(
			found(
				[
					"s := '// TODO: not a comment'",
					't := "/* FIXME */"',
					"u := 'https://example.com/TODO'",
					"r := r'// HACK'",
					"v := '${x} // NOTE'",
				].join("\n"),
			),
			[],
		)
	})

	it("needs the marker first in the comment, and in capitals", () => {
		assert.deepEqual(
			found(
				[
					"// see the TODO list",
					"// todo: lower case",
					"// Note that this is prose",
					"// TODOS are plural",
				].join("\n"),
			),
			[],
		)
	})

	it("counts lines and columns with CRLF and wide characters", () => {
		assert.deepEqual(found("a := 'é'\r\n\t// TODO: fix\r\n"), [[1, 4, "TODO", "fix"]])
	})

	it("uses the markers it is given", () => {
		assert.deepEqual(found("// TODO: a\n// BUG: b", ["BUG"]), [[1, 3, "BUG", "b"]])
		assert.deepEqual(found("// TODO: a", []), [])
		assert.equal(markerPattern(["  "]), undefined)
	})
})

describe("scanTodos", () => {
	it("reads every V file under a folder, skipping hidden and build folders", async () => {
		const root = fs.mkdtempSync(path.join(os.tmpdir(), "vdev-todos-"))
		try {
			const write = (relative: string, text: string) => {
				const file = path.join(root, ...relative.split("/"))
				fs.mkdirSync(path.dirname(file), { recursive: true })
				fs.writeFileSync(file, text)
			}
			write("main.v", "// TODO: main\n")
			write("lib/a.v", "fn a() {} // FIXME: a\n")
			write("lib/clean.v", "fn clean() {}\n")
			write("script.vsh", "// NOTE: script\n")
			write("readme.md", "// TODO: not V\n")
			write(".git/x.v", "// TODO: hidden\n")
			write("node_modules/x.v", "// TODO: dependency\n")
			write("big.v", `// TODO: too big\n${"x".repeat(600 * 1024)}`)
			const result = await scanTodos(root)
			const files = [...result.keys()]
				.map((file) => path.relative(root, file).split(path.sep).join("/"))
				.sort()
			assert.deepEqual(files, ["lib/a.v", "main.v", "script.vsh"])
		} finally {
			fs.rmSync(root, { recursive: true, force: true })
		}
	})
})
