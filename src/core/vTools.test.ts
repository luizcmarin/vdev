import * as assert from "node:assert/strict"
import * as path from "node:path"
import { describe, it } from "node:test"
import { demangle, parseProfile } from "./profile"
import { jsonToV, pascalCase, snakeCase } from "./jsonToV"
import {
	cNameCandidates,
	findCDefinition,
	newProjectArgs,
	parseSkills,
	parseWhere,
	playgroundUrl,
	projectNameProblem,
} from "./vTools"

describe("command lines of the Tools tab", () => {
	it("makes projects, gg ones from the bin template", () => {
		assert.deepEqual(newProjectArgs("demo", "web"), ["new", "--web", "demo"])
		assert.deepEqual(newProjectArgs("demo", "gg", true), [
			"new",
			"--bin",
			"--agents-md",
			"demo",
		])
		assert.equal(projectNameProblem("my_app"), undefined)
		assert.match(projectNameProblem("my-app") ?? "", /underscores/)
	})

	it("puts the code in the playground URL, base64 and escaped", () => {
		const url = playgroundUrl("println('ç')")
		const encoded = new URL(url).searchParams.get("base64") ?? ""
		assert.equal(Buffer.from(encoded, "base64").toString("utf8"), "println('ç')")
		assert.ok(!url.slice(url.indexOf("=") + 1).includes("+"))
	})
})

describe("readers", () => {
	it("reads v where", () => {
		const cwd = path.resolve("/p")
		const hits = parseWhere(
			"C:\\x\\a.v:11: fn fib(n int) int\n.\\b.v:3: struct User\nnoise\n",
			cwd,
		)
		assert.deepEqual(
			hits.map((hit) => [hit.line, hit.text]),
			[
				[10, "fn fib(n int) int"],
				[2, "struct User"],
			],
		)
		assert.equal(hits[1]?.file, path.resolve(cwd, ".\\b.v"))
	})

	it("reads v skills list", () => {
		const output =
			"bundled in C:\\v\\vlib\\v\\skills\n\nv-lang\n\tThe V language rules.\n\tSKILL.md\n\tstatus: not installed\nv-mcp\n\tUsing the MCP server.\n\tstatus: installed (project)\n"
		assert.deepEqual(parseSkills(output), [
			{ name: "v-lang", description: "The V language rules.", installed: false },
			{ name: "v-mcp", description: "Using the MCP server.", installed: true },
		])
	})

	it("reads a profile, hottest first, with V names", () => {
		const text = [
			"           139          0.552ms          0.006ms           3968ns builtin__map__set ",
			"        392809        219.296ms         14.490ms            558ns main__fib ",
			"             1          0.003ms          0.000ms           2700ns main__User__greet ",
		].join("\n")
		const entries = parseProfile(text)
		assert.deepEqual(
			entries.map((entry) => [entry.vName, entry.calls]),
			[
				["fib", 392809],
				["map.set", 139],
				["User.greet", 1],
			],
		)
		assert.deepEqual(demangle("os__File__write"), {
			vName: "os.File.write",
			symbol: "write",
			module: "os",
			receiver: "File",
		})
		assert.equal(demangle("fib").vName, "fib")
	})

	it("finds a function in generated C, not its prototype", () => {
		const c =
			"i64 fib(i64 n);\nstring User__greet(main__User u);\n\ni64 fib(i64 n) {\n\treturn n;\n}\nstring User__greet(main__User u) {\n}\n"
		assert.equal(findCDefinition(c, cNameCandidates("main", "fib")), 3)
		assert.equal(findCDefinition(c, cNameCandidates("main", "greet", "User")), 6)
		assert.equal(
			findCDefinition(
				"int wmain(int argc, wchar_t** argv) {\n",
				cNameCandidates("main", "main"),
			),
			0,
		)
		assert.deepEqual(cNameCandidates("os", "write", "File"), [
			"os__File__write",
			"os__File_write",
		])
	})
})

describe("jsonToV", () => {
	it("names fields and types as V wants them", () => {
		assert.equal(snakeCase("userName"), "user_name")
		assert.equal(snakeCase("HTTPServer"), "http_server")
		assert.equal(snakeCase("type"), "type_")
		assert.equal(snakeCase("2fa"), "f_2fa")
		assert.equal(pascalCase("user-items"), "UserItems")
	})

	it("makes nested structs, options and attributes", () => {
		const json = JSON.stringify({
			id: 1,
			userName: "ana",
			score: 9.5,
			big: 5_000_000_000,
			tags: ["a"],
			address: { city: "X" },
			friends: [{ id: 2, nick: "b" }, { id: 3 }],
		})
		assert.equal(
			jsonToV(json),
			[
				"import json2",
				"",
				"struct Root {",
				"\tid        int",
				"\tuser_name string @[json: 'userName']",
				"\tscore     f64",
				"\tbig       i64",
				"\ttags      []string",
				"\taddress   Address",
				"\tfriends   []Friend",
				"}",
				"",
				"struct Address {",
				"\tcity string",
				"}",
				"",
				"struct Friend {",
				"\tid   int",
				"\tnick ?string",
				"}",
				"",
				"// data := json2.decode[Root](text)!",
				"",
			].join("\n"),
		)
	})

	it("escapes the JSON name inside the attribute's string", () => {
		const v = jsonToV(JSON.stringify({ "it's\\$x": 1 }))
		assert.ok(v.includes(String.raw`@[json: 'it\'s\\\$x']`), v)
	})

	it("refuses JSON that has no struct", () => {
		assert.throws(() => jsonToV("[1, 2]"), /plain values/)
		assert.throws(() => jsonToV("3"), /single value/)
		assert.throws(() => jsonToV("{"), SyntaxError)
		assert.match(jsonToV('[{"a": 1}]', "Item"), /json2\.decode\[\[\]Item\]\(text\)/)
	})
})
