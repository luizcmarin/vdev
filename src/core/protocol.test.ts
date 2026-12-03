import * as assert from "assert"
import { describe, it } from "node:test"
import {
	checkArgs,
	chooseCheckTarget,
	hoverTypeNames,
	lineInfoArgs,
	lineInfoSpec,
	missingModule,
	parseAnswers,
	parseCompletions,
	parseDiagnostics,
	parseHover,
	parseInlayHints,
	parseLocation,
	parseSignatureHelp,
	reportsUnused,
	unusedImport,
	unusedVariable,
} from "./protocol"

// Every output below was printed by V 0.5.2 (8ef6ef3) for a real program.

describe("compiler protocol arguments", () => {
	const target = { cwd: "/p", target: ".", shared: false }

	it("writes one question per method code, tab-separated for several", () => {
		assert.strictEqual(
			lineInfoSpec([
				{ method: "hover", path: "main.v", line: 17, byteColumn: 8 },
				{ method: "definition", path: "sub\\a.v", line: 2, byteColumn: 0 },
				{ method: "signature", path: "main.v", line: 3, byteColumn: 4 },
				{ method: "inlayHints", path: "main.v", line: 1, byteColumn: 0 },
				{ method: "completion", path: "main.v", line: 21, byteColumn: 3 },
			]),
			"main.v:17:hv^8\tsub/a.v:2:gd^0\tmain.v:3:fn^4\tmain.v:1:ih^0\tmain.v:21:3",
		)
	})

	it("builds the query and check argv, with -shared and defines before the target", () => {
		const question = [{ method: "hover" as const, path: "a.v", line: 1, byteColumn: 0 }]
		assert.deepStrictEqual(
			lineInfoArgs({ ...target, shared: true }, question, {
				defines: ["x", " "],
				extraArgs: ["-gc", "none"],
			}),
			[
				"-w",
				"-check",
				"-nocolor",
				"-vls-mode",
				"-shared",
				"-d",
				"x",
				"-gc",
				"none",
				"-line-info",
				"a.v:1:hv^0",
				".",
			],
		)
		assert.deepStrictEqual(checkArgs(target), ["-check", "-nocolor", "-json-errors", "."])
	})
})

describe("compiler protocol answers", () => {
	it("parses hover markdown", () => {
		const out =
			'{"contents":{"kind":"markdown","value":"```v\\nfn dist(o main.Point) int\\n```"}}\n'
		assert.strictEqual(parseHover(out), "```v\nfn dist(o main.Point) int\n```")
		assert.strictEqual(parseHover(""), undefined)
	})

	it("parses definition locations, drive letters included", () => {
		assert.deepStrictEqual(parseLocation("main.v:11:13"), {
			path: "main.v",
			line: 11,
			byteColumn: 13,
		})
		assert.deepStrictEqual(parseLocation("C:\\p\\util\\util.v:4:7"), {
			path: "C:\\p\\util\\util.v",
			line: 4,
			byteColumn: 7,
		})
		assert.strictEqual(parseLocation(""), undefined)
	})

	it("splits multi-question answers by index and keeps a bare single answer", () => {
		const out = "0\t./main.v:6:1\n1\tC:\\p\\util.v:4:7\n2\t\n"
		const answers = parseAnswers(out, 3)
		assert.strictEqual(answers.get(0), "./main.v:6:1")
		assert.strictEqual(answers.get(1), "C:\\p\\util.v:4:7")
		assert.strictEqual(answers.has(2), false)
		assert.strictEqual(parseAnswers("main.v:11:13\n", 1).get(0), "main.v:11:13")
	})

	it("parses signature help, completions and inlay hints", () => {
		const signature = parseSignatureHelp(
			'{"signatures":[{"label":"dist(o main.Point) int","parameters":[{"label":"o main.Point"}]}],"activeSignature":0,"activeParameter":0}',
		)
		assert.strictEqual(signature?.signatures[0]?.parameters[0]?.label, "o main.Point")
		const completions = parseCompletions(
			'{"details": [{"kind":2,"label":"dist","detail":"int","declaration":"","documentation":""},{"kind":5,"label":"x","detail":"int"}]}',
		)
		assert.deepStrictEqual(
			completions.map((item) => `${item.kind}:${item.label}:${item.detail}`),
			["2:dist:int", "5:x:int"],
		)
		const hints = parseInlayHints(
			'{"inlay_hints":[{"line":15,"col":2,"label":": Point","kind":1,"tooltip":""},{"line":16,"col":13,"label":"o: ","kind":2,"tooltip":""}]}',
		)
		assert.deepStrictEqual(hints[0], {
			line: 15,
			byteColumn: 2,
			label: ": Point",
			kind: 1,
			tooltip: "",
		})
		assert.strictEqual(hints[1]?.kind, 2)
	})

	it("parses -json-errors diagnostics and skips other lines", () => {
		const out = [
			'{"file":"other.v","line":4,"col":2,"end_line":4,"end_col":3,"severity":"warning","message":"unused variable: `a`"}',
			"some C compiler note",
			'{"file":"main.v","line":21,"col":4,"end_line":21,"end_col":6,"severity":"error","message":"type `Point` has no field named `di`.\\n2 possibilities: `x`, `y`."}',
			'{"file":"other.v","line":3,"col":4,"end_line":3,"end_col":7,"severity":"notice","message":"unused function: `bad`"}',
		].join("\n")
		const diagnostics = parseDiagnostics(out)
		assert.strictEqual(diagnostics.length, 3)
		assert.deepStrictEqual(diagnostics[1], {
			path: "main.v",
			line: 21,
			column: 4,
			endLine: 21,
			endColumn: 6,
			severity: "error",
			message: "type `Point` has no field named `di`.\n2 possibilities: `x`, `y`.",
		})
		assert.strictEqual(diagnostics[2]?.severity, "notice")
	})

	it("recognises the messages the quick fixes act on", () => {
		assert.ok(reportsUnused("unused variable: `a`"))
		assert.ok(reportsUnused("unused constant: `unused_c`"))
		assert.ok(
			reportsUnused("module 'strings' is imported but never used. Use `import strings as _`"),
		)
		assert.ok(!reportsUnused("undefined variable: `os`"))
		assert.strictEqual(missingModule("undefined variable: `os`"), "os")
		assert.strictEqual(missingModule("undefined ident: `math`"), "math")
		assert.strictEqual(missingModule("unused variable: `a`"), undefined)
		assert.strictEqual(
			unusedImport("module 'strings' is imported but never used. Use `import strings as _`"),
			"strings",
		)
		assert.strictEqual(unusedVariable("unused variable: `a`"), "a")
	})
})

describe("chooseCheckTarget", () => {
	const file = (name: string, declaresMain: boolean, module = "main") => ({
		name,
		declaresMain,
		module,
	})

	it("checks a module directory as one program", () => {
		assert.deepStrictEqual(
			chooseCheckTarget("main.v", "main", [file("main.v", true), file("helper.v", false)]),
			{ scope: "directory", shared: false },
		)
	})

	it("checks a library module as a shared library", () => {
		assert.deepStrictEqual(
			chooseCheckTarget("util.v", "util", [file("util.v", false, "util")]),
			{
				scope: "directory",
				shared: true,
			},
		)
	})

	it("checks scripts, tests and directories of separate programs one file at a time", () => {
		assert.strictEqual(chooseCheckTarget("build.vsh", "main", []).scope, "file")
		assert.deepStrictEqual(chooseCheckTarget("util_test.v", "util", []), {
			scope: "file",
			shared: false,
		})
		assert.strictEqual(
			chooseCheckTarget("a.v", "main", [
				file("a.v", true),
				file("b.v", true),
				file("a_test.v", true),
			]).scope,
			"file",
		)
	})
})

describe("hoverTypeNames", () => {
	const hover = (line: string) => "```v\n" + line + "\n```"

	it("reads the type of a variable or field", () => {
		assert.deepStrictEqual(hoverTypeNames(hover("c main.Circle")), ["main.Circle"])
		assert.deepStrictEqual(hoverTypeNames(hover("center main.Point")), ["main.Point"])
		assert.deepStrictEqual(hoverTypeNames(hover("mut p &main.Point")), ["main.Point"])
	})

	it("looks through options, results, references and arrays", () => {
		assert.deepStrictEqual(hoverTypeNames(hover("opt ?main.Circle")), ["main.Circle"])
		assert.deepStrictEqual(hoverTypeNames(hover("list []main.Circle")), ["main.Circle"])
		assert.deepStrictEqual(hoverTypeNames(hover("grid [3][]&os.File")), ["os.File"])
	})

	it("puts a map's value type before its key type", () => {
		assert.deepStrictEqual(hoverTypeNames(hover("m map[main.Key]main.Value")), [
			"main.Value",
			"main.Key",
		])
		assert.deepStrictEqual(hoverTypeNames(hover("m map[string]main.Box[main.T]")), [
			"main.Box",
			"main.T",
		])
	})

	it("gives the return type of a function or method", () => {
		assert.deepStrictEqual(hoverTypeNames(hover("fn make_circle() main.Circle")), [
			"main.Circle",
		])
		assert.deepStrictEqual(
			hoverTypeNames(hover("fn (c main.Circle) scaled(k f64) !main.Circle")),
			["main.Circle"],
		)
		assert.deepStrictEqual(hoverTypeNames(hover("fn total(shapes []main.Shape) f64")), [])
	})

	it("leaves out built-in types and type declarations", () => {
		assert.deepStrictEqual(hoverTypeNames(hover("n int")), [])
		assert.deepStrictEqual(hoverTypeNames(hover("s string")), [])
		assert.deepStrictEqual(hoverTypeNames(hover("struct Circle")), [])
		assert.deepStrictEqual(hoverTypeNames(""), [])
	})
})
