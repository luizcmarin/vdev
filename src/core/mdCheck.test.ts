import * as assert from "node:assert/strict"
import { describe, it } from "node:test"
import {
	checkMarkdown,
	exampleSource,
	markdownLines,
	matchGlob,
	needsFormatCheck,
	parseMarkdown,
	refLink,
	skippedByCheckMd,
} from "./mdCheck"

const problems = (text: string) =>
	checkMarkdown(text).map((p) => `${p.line + 1}:${p.start}-${p.end} ${p.severity}: ${p.message}`)

describe("checkMarkdown line length", () => {
	it("counts bytes like V, and errors only on prose", () => {
		const accents = "ã".repeat(60) // 120 bytes, 60 characters
		assert.deepEqual(problems(`${accents}\n`), [
			"1:50-60 error: must be less than 100 characters, actual: 120",
		])
	})

	it("uses the limits of code, examples and tables, as warnings", () => {
		const text = [
			"```text",
			"x".repeat(121),
			"```",
			"```v",
			"y".repeat(121),
			"```",
			"|" + "z".repeat(160),
		].join("\n")
		assert.deepEqual(problems(text), [
			"2:120-121 warning: code lines must be less than 120 characters, actual: 121",
			"5:120-121 warning: example lines must be less than 120 characters, actual: 121",
			"7:160-161 warning: table lines must be less than 160 characters, actual: 161",
		])
	})

	it("measures a link line after `https`, or whole when it has only `http`", () => {
		const prefix = "a".repeat(30)
		const secure = `${prefix} https://${"b".repeat(250)}`
		const plain = `http://${"c".repeat(250)}`
		assert.deepEqual(problems(`${secure}\n${plain}\n`), [
			"1:286-289 warning: link lines must be less than 250 characters, actual: 253",
			"2:250-257 warning: link lines must be less than 250 characters, actual: 257",
		])
	})

	it("measures the opening fence as prose and the closing one as code", () => {
		const text = ["```v " + "x".repeat(100), "```" + " ".repeat(118)].join("\n")
		const found = checkMarkdown(text)
			.filter((p) => p.code === "line-length")
			.map((p) => `${p.line + 1}:${p.start}-${p.end} ${p.severity}: ${p.message}`)
		assert.equal(found.length, 2)
		assert.match(found[0]!, /^1:100-105 error: must be less than 100/)
		assert.match(found[1]!, /^2:120-121 warning: example lines/)
	})
})

describe("checkMarkdown anchors", () => {
	it("finds broken links, duplicated targets and unused duplicates", () => {
		const text = [
			"# Título com Acentuação",
			"[a](#nao-existe) [b](#título-com-acentuação) [c](#dup)",
			"## Dup",
			"## Dup",
			'<a id="solo"/>',
			'<a id="solo"/>',
		].join("\n")
		assert.deepEqual(problems(text), [
			"2:0-16 error: no link target found for existing link [a](#nao-existe)",
			"3:0-6 error: multiple link targets of existing link (#dup)",
			"4:0-6 error: multiple link targets of existing link (#dup)",
			"5:0-14 warning: multiple link target for non existing link (#solo)",
			"6:0-14 warning: multiple link target for non existing link (#solo)",
		])
	})

	it("ignores links and headings inside code blocks", () => {
		const text = ["```text", "[x](#missing)", "# not a heading", "```"].join("\n")
		assert.deepEqual(problems(text), [])
	})

	it("derives anchors like create_ref_link", () => {
		assert.equal(refLink(" Hello, World_2 - ok "), "hello-world_2---ok")
		assert.equal(refLink("Example :"), "example-")
		assert.equal(refLink("Ação"), "ação")
	})
})

describe("fences", () => {
	it("reads the words after ```v like check-md", () => {
		const text = [
			"```v",
			"a",
			"```",
			"```v nofmt",
			"```",
			"```v oksyntax bogus",
			"```",
			"```vml",
			"```",
			"```v ignore",
			"```",
		].join("\n")
		const { examples } = parseMarkdown(markdownLines(text))
		assert.deepEqual(
			examples.map((e) => [e.start, e.end, e.command]),
			[
				[0, 2, "compile"],
				[3, 4, "nofmt compile"],
				[5, 6, "oksyntax bogus"],
				[9, 10, "ignore"],
			],
		)
		assert.deepEqual(problems(text), [
			'6:14-19 error: unrecognized command: "bogus", use one of: wip/ignore/compile/failcompile/okfmt/nofmt/oksyntax/badsyntax/cgen/globals/live/shared',
		])
		assert.deepEqual(
			examples.map((e) => needsFormatCheck(e)),
			[true, false, true, false],
		)
		assert.equal(exampleSource(examples[0]!), "a\n")
	})

	it("treats indented fences as text and ```v inside a block as content", () => {
		const text = ["   ```v", "x", "   ```", "```text", "```v", "```", "```v", "y", "```"]
		const { examples } = parseMarkdown(text)
		assert.deepEqual(
			examples.map((e) => [e.start, e.end, e.body]),
			[[6, 8, ["y"]]],
		)
	})

	it("does not format-check an example left open at the end", () => {
		const { examples } = parseMarkdown(["```v", "fn main() {"])
		assert.equal(examples[0]?.end, -1)
		assert.equal(needsFormatCheck(examples[0]!), false)
	})
})

describe("vcheckignore", () => {
	it("matches globs like V's match_glob", () => {
		assert.ok(matchGlob("a/b/SKILL.md", "*/SKILL.md"))
		assert.ok(matchGlob("x.md", "?.md"))
		assert.ok(matchGlob("b.md", "[abc].md"))
		assert.ok(!matchGlob("d.md", "[abc].md"))
		assert.ok(matchGlob("d.md", "[^abc].md"))
		assert.ok(!matchGlob("README.md", "*.txt"))
	})

	it("skips what check-md skips when scanning the repository", () => {
		const ignores: Record<string, string> = {
			"/repo/vlib/v/skills": "# comment\n*/SKILL.md\n",
			"/repo": "docs/old/\n/top.md\nnotes.md # trailing comment\n",
		}
		const skipped = (file: string) =>
			skippedByCheckMd(file, "/repo", (dir) => ignores[dir])?.pattern
		assert.equal(skipped("/repo/vlib/v/skills/v-lang/SKILL.md"), "*/SKILL.md")
		assert.equal(skipped("/repo/vlib/v/skills/v-lang/references/x.md"), undefined)
		assert.equal(skipped("/repo/a/docs/old/page.md"), "docs/old/")
		assert.equal(skipped("/repo/top.md"), "/top.md")
		assert.equal(skipped("/repo/sub/top.md"), undefined)
		assert.equal(skipped("/repo/deep/notes.md"), "notes.md")
		assert.equal(skipped("/repo/vlib/thirdparty/x/README.md"), "/thirdparty/")
		assert.equal(skipped("C:\\repo\\CHANGELOG.md"), "CHANGELOG")
		assert.equal(skipped("/repo/README.md"), undefined)
	})
})
