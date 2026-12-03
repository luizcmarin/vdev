import * as assert from "node:assert/strict"
import * as path from "node:path"
import { describe, it } from "node:test"
import {
	findTestFunctions,
	isTestFile,
	outputTail,
	pairedFile,
	parseTestOutput,
	settleTests,
	testSkeleton,
} from "./vTests"

describe("isTestFile", () => {
	it("knows the test file names V runs", () => {
		assert.ok(isTestFile("/p/calc_test.v"))
		assert.ok(isTestFile("C:\\p\\calc_test.c.v"))
		assert.ok(isTestFile("/p/math_test.amd64.v"))
		assert.ok(!isTestFile("/p/calc.v"))
		assert.ok(!isTestFile("/p/test_calc.v"))
		assert.ok(!isTestFile("/p/calc_test.vsh"))
	})
})

describe("findTestFunctions", () => {
	it("finds top-level test functions without parameters, in order", () => {
		const source = [
			"module main",
			"",
			"fn testsuite_begin() {}",
			"",
			"fn test_add() {",
			"\tassert 1 + 1 == 2",
			"}",
			"",
			"// fn test_commented() {}",
			"const s = 'fn test_in_string() {}'",
			"",
			"fn test_helper_with_args(x int) {}",
			"",
			"fn test_b() ! {",
			"\tassert true",
			"}",
		].join("\n")
		const tests = findTestFunctions(source)
		assert.deepEqual(
			tests.map((test) => [test.name, test.line, test.endLine]),
			[
				["test_add", 4, 6],
				["test_b", 13, 15],
			],
		)
		assert.equal(tests[0]?.character, 3)
	})
})

const calcOutput = `---- Testing... ----------------------------------------------------------------
calc.v:7:4: notice: unused function: \`sub\`
    5 | }
running tests in: C:\\p\\calc_test.v
     OK    [1/3]     0.000 ms     1 assert | main.test_add()
C:\\p\\calc_test.v:8: fn test_bad
   > assert add(2, 2) == 5
     Left value (len: 1): \`4\`
    Right value (len: 1): \`5\`

     FAIL  [2/3]     0.000 ms     1 assert | main.test_bad()
hello from test
     OK    [3/3]     1.250 ms     0 asserts | main.test_print()
     Summary for running V tests in "calc_test.v": 1 failed, 2 passed, 3 total.
`

describe("parseTestOutput", () => {
	it("reads one result per function, with the failed assertion", () => {
		const report = parseTestOutput(calcOutput)
		assert.deepEqual(
			[...report.results.values()].map((result) => [
				result.name,
				result.outcome,
				result.durationMs,
			]),
			[
				["test_add", "passed", 0],
				["test_bad", "failed", 0],
				["test_print", "passed", 1.25],
			],
		)
		const failure = report.results.get("test_bad")?.failures[0]
		assert.equal(failure?.file, "C:\\p\\calc_test.v")
		assert.equal(failure?.line, 7)
		assert.equal(
			failure?.message,
			"> assert add(2, 2) == 5\n  Left value (len: 1): `4`\n Right value (len: 1): `5`",
		)
		assert.equal(report.panic, undefined)
		assert.deepEqual(report.compileErrors, [])
	})

	it("reads compile errors and leaves notices out", () => {
		const report = parseTestOutput(
			[
				"err_test.v:5:9: error: undefined ident: `y`",
				"    5 |     assert y == 1",
				"err_test.v:1:1: notice: x",
				"Cannot compile file C:\\p\\err_test.v",
			].join("\n"),
		)
		assert.deepEqual(report.compileErrors, [
			{ file: "err_test.v", line: 4, column: 8, message: "undefined ident: `y`" },
		])
	})

	it("keeps the panic text up to the separator", () => {
		const report = parseTestOutput(
			[
				"     OK    [1/3]     0.000 ms     1 assert | main.test_ok()",
				"V panic: array.get: index out of range (i,a.len):3, 0",
				" v hash: 8ef6ef3",
				"--------------------------------------------------------------------------------",
				"To reproduce just failure 1 run: v -stats x_test.v",
			].join("\n"),
		)
		assert.equal(
			report.panic,
			"V panic: array.get: index out of range (i,a.len):3, 0\n v hash: 8ef6ef3",
		)
	})
})

describe("settleTests", () => {
	it("blames the first test without a result for a panic, and skips the rest", () => {
		const report = parseTestOutput(
			"     OK    [1/3]     0.000 ms     1 assert | main.test_ok()\nV panic: boom\n",
		)
		const settled = settleTests(["test_ok", "test_boom", "test_after"], report)
		assert.equal(settled.get("test_ok")?.outcome, "passed")
		assert.equal(settled.get("test_boom")?.outcome, "errored")
		assert.equal(settled.get("test_boom")?.message, "V panic: boom")
		assert.equal(settled.get("test_after")?.outcome, "skipped")
	})

	it("explains a failed run with no test line by the end of its output", () => {
		const report = parseTestOutput(
			"src.c:45988:31: error: call to undeclared function 'mkfifo'\n",
		)
		const settled = settleTests(["test_a"], report, "src.c:45988:31: error: mkfifo")
		assert.equal(settled.get("test_a")?.outcome, "errored")
		assert.equal(settled.get("test_a")?.message, "src.c:45988:31: error: mkfifo")
		assert.equal(settleTests(["test_a"], report).get("test_a")?.outcome, "skipped")
	})

	it("makes every test an error when the file did not compile", () => {
		const report = parseTestOutput("a_test.v:2:3: error: bad\n")
		const settled = settleTests(["test_a", "test_b"], report)
		assert.equal(settled.get("test_a")?.outcome, "errored")
		assert.equal(settled.get("test_b")?.message, "a_test.v:2:3: bad")
	})
})

describe("pairedFile", () => {
	it("goes from a source file to its test file and back", () => {
		const dir = path.resolve("/p")
		assert.equal(pairedFile(path.join(dir, "calc.v")), path.join(dir, "calc_test.v"))
		assert.equal(pairedFile(path.join(dir, "calc_test.v")), path.join(dir, "calc.v"))
		assert.equal(pairedFile(path.join(dir, "os.c.v")), path.join(dir, "os_test.c.v"))
		assert.equal(pairedFile(path.join(dir, "os_test.c.v")), path.join(dir, "os.c.v"))
	})
})

describe("testSkeleton", () => {
	const source = [
		"module calc",
		"",
		"pub fn add(a int, b int) int {",
		"\treturn a + b",
		"}",
		"",
		"fn (p Point) dist() int {",
		"\treturn 0",
		"}",
		"",
		"fn C.puts(&char) int",
		"",
		"fn main() {}",
	].join("\n")

	it("writes a new test file with a stub per function and method", () => {
		assert.equal(
			testSkeleton(source, undefined),
			"module calc\n\nfn test_add() {\n\tassert true // TODO\n}\n\nfn test_Point_dist() {\n\tassert true // TODO\n}\n",
		)
	})

	it("adds only what the test file lacks", () => {
		const existing = "module calc\n\nfn test_add() {\n\tassert add(1, 2) == 3\n}\n"
		assert.equal(
			testSkeleton(source, existing),
			"\nfn test_Point_dist() {\n\tassert true // TODO\n}\n",
		)
		assert.equal(testSkeleton(source, existing + testSkeleton(source, existing)), "")
	})
})

describe("outputTail", () => {
	it("keeps the last non-empty lines without separators", () => {
		assert.equal(outputTail("a\n\n----------------------------------------\nb\nc\n", 2), "b\nc")
	})
})
