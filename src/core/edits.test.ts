import * as assert from "node:assert/strict"
import { describe, it } from "node:test"
import { defaultValue, fillStruct, organizeImports, structLiteralAt, type TextEdit } from "./edits"
import { describeNumber, numberAt } from "./numbers"
import { foldingRanges } from "./folding"
import { identifiersAround, positionAt } from "./engine"
import { launchCommand } from "./runner"

function apply(source: string, edit: TextEdit | undefined): string {
	assert.ok(edit, "an edit")
	return source.slice(0, edit.start) + edit.text + source.slice(edit.end)
}

/** The literal at the `|` marker. */
function literalAt(source: string) {
	const offset = source.indexOf("|")
	const text = source.slice(0, offset) + source.slice(offset + 1)
	return { text, literal: structLiteralAt(text, offset) }
}

const point = [
	{ name: "x", type: "int" },
	{ name: "y", type: "f64" },
	{ name: "label", type: "string" },
]

describe("structLiteralAt", () => {
	it("finds the literal around the cursor, with the fields it names", () => {
		const { literal } = literalAt("p := gg.Point{x: 1, |}")
		assert.equal(literal?.type, "gg.Point")
		assert.deepEqual(literal?.named, ["x"])
		assert.equal(literal?.positional, false)
	})

	it("sees positional values and nested literals", () => {
		assert.equal(literalAt("p := Point{1, |2}").literal?.positional, true)
		assert.equal(literalAt("l := Line{a: Point{|}}").literal?.type, "Point")
		assert.deepEqual(literalAt("l := Line{a: Point{}, |}").literal?.named, ["a"])
	})

	it("is not fooled by declarations, bodies and control flow", () => {
		assert.equal(literalAt("struct Point {|\n}").literal, undefined)
		assert.equal(literalAt("fn f() Point {|\n}").literal, undefined)
		assert.equal(literalAt("if ok {|\n}").literal, undefined)
	})
})

describe("fillStruct", () => {
	it("fills an empty literal over several lines", () => {
		const { text, literal } = literalAt("\tp := Point{|}")
		assert.ok(literal)
		assert.equal(
			apply(text, fillStruct(text, literal, point)),
			"\tp := Point{\n\t\tx: 0\n\t\ty: 0.0\n\t\tlabel: ''\n\t}",
		)
	})

	it("adds only the missing fields, in the literal's own style", () => {
		const one = literalAt("p := Point{x: 1|}")
		assert.ok(one.literal)
		assert.equal(
			apply(one.text, fillStruct(one.text, one.literal, point)),
			"p := Point{x: 1, y: 0.0, label: ''}",
		)
		const many = literalAt("p := Point{\n\tx: 1|\n}")
		assert.ok(many.literal)
		assert.equal(
			apply(many.text, fillStruct(many.text, many.literal, point)),
			"p := Point{\n\tx: 1\n\ty: 0.0\n\tlabel: ''\n}",
		)
	})

	it("has nothing to do for positional or complete literals", () => {
		const positional = literalAt("p := Point{1, 2|}")
		assert.ok(positional.literal)
		assert.equal(fillStruct(positional.text, positional.literal, point), undefined)
		const full = literalAt("p := Point{x: 1, y: 2, label: ''|}")
		assert.ok(full.literal)
		assert.equal(fillStruct(full.text, full.literal, point), undefined)
	})

	it("starts each type with a value V accepts", () => {
		assert.equal(defaultValue("u8"), "0")
		assert.equal(defaultValue("bool"), "false")
		assert.equal(defaultValue("[]string"), "[]string{}")
		assert.equal(defaultValue("map[string]int"), "map[string]int{}")
		assert.equal(defaultValue("?int"), "none")
		assert.equal(defaultValue("&Node"), "unsafe { nil }")
		assert.equal(defaultValue("gg.Color"), "gg.Color{}")
	})
})

describe("organizeImports", () => {
	it("sorts, removes duplicates and unused modules", () => {
		const source =
			"module main\n\nimport os\nimport strings\nimport arrays\nimport os\n\nfn main() {}\n"
		assert.equal(
			apply(source, organizeImports(source, ["strings"])),
			"module main\n\nimport arrays\nimport os\n\nfn main() {}\n",
		)
	})

	it("keeps aliases and CRLF line breaks", () => {
		const source = "import x.json2 as json\r\nimport math\r\n\r\nfn main() {}\r\n"
		assert.equal(
			apply(source, organizeImports(source)),
			"import math\r\nimport x.json2 as json\r\n\r\nfn main() {}\r\n",
		)
		assert.equal(apply(source, organizeImports(source, ["json", "math"])), "fn main() {}\r\n")
	})

	it("leaves sorted imports and split blocks alone", () => {
		assert.equal(organizeImports("import a\nimport b\n"), undefined)
		assert.equal(organizeImports("import b\nconst x = 1\nimport a\n"), undefined)
	})
})

describe("numbers", () => {
	it("reads integer literals in any base", () => {
		assert.equal(numberAt("x := 0xFF", 7)?.value, 255n)
		assert.equal(numberAt("x := 0b1010_0000", 6)?.value, 160n)
		assert.equal(numberAt("x := 0o17", 6)?.value, 15n)
		assert.equal(numberAt("x := 1_000", 6)?.value, 1000n)
	})

	it("ignores floats and digits in names", () => {
		assert.equal(numberAt("x := 1.5", 5), undefined)
		assert.equal(numberAt("x := 1e3", 5), undefined)
		assert.equal(numberAt("v2 := 1", 1), undefined)
	})

	it("describes the value in the other bases", () => {
		const hex = numberAt("0xFF", 1)
		assert.ok(hex)
		assert.equal(
			describeNumber(hex),
			"Decimal: `255`  \nOctal: `0o377`  \nBinary: `0b1111_1111`",
		)
	})
})

describe("foldingRanges", () => {
	it("folds blocks, imports, comments and regions", () => {
		const source = [
			"import os", // 0
			"import math", // 1
			"", // 2
			"// One.", // 3
			"// Two.", // 4
			"fn main() {", // 5
			"\tx := [", // 6
			"\t\t1,", // 7
			"\t]", // 8
			"\t/* a", // 9
			"\t   b */", // 10
			"}", // 11
			"// region setup", // 12
			"const a = 1", // 13
			"// endregion", // 14
		].join("\n")
		assert.deepEqual(foldingRanges(source), [
			{ start: 0, end: 1, kind: "imports" },
			{ start: 3, end: 4, kind: "comment" },
			{ start: 5, end: 10 },
			{ start: 6, end: 7 },
			{ start: 9, end: 10, kind: "comment" },
			{ start: 12, end: 14, kind: "region" },
		])
	})

	it("does not fold braces inside strings", () => {
		assert.deepEqual(foldingRanges("x := '{\n'\ny := 1"), [])
	})
})

describe("engine helpers", () => {
	it("lists identifiers nearest to a line first, keywords left out", () => {
		const text = "fn main() {\n\tx := 1 // y\n\tprintln(x)\n}"
		assert.deepEqual(identifiersAround(text, 1), [
			{ line: 1, start: 1 },
			{ line: 0, start: 3 },
			{ line: 2, start: 1 },
			{ line: 2, start: 9 },
		])
	})

	it("maps an offset to a line and character", () => {
		assert.deepEqual(positionAt("ab\ncd", 4), { line: 1, character: 1 })
	})

	it("starts a .bat wrapper through cmd.exe", () => {
		assert.deepEqual(launchCommand("C:\\v\\v.exe", ["-check", "."], "win32"), {
			command: "C:\\v\\v.exe",
			args: ["-check", "."],
			verbatim: false,
		})
		const wrapped = launchCommand("C:\\v dir\\v.bat", ["a b"], "win32")
		assert.equal(wrapped.command, "cmd.exe")
		assert.deepEqual(wrapped.args.slice(0, 3), ["/d", "/s", "/c"])
		assert.equal(wrapped.args[3], '"C:\\v^ dir\\v.bat ^"a^ b^""')
		// `%` and `&` are escaped for cmd.exe; quotes stay paired; a trailing
		// backslash is doubled so it does not eat the closing quote.
		const hostile = launchCommand("v.cmd", ["%PATH%&x", 'a"b', "dir\\"], "win32")
		assert.equal(hostile.args[3], '"v.cmd ^"^%PATH^%^&x^" ^"a^"^"b^" ^"dir\\\\^""')
	})
})
