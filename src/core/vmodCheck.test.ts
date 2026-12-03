import * as assert from "node:assert/strict"
import { describe, it } from "node:test"
import { atFieldStart, checkVMod, dependencyTyped, vmodPlaceAt } from "./vmodCheck"

const good = `Module {
	name: 'demo'
	description: 'A demo'
	version: '0.1.0'
	license: 'MIT'
	dependencies: ['vsl', 'https://github.com/x/y@v1.2.0']
}
`

describe("checkVMod", () => {
	it("accepts a valid v.mod and reads its fields", () => {
		const { fields, problems } = checkVMod(good)
		assert.deepEqual(problems, [])
		assert.deepEqual(
			fields.map((field) => field.key),
			["name", "description", "version", "license", "dependencies"],
		)
		assert.deepEqual(
			fields[4]?.values.map((value) => value.value),
			["vsl", "https://github.com/x/y@v1.2.0"],
		)
	})

	it("reports what V refuses and what VPM cannot use", () => {
		const text = `Module {
	name: 'demo'
	version: 'one'
	version: '1.0.0'
	homepage: 'x'
	dependencies: 'vsl'
	author: 12
}
`
		const messages = checkVMod(text).problems.map(
			(problem) => `${problem.severity}: ${text.slice(problem.start, problem.end)}`,
		)
		assert.deepEqual(messages, [
			"warning: 'one'",
			"warning: version",
			"information: homepage",
			"error: dependencies",
			"error: 12",
		])
	})

	it("needs Module { and a closing brace", () => {
		assert.equal(checkVMod("Foo {}").problems[0]?.severity, "error")
		const open = checkVMod("Module {\n\tname: 'x'\n")
		assert.match(open.problems.map((problem) => problem.message).join(), /no closing `}`/)
		const unterminated = checkVMod("Module {\n\tname: 'x\n}")
		assert.match(unterminated.problems[0]?.message ?? "", /no closing quote/)
	})

	it("ignores comments", () => {
		assert.deepEqual(checkVMod(`// hi\n${good}// bye\n`).problems, [])
	})
})

describe("places in v.mod", () => {
	it("tells keys from values", () => {
		assert.deepEqual(vmodPlaceAt(good, good.indexOf("license") + 2), {
			kind: "key",
			key: "license",
		})
		const place = vmodPlaceAt(good, good.indexOf("vsl") + 1)
		assert.equal(place?.kind, "value")
		assert.equal(place?.kind === "value" ? place.value : "", "vsl")
	})
	it("knows where a dependency or a field is being typed", () => {
		const typing = "Module {\n\tdependencies: ['vsl', 'ui"
		assert.equal(dependencyTyped(typing, typing.length), "ui")
		assert.equal(dependencyTyped(good, good.indexOf("name") + 2), undefined)
		const field = "Module {\n\tname: 'x'\n\tde"
		assert.ok(atFieldStart(field, field.length))
		assert.ok(!atFieldStart(field, field.indexOf("'x'")))
	})
})
