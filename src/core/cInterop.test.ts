import * as assert from "node:assert/strict"
import * as path from "node:path"
import { describe, it } from "node:test"
import {
	cNameAt,
	cPathMentions,
	findCDeclaration,
	missingCPaths,
	moduleHeaders,
	pinnedPath,
} from "./cInterop"

describe("cPathMentions", () => {
	it("reads #include and the paths of #flag, with their columns", () => {
		const source = [
			'#include "@VMODROOT/c/lib.h"',
			"#include <stdio.h>",
			"#flag windows -I @VMODROOT/c -L@VEXEROOT/thirdparty/lib -lfoo -DX=1",
			'#flag "@DIR/obj/x.o" -O2 libz.a',
		].join("\n")
		const mentions = cPathMentions(source)
		assert.deepEqual(
			mentions.map(({ line, written, kind, system }) => [
				line,
				written,
				kind,
				system ?? false,
			]),
			[
				[0, "@VMODROOT/c/lib.h", "include", false],
				[1, "stdio.h", "include", true],
				[2, "@VMODROOT/c", "includeDir", false],
				[2, "@VEXEROOT/thirdparty/lib", "libraryDir", false],
				[3, "@DIR/obj/x.o", "file", false],
			],
		)
		const lines = source.split("\n")
		for (const mention of mentions) {
			assert.equal(lines[mention.line]?.slice(mention.start, mention.end), mention.written)
		}
	})
})

describe("pinnedPath and missingCPaths", () => {
	const dir = path.resolve("/p/src")
	const roots = { vmodRoot: path.resolve("/p") }
	it("pins only rooted and absolute paths", () => {
		assert.equal(pinnedPath("@DIR/a.h", dir, roots), path.join(dir, "a.h"))
		assert.equal(pinnedPath("@VMODROOT/c", dir, roots), path.join(path.resolve("/p"), "c"))
		assert.equal(pinnedPath("a.h", dir, roots), undefined)
		assert.equal(pinnedPath("@VEXEROOT/a.h", dir, roots), undefined)
	})
	it("reports the pinned paths that do not exist", () => {
		const source =
			'#include "@VMODROOT/c/lib.h"\n#include "local.h"\n#include <stdio.h>\n#flag -I @VMODROOT/c\n'
		const there = path.join(path.resolve("/p"), "c")
		const missing = missingCPaths(source, dir, roots, (file) => file === there)
		assert.deepEqual(
			missing.map((item) => [item.line, item.kind]),
			[[0, "include"]],
		)
		assert.match(missing[0]?.message ?? "", /header .*lib\.h does not exist/)
	})
})

describe("moduleHeaders and findCDeclaration", () => {
	it("finds headers along the -I folders, then the declaration in them", () => {
		const root = path.resolve("/m")
		const cDir = path.join(root, "c")
		const files = new Set([path.join(cDir, "lib.h"), path.join(cDir, "extra.h")])
		const headers = moduleHeaders(
			[
				{
					dir: root,
					text: '#flag -I @VMODROOT/c\n#include "lib.h"\n#include "@VMODROOT/c/extra.h"\n',
				},
			],
			{ vmodRoot: root },
			(file) => files.has(file),
		)
		assert.deepEqual(headers.sort(), [...files].sort())

		const header = [
			"/* int add(int a, int b); old */",
			"#define LIMIT 10",
			"static inline int helper(void) {",
			"\treturn add(1, 2);",
			"}",
			"int add(int a, int b);",
			"typedef struct Point Point;",
		].join("\n")
		assert.deepEqual(findCDeclaration(header, "add"), { line: 5, character: 4 })
		assert.deepEqual(findCDeclaration(header, "LIMIT"), { line: 1, character: 8 })
		assert.equal(findCDeclaration(header, "Point")?.line, 6)
		assert.equal(findCDeclaration(header, "nothing"), undefined)
	})
	it("reads C.name at the cursor", () => {
		assert.equal(cNameAt("x := C.add(1, 2)", 7), "add")
		assert.equal(cNameAt("x := C.add(1, 2)", 1), undefined)
	})
})
