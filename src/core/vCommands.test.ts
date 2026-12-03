import * as assert from "node:assert/strict"
import * as path from "node:path"
import { describe, it } from "node:test"
import {
	allProfiles,
	changesCompiler,
	changesModules,
	commandLabel,
	isToolKind,
	profileArgs,
	programTarget,
	targetFrom,
	toolLabel,
	vCommandArgs,
	vToolArgs,
} from "./vCommands"

describe("profileArgs", () => {
	it("turns every field into its compiler option, in a stable order", () => {
		assert.deepEqual(
			profileArgs({
				name: "x",
				debug: true,
				prod: true,
				cc: "clang",
				os: "windows",
				gc: "none",
				autofree: true,
				defines: ["trace", "x=1"],
				args: ["-skip-unused"],
			}),
			[
				"-g",
				"-prod",
				"-cc",
				"clang",
				"-os",
				"windows",
				"-gc",
				"none",
				"-autofree",
				"-d",
				"trace",
				"-d",
				"x=1",
				"-skip-unused",
			],
		)
		assert.deepEqual(profileArgs({ name: "Default" }), [])
		assert.deepEqual(profileArgs(undefined), [])
	})
})

describe("allProfiles", () => {
	it("starts with Default, Debug and Release", () => {
		assert.deepEqual(
			allProfiles(undefined).profiles.map((profile) => profile.name),
			["Default", "Debug", "Release"],
		)
	})

	it("adds the user's, replaces a built-in of the same name, and reports bad entries", () => {
		const { profiles, problems } = allProfiles([
			{ name: "Release", prod: true, cc: "gcc" },
			{ name: "Cross", os: "linux", defines: ["a"], args: "not an array" },
			{ prod: true },
			"text",
		])
		assert.deepEqual(
			profiles.map((profile) => profile.name),
			["Default", "Debug", "Release", "Cross"],
		)
		assert.deepEqual(profiles[2], { name: "Release", prod: true, cc: "gcc" })
		assert.deepEqual(profiles[3], { name: "Cross", os: "linux", defines: ["a"] })
		assert.equal(problems.length, 2)
	})
})

describe("vCommandArgs", () => {
	const release = { name: "Release", prod: true }

	it("puts the profile before the subcommand", () => {
		assert.deepEqual(vCommandArgs("run", "main.v", { profile: release, programArgs: ["a"] }), [
			"-prod",
			"run",
			"main.v",
			"a",
		])
		assert.deepEqual(vCommandArgs("build", ".", { profile: release }), ["-prod", "."])
		assert.deepEqual(vCommandArgs("watch", ".", { profile: release }), [
			"watch",
			"--clear",
			"-prod",
			"run",
			".",
		])
	})

	it("builds the test line the Testing view runs", () => {
		assert.deepEqual(
			vCommandArgs("test", "a_test.v", {
				stats: true,
				coverageDir: "/tmp/c",
				runOnly: ["test_a", "test_b"],
			}),
			["-stats", "-coverage", "/tmp/c", "test", "a_test.v", "-run-only", "test_a,test_b"],
		)
	})

	it("ignores the profile for check, vet and fmt", () => {
		assert.deepEqual(vCommandArgs("check", ".", { profile: release }), ["-check", "."])
		assert.deepEqual(vCommandArgs("vet", ".", { profile: release }), ["vet", "."])
		assert.deepEqual(vCommandArgs("fmt", ".", { profile: release }), ["fmt", "-w", "."])
	})
})

describe("commandLabel", () => {
	it("names the profile only when it matters", () => {
		assert.equal(commandLabel("run", { name: "Release" }), "Run (Release)")
		assert.equal(commandLabel("run", { name: "Default" }), "Run")
		assert.equal(commandLabel("vet", { name: "Release" }), "Vet")
		assert.equal(commandLabel("fmt"), "Format")
	})
})

describe("programTarget", () => {
	const dir = path.resolve("/p")
	const files: Record<string, string> = {
		[path.join(dir, "main.v")]: "module main\nfn main() {}\n",
		[path.join(dir, "util.v")]: "module main\nfn util() {}\n",
		[path.join(dir, "main_test.v")]: "module main\nfn test_x() {}\n",
	}
	const list = () => Object.keys(files).map((file) => path.basename(file))
	const read = (file: string) => files[file]

	it("runs the folder when other module main files go with the program", () => {
		assert.equal(programTarget(path.join(dir, "main.v"), list, read), dir)
	})

	it("runs the file alone when it is the only program file", () => {
		const alone = () => ["main.v", "main_test.v"]
		assert.equal(programTarget(path.join(dir, "main.v"), alone, read), path.join(dir, "main.v"))
	})

	it("treats folders of separate programs (each with fn main) as files", () => {
		const examples: Record<string, string> = {
			[path.join(dir, "a.v")]: "fn main() {}\n",
			[path.join(dir, "b.v")]: "fn main() {}\n",
		}
		assert.equal(
			programTarget(
				path.join(dir, "a.v"),
				() => ["a.v", "b.v"],
				(file) => examples[file],
			),
			path.join(dir, "a.v"),
		)
	})

	it("always runs a .vsh script by itself", () => {
		assert.equal(
			programTarget(path.join(dir, "build.vsh"), list, read),
			path.join(dir, "build.vsh"),
		)
	})
})

describe("targetFrom", () => {
	it("is relative inside the folder and absolute outside", () => {
		const root = path.resolve("/ws")
		assert.equal(targetFrom(root, root), ".")
		assert.equal(targetFrom(root, path.join(root, "cmd", "main.v")), "cmd/main.v")
		assert.equal(targetFrom(root, path.resolve("/other/x.v")), path.resolve("/other/x.v"))
	})
})

describe("V tools", () => {
	it("runs each tool as `v <tool> <args>`", () => {
		assert.deepEqual(vToolArgs("self"), ["self"])
		assert.deepEqual(vToolArgs("install", ["vsl", "ui@1.0"]), ["install", "vsl", "ui@1.0"])
		assert.deepEqual(vToolArgs("why", ["vsl"]), ["why", "vsl"])
	})

	it("labels each tool for its terminal", () => {
		assert.equal(toolLabel("self"), "Rebuild V")
		assert.equal(toolLabel("install", ["vsl"]), "Install vsl")
		assert.equal(toolLabel("update"), "Update Modules")
		assert.equal(toolLabel("search", ["json", "parser"]), "Search: json parser")
	})

	it("tells tools from the project commands", () => {
		assert.ok(isToolKind("install"))
		assert.ok(!isToolKind("run"))
		assert.ok(changesModules.has("remove") && !changesModules.has("search"))
		assert.ok(changesCompiler.has("self"))
	})
})
