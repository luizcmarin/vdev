import * as assert from "node:assert/strict"
import * as path from "node:path"
import { describe, it } from "node:test"
import { expandPath, findInPath, parseVVersion, probeV } from "./toolchain"

describe("expandPath", () => {
	it("expands ~ and ${workspaceFolder}", () => {
		assert.equal(expandPath("~/v/v", undefined, "/home/u"), "/home/u/v/v")
		assert.equal(expandPath("${workspaceFolder}/v", "/ws"), "/ws/v")
		assert.equal(expandPath("  v  "), "v")
	})

	it("leaves a ~ inside a name alone", () => {
		assert.equal(expandPath("a~b", undefined, "/home/u"), "a~b")
	})
})

describe("findInPath", () => {
	it("tries each PATHEXT on Windows", () => {
		const files = new Set([path.win32.join("C:\\v", "v.exe")])
		const found = findInPath(
			"v",
			{ PATH: 'C:\\nothing;"C:\\v"', PATHEXT: ".COM;.EXE" },
			"win32",
			(file) => files.has(file),
		)
		assert.equal(found, "C:\\v\\v.exe")
	})

	it("takes the first match on POSIX", () => {
		const files = new Set(["/opt/v/v", "/usr/bin/v"])
		const found = findInPath("v", { PATH: "/usr/local/bin:/opt/v:/usr/bin" }, "linux", (file) =>
			files.has(file),
		)
		assert.equal(found, "/opt/v/v")
	})

	it("is undefined when nothing matches", () => {
		assert.equal(
			findInPath("v", { PATH: "/a:/b" }, "linux", () => false),
			undefined,
		)
	})
})

describe("parseVVersion", () => {
	it("reads version and commit", () => {
		assert.deepEqual(parseVVersion("V 0.5.2 8ef6ef3\n"), {
			version: "0.5.2",
			commit: "8ef6ef3",
		})
	})

	it("reads a version without commit", () => {
		assert.deepEqual(parseVVersion("V 0.4.12"), { version: "0.4.12" })
	})

	it("rejects other output", () => {
		assert.equal(parseVVersion("command not found"), undefined)
	})
})

describe("probeV", () => {
	it("reports a missing compiler with advice instead of throwing", async () => {
		const probe = await probeV(undefined)
		assert.equal(probe.found, false)
		assert.ok(!probe.found && probe.advice.includes("vdev.executablePath"))
	})

	it("reports a compiler that cannot run", async () => {
		const probe = await probeV(path.join(__dirname, "no-such-v"))
		assert.equal(probe.found, false)
	})
})
