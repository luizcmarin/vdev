/** V tests: finding `test_*` functions in `_test.v` files, and reading what
 * `v -stats test` prints about them. No `vscode` here.
 *
 * `v -stats test file_test.v` prints one line per test function:
 *
 *      OK    [1/3]     0.000 ms     1 assert | main.test_add()
 *      FAIL  [2/3]     0.000 ms     1 assert | main.test_bad()
 *
 * and, before a FAIL, where the assertion failed and both sides:
 *
 *     /abs/calc_test.v:8: fn test_bad
 *        > assert add(2, 2) == 5
 *          Left value (len: 1): `4`
 *         Right value (len: 1): `5`
 *
 * A test that panics ends the whole program: it gets no line at all, and the
 * tests after it never run. A file that does not compile prints the compiler's
 * `file:line:col: error: ...` lines and no test line.
 */

import * as path from "node:path"
import { documentSymbols, sanitize } from "./vSource"

/** V test files: `x_test.v`, and the platform or backend variants such as
 * `x_test.c.v`, `x_test.amd64.v`. */
export function isTestFile(file: string): boolean {
	return /_test(?:\.[A-Za-z0-9]+)?\.v$/.test(path.basename(file))
}

export interface TestFunction {
	name: string
	/** Zero-based line of the `fn`, and of its closing brace. */
	line: number
	endLine: number
	/** UTF-16 column of the name. */
	character: number
}

/** The test functions of a `_test.v` file, in source order: top-level
 * `fn test_*()` without parameters. `testsuite_begin`/`testsuite_end` are
 * hooks, not tests. */
export function findTestFunctions(source: string): TestFunction[] {
	const lines = sanitize(source).split(/\r?\n/)
	return documentSymbols(source)
		.filter((symbol) => symbol.kind === "function" && /^test_\w*$/.test(symbol.name))
		.filter((symbol) => /^\s*fn\s+test_\w*\s*\(\s*\)/.test(lines[symbol.line] ?? ""))
		.map((symbol) => ({
			name: symbol.name,
			line: symbol.line,
			endLine: symbol.endLine,
			character: symbol.character,
		}))
}

export type TestOutcome = "passed" | "failed" | "skipped"

export interface TestFailure {
	/** As printed: absolute, or relative to the working directory. */
	file: string
	/** Zero-based. */
	line: number
	/** The failed assertion and its values. */
	message: string
}

export interface TestResult {
	name: string
	outcome: TestOutcome
	durationMs: number
	failures: TestFailure[]
}

export interface CompileError {
	file: string
	/** Zero-based. */
	line: number
	/** Zero-based. */
	column: number
	message: string
}

export interface TestReport {
	/** By function name, without the module (`test_add`). */
	results: Map<string, TestResult>
	/** Set when a test ended the program: the panic and what follows it. */
	panic?: string
	/** Set when the file did not compile. */
	compileErrors: CompileError[]
}

const resultLine =
	/^\s*(OK|FAIL|SKIP)\s+\[\s*\d+\s*\/\s*\d+\s*\]\s+([\d.]+)\s*ms\b.*\|\s*([\w.]+)\(\)\s*$/
const failureHead = /^(.+?):(\d+): fn (test_\w*)\s*$/
const compileErrorLine = /^(.+?\.vv?|.+?\.vsh):(\d+):(\d+): error: (.*)$/
const panicStart = /^(?:V panic: |panic: |signal \d+:|Exception:|========== Output of)/

/** Reads the output of `v -stats test <one file>`. */
export function parseTestOutput(output: string): TestReport {
	const lines = output.split(/\r?\n/)
	const results = new Map<string, TestResult>()
	const compileErrors: CompileError[] = []
	const pending = new Map<string, TestFailure[]>()
	let panic: string | undefined
	for (let index = 0; index < lines.length; index++) {
		const line = lines[index] as string
		const result = resultLine.exec(line)
		if (result) {
			const name = (result[3] as string).split(".").pop() as string
			const outcome =
				result[1] === "OK" ? "passed" : result[1] === "FAIL" ? "failed" : "skipped"
			results.set(name, {
				name,
				outcome,
				durationMs: Number(result[2]),
				failures: pending.get(name) ?? [],
			})
			pending.delete(name)
			continue
		}
		const head = failureHead.exec(line)
		if (head) {
			const body: string[] = []
			while (index + 1 < lines.length) {
				const next = lines[index + 1] as string
				if (next !== "" && !/^\s/.test(next)) break
				if (resultLine.test(next)) break
				body.push(next)
				index += 1
			}
			const name = head[3] as string
			const failures = pending.get(name) ?? []
			failures.push({
				file: head[1] as string,
				line: Math.max(0, Number(head[2]) - 1),
				message: dedent(body).trim(),
			})
			pending.set(name, failures)
			continue
		}
		const error = compileErrorLine.exec(line)
		if (error) {
			compileErrors.push({
				file: error[1] as string,
				line: Math.max(0, Number(error[2]) - 1),
				column: Math.max(0, Number(error[3]) - 1),
				message: error[4] as string,
			})
			continue
		}
		if (panic === undefined && panicStart.test(line)) {
			const tail: string[] = []
			for (let next = index; next < lines.length; next++) {
				const text = lines[next] as string
				if (/^-{20,}$/.test(text) || /^To reproduce /.test(text)) break
				tail.push(text)
			}
			panic = tail.join("\n").trim()
		}
	}
	return panic === undefined ? { results, compileErrors } : { results, panic, compileErrors }
}

function dedent(lines: string[]): string {
	const indents = lines
		.filter((line) => line.trim())
		.map((line) => (/^\s*/.exec(line) as RegExpExecArray)[0].length)
	const cut = indents.length > 0 ? Math.min(...indents) : 0
	return lines.map((line) => line.slice(cut)).join("\n")
}

/** The last lines of a failed run, to explain it when nothing else does
 * (a C compiler error, a crash without a panic message). */
export function outputTail(output: string, lines = 25): string {
	return output
		.split(/\r?\n/)
		.filter((line) => line.trim() && !/^-{20,}$/.test(line))
		.slice(-lines)
		.join("\n")
}

/** What happened to each test that was asked for, given the report and the
 * order the tests run in (source order). A test with a line in the report has
 * that outcome. After a panic, the first test without a line is the one that
 * panicked and the rest never ran. When the file did not compile, every test
 * is an error. `failure` explains a run that failed with no test line, no
 * compiler error and no panic, such as a C compiler error: every test without
 * a line is then an error with it. */
export function settleTests(
	requested: readonly string[],
	report: TestReport,
	failure?: string,
): Map<string, { outcome: TestOutcome | "errored"; message?: string; result?: TestResult }> {
	const settled = new Map<
		string,
		{ outcome: TestOutcome | "errored"; message?: string; result?: TestResult }
	>()
	let blamed = false
	for (const name of requested) {
		const result = report.results.get(name)
		if (result) {
			settled.set(name, { outcome: result.outcome, result })
		} else if (report.compileErrors.length > 0) {
			settled.set(name, {
				outcome: "errored",
				message: report.compileErrors
					.map(
						(error) =>
							`${error.file}:${error.line + 1}:${error.column + 1}: ${error.message}`,
					)
					.join("\n"),
			})
		} else if (
			report.panic === undefined &&
			failure !== undefined &&
			report.results.size === 0
		) {
			settled.set(name, { outcome: "errored", message: failure })
		} else if (report.panic !== undefined && !blamed) {
			blamed = true
			settled.set(name, { outcome: "errored", message: report.panic })
		} else {
			settled.set(name, {
				outcome: "skipped",
				message:
					report.panic !== undefined
						? "Not run: an earlier test ended the program."
						: undefined,
			})
		}
	}
	return settled
}

/** The test file for a source file and back: `x.v` ↔ `x_test.v`,
 * `x.c.v` ↔ `x_test.c.v`. */
export function pairedFile(file: string): string {
	const dir = path.dirname(file)
	const base = path.basename(file)
	const test = /^(.*)_test((?:\.[A-Za-z0-9]+)?\.v)$/.exec(base)
	if (test) return path.join(dir, `${test[1]}${test[2]}`)
	const source = /^(.*?)((?:\.[A-Za-z0-9]+)?\.v)$/.exec(base)
	if (source) return path.join(dir, `${source[1]}_test${source[2]}`)
	return path.join(dir, `${base}_test.v`)
}

/** Test stubs for the functions of `source` that `existingTest` does not test
 * yet (by the `test_<name>` convention), as text to append to the test file,
 * or to make one when `existingTest` is undefined. Methods get
 * `test_<Type>_<method>`. Empty when every function has a test. */
export function testSkeleton(source: string, existingTest: string | undefined): string {
	const known = new Set(findTestFunctions(existingTest ?? "").map((test) => test.name))
	const wanted: string[] = []
	for (const symbol of documentSymbols(source)) {
		// `fn C.puts` and `fn JS.x` declare foreign functions: nothing to test.
		if (symbol.name.includes(".") || !/^\w+$/.test(symbol.name)) continue
		if (
			symbol.kind === "function" &&
			symbol.name !== "main" &&
			!symbol.name.startsWith("test_")
		) {
			wanted.push(`test_${symbol.name}`)
		} else if (symbol.kind === "method") {
			const type = (/^\((.*)\)$/.exec(symbol.detail)?.[1] ?? "").replace(/\W+/g, "_")
			wanted.push(type ? `test_${type}_${symbol.name}` : `test_${symbol.name}`)
		}
	}
	const missing = [...new Set(wanted)].filter((name) => !known.has(name))
	if (missing.length === 0) return ""
	const stubs = missing.map((name) => `fn ${name}() {\n\tassert true // TODO\n}\n`).join("\n")
	if (existingTest !== undefined) {
		return (existingTest.endsWith("\n") ? "\n" : "\n\n") + stubs
	}
	const module = /^\s*module\s+([\w.]+)/m.exec(sanitize(source))?.[1] ?? "main"
	return `module ${module.split(".").pop()}\n\n${stubs}`
}
