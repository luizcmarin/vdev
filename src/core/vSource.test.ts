import * as assert from "assert"
import { describe, it } from "node:test"
import {
	byteToUtf16Column,
	callSites,
	codeOccurrences,
	declaresMain,
	docCommentAbove,
	documentSymbols,
	enclosingFunction,
	fuzzyMatch,
	importedModules,
	importInsertion,
	isCallAt,
	isIdentifier,
	localNames,
	moduleName,
	openCall,
	receiverType,
	sanitize,
	utf16ToByteColumn,
	wordAt,
	typeProbe,
} from "./vSource"

const shapes = [
	"module shapes",
	"",
	"import os",
	"import net.http as web",
	"",
	"// Point is a place.",
	"@[heap]",
	"pub struct Point {",
	"pub mut:",
	"\tx int",
	"\ty int = 3 // default",
	"\tname string = 'a { b'",
	"}",
	"",
	"enum Colour {",
	"\tred",
	"\tgreen = 2",
	"}",
	"",
	"interface Shape {",
	"\tarea() f64",
	"mut:",
	"\tid int",
	"}",
	"",
	"type Alias = Point | int",
	"",
	"const (",
	"\tlimit = 10",
	"\tlabel = 'x'",
	")",
	"",
	"pub const single = 1",
	"",
	"// dist measures.",
	"fn (p &Point) dist(o Point) int {",
	"\ts := '}'",
	"\treturn p.x - o.x",
	"}",
	"",
	"fn (a Point) + (b Point) Point {",
	"\treturn a",
	"}",
	"",
	"pub fn area[T](s T) f64 {",
	"\treturn 0",
	"}",
	"",
	"fn C.puts(s &char) int",
	"",
].join("\n")

describe("sanitize", () => {
	it("blanks strings and comments but keeps length, newlines and interpolations", () => {
		const source = "a := 'x ${b} $c.d \\' y' // note\n/* one /* two */ still */ e"
		const clean = sanitize(source)
		assert.strictEqual(clean.length, source.length)
		assert.strictEqual(clean.split("\n").length, 2)
		assert.ok(clean.includes("${b}"))
		assert.ok(clean.includes("$c.d"))
		assert.ok(!clean.includes("note"))
		assert.ok(!clean.includes("still"))
		assert.ok(clean.endsWith(" e"))
	})

	it("treats raw strings as having no escapes and no interpolation", () => {
		const clean = sanitize("p := r'C:\\dir\\$name' + q")
		assert.ok(!clean.includes("name"))
		assert.ok(clean.endsWith("+ q"))
	})

	it("keeps code after a multi-line string", () => {
		const clean = sanitize("s := 'one\ntwo'\nafter")
		assert.deepStrictEqual(clean.split("\n").slice(-1), ["after"])
	})
})

describe("documentSymbols", () => {
	const symbols = documentSymbols(shapes)
	const byName = (name: string) => symbols.find((symbol) => symbol.name === name)

	it("finds every top-level declaration kind", () => {
		assert.deepStrictEqual(
			symbols.map((symbol) => `${symbol.kind}:${symbol.name}`),
			[
				"module:shapes",
				"struct:Point",
				"enum:Colour",
				"interface:Shape",
				"type:Alias",
				"constant:const",
				"constant:single",
				"method:dist",
				"method:+",
				"function:area",
				"function:C.puts",
			],
		)
	})

	it("nests struct fields, enum values, interface members and const entries", () => {
		assert.deepStrictEqual(
			byName("Point")?.children.map((child) => `${child.name}:${child.detail}`),
			["x:int", "y:int", "name:string"],
		)
		assert.deepStrictEqual(
			byName("Colour")?.children.map((child) => child.name),
			["red", "green"],
		)
		assert.deepStrictEqual(
			byName("Shape")?.children.map((child) => `${child.kind}:${child.name}`),
			["method:area", "field:id"],
		)
		assert.deepStrictEqual(
			byName("const")?.children.map((child) => `${child.name}=${child.detail}`),
			["limit=10", "label='x'"],
		)
	})

	it("ignores braces inside strings when finding where a block ends", () => {
		const dist = byName("dist")
		assert.strictEqual(dist?.line, 35)
		assert.strictEqual(dist?.endLine, 38)
		assert.strictEqual(dist?.detail, "(Point)")
		assert.strictEqual(dist?.character, shapes.split("\n")[35]?.indexOf("dist"))
		assert.strictEqual(byName("Point")?.endLine, 12)
	})

	it("gives a body-less C declaration a one-line range", () => {
		const puts = byName("C.puts")
		assert.strictEqual(puts?.line, puts?.endLine)
	})

	it("finds the function enclosing a line", () => {
		assert.strictEqual(enclosingFunction(symbols, 37)?.name, "dist")
		assert.strictEqual(enclosingFunction(symbols, 10), undefined)
	})
})

describe("text helpers", () => {
	it("reads receiver types", () => {
		assert.strictEqual(receiverType("mut p &Point"), "Point")
		assert.strictEqual(receiverType("s Stack[T]"), "Stack")
	})

	it("finds the word at a column, including at its end", () => {
		assert.deepStrictEqual(wordAt("\tx := foo.bar()", 7), { word: "foo", start: 6, end: 9 })
		assert.deepStrictEqual(wordAt("\tx := foo.bar()", 9), { word: "foo", start: 6, end: 9 })
		assert.strictEqual(wordAt("   ", 1), undefined)
	})

	it("refuses keywords and non-identifiers as identifiers", () => {
		assert.ok(isIdentifier("name_2"))
		assert.ok(!isIdentifier("fn"))
		assert.ok(!isIdentifier("2x"))
	})

	it("finds code occurrences, skipping strings and comments but not interpolations", () => {
		const source = "x := 1 // x\nprintln('x ${x}')\nxs := x.y\n"
		assert.deepStrictEqual(codeOccurrences(source, "x"), [
			{ line: 0, character: 0 },
			{ line: 1, character: 13 },
			{ line: 2, character: 6 },
		])
	})

	it("converts between UTF-16 and UTF-8 byte columns", () => {
		const line = "s := 'ção' + é"
		const character = line.indexOf("+")
		const bytes = utf16ToByteColumn(line, character)
		assert.strictEqual(bytes, character + 2)
		assert.strictEqual(byteToUtf16Column(line, bytes), character)
		const emoji = "x := '😀' + y"
		const yBytes = utf16ToByteColumn(emoji, emoji.indexOf("y"))
		assert.strictEqual(byteToUtf16Column(emoji, yBytes), emoji.indexOf("y"))
	})

	it("reads the doc comment above a declaration, across attributes", () => {
		const lines = shapes.split("\n")
		assert.strictEqual(docCommentAbove(lines, 7), "Point is a place.")
		assert.strictEqual(docCommentAbove(lines, 35), "dist measures.")
		assert.strictEqual(docCommentAbove(lines, 14), "")
	})

	it("reads the module, imports and whether a file is a program", () => {
		assert.strictEqual(moduleName(shapes), "shapes")
		assert.strictEqual(moduleName("fn main() {}"), "main")
		assert.ok(declaresMain("// fn main\nfn main() {\n}"))
		assert.ok(!declaresMain("// fn main() {}\nfn other() {}"))
		assert.deepStrictEqual(importedModules(shapes), [
			{ module: "os", alias: "os", line: 2 },
			{ module: "net.http", alias: "web", line: 3 },
		])
	})

	it("finds the open call and the argument the cursor is in", () => {
		const source = "foo(a, bar(1, 2), 'x,y', "
		assert.deepStrictEqual(openCall(source, source.length), { openOffset: 3, argument: 3 })
		assert.strictEqual(openCall("x := [1, 2", 10), undefined)
		assert.strictEqual(openCall("done()", 6), undefined)
	})

	it("collects locals, loop variables, parameters and the receiver", () => {
		const body = [
			"fn (mut s Stack) push(item int, mut log Log) {",
			"\tmut a, b := 1, 2",
			"\tfor i, v in list {",
			"\t\tc := v",
			"\t}",
			"\t_ := 3",
		].join("\n")
		assert.deepStrictEqual(localNames(body).sort(), [
			"a",
			"b",
			"c",
			"i",
			"item",
			"log",
			"s",
			"v",
		])
	})

	it("places a new import after the last import, else after module", () => {
		assert.deepStrictEqual(importInsertion("module a\n\nimport os\n\nfn f() {}", "math"), {
			line: 3,
			text: "import math\n",
		})
		assert.deepStrictEqual(importInsertion("module a\n\nfn f() {}", "math"), {
			line: 1,
			text: "\nimport math\n",
		})
		assert.deepStrictEqual(importInsertion("fn f() {}", "math"), {
			line: 0,
			text: "import math\n\n",
		})
	})

	it("matches workspace-symbol queries as ordered subsequences", () => {
		assert.ok(fuzzyMatch("pt", "Point"))
		assert.ok(fuzzyMatch("", "anything"))
		assert.ok(!fuzzyMatch("tp", "Pot"))
	})
})

describe("typeProbe", () => {
	const imports = [
		{ module: "os", alias: "os" },
		{ module: "v.ast", alias: "ast" },
		{ module: "encoding.json", alias: "js" },
	]

	it("writes own-module types bare and imported ones through their alias", () => {
		const probe = typeProbe(
			["main.Circle", "os.File", "v.ast.Expr", "json.Any"],
			"main",
			imports,
		)
		assert.ok(probe)
		assert.strictEqual(
			probe.text,
			"fn __vdev_type_probe(_ Circle, _ os.File, _ ast.Expr, _ js.Any) {}",
		)
		for (const ref of probe.refs) {
			const short = ref.type.split(".").pop() as string
			assert.strictEqual(probe.text.slice(ref.character, ref.character + short.length), short)
		}
	})

	it("leaves out a type of a module the file does not import", () => {
		const probe = typeProbe(["main.Circle", "strings.Builder"], "main", imports)
		assert.deepStrictEqual(
			probe?.refs.map((ref) => ref.type),
			["main.Circle"],
		)
		assert.strictEqual(typeProbe(["strings.Builder"], "main", imports), undefined)
	})

	it("treats the file's own module by its last name", () => {
		assert.strictEqual(
			typeProbe(["checker.Checker"], "v.checker", [])?.text,
			"fn __vdev_type_probe(_ Checker) {}",
		)
	})
})

describe("callSites", () => {
	const source = [
		"fn (c Circle) area() f64 {",
		"\tif (c.r > 0) {",
		"\t\tx := helper(c.r) + c.scale[int](2)",
		"\t\t$if debug { println('area(') }",
		"\t\t// not_a_call()",
		"\t\treturn f64(x)",
		"\t}",
		"}",
	].join("\n")

	it("finds calls, method calls and generic calls, not keywords or comments", () => {
		const sites = callSites(source, 0, 7)
		assert.deepStrictEqual(
			sites.map((site) => `${site.line}:${site.character}:${site.name}`),
			["0:14:area", "2:7:helper", "2:23:scale", "3:14:println", "5:9:f64"],
		)
	})

	it("only looks between the given lines", () => {
		assert.deepStrictEqual(
			callSites(source, 2, 2).map((site) => site.name),
			["helper", "scale"],
		)
	})

	it("tells a call from another mention", () => {
		assert.ok(isCallAt("x := helper(1)", 5, "helper"))
		assert.ok(isCallAt("x := helper[int] (1)", 5, "helper"))
		assert.ok(!isCallAt("cb := helper", 6, "helper"))
	})
})
