import * as assert from "node:assert/strict"
import { describe, it } from "node:test"
import { mergeCoverage, parseLcov } from "./lcov"

const report = `TN:
SF:C:/p/calc.v
FN:3,main.add
FN:7,main.sub
FNDA:2,main.add
FNDA:0,main.sub
DA:4,2
DA:8,0
DA:13,1
LF:3
LH:2
end_of_record
SF:C:/p/other.v
DA:1,0
end_of_record
`

describe("parseLcov", () => {
	it("reads lines and functions, zero-based", () => {
		const files = parseLcov(report)
		assert.equal(files.length, 2)
		assert.deepEqual(files[0], {
			file: "C:/p/calc.v",
			lines: [
				{ line: 3, hits: 2 },
				{ line: 7, hits: 0 },
				{ line: 12, hits: 1 },
			],
			functions: [
				{ name: "main.add", line: 2, hits: 2 },
				{ name: "main.sub", line: 6, hits: 0 },
			],
		})
		assert.deepEqual(files[1]?.lines, [{ line: 0, hits: 0 }])
	})

	it("ignores records outside a file and malformed lines", () => {
		assert.deepEqual(parseLcov("DA:1,1\nSF:a.v\nDA:x,1\nDA:0,1\nend_of_record\n"), [
			{ file: "a.v", lines: [], functions: [] },
		])
	})
})

describe("mergeCoverage", () => {
	it("adds up the hits of the same file from several runs", () => {
		const merged = mergeCoverage(
			[
				{
					file: "a.v",
					lines: [{ line: 1, hits: 1 }],
					functions: [{ name: "f", line: 0, hits: 1 }],
				},
				{
					file: "a.v",
					lines: [
						{ line: 1, hits: 2 },
						{ line: 0, hits: 0 },
					],
					functions: [{ name: "f", line: 0, hits: 0 }],
				},
			],
			(file) => file,
		)
		assert.deepEqual(merged, [
			{
				file: "a.v",
				lines: [
					{ line: 0, hits: 0 },
					{ line: 1, hits: 3 },
				],
				functions: [{ name: "f", line: 0, hits: 1 }],
			},
		])
	})
})
