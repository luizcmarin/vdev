import * as assert from "node:assert/strict"
import * as path from "node:path"
import { describe, it } from "node:test"
import { isVRepository } from "./workspace"

describe("isVRepository", () => {
	const root = path.resolve("/src/v")
	const checkout = new Set([
		path.join(root, "cmd", "v", "v.v"),
		path.join(root, "vlib", "builtin"),
		path.join(root, "vlib", "v", "compiler_errors_test.v"),
	])

	it("recognizes a checkout of the compiler", () => {
		assert.equal(
			isVRepository(root, (file) => checkout.has(file)),
			true,
		)
	})

	it("does not mistake a project that only has a cmd/v folder", () => {
		const project = new Set([path.join(root, "cmd", "v", "v.v")])
		assert.equal(
			isVRepository(root, (file) => project.has(file)),
			false,
		)
	})
})
