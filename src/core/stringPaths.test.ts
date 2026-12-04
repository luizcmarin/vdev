import * as assert from "node:assert/strict"
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import { describe, it } from "node:test"
import { findVmodRoot, pathEntries, resolveVPath, vStringPathAt } from "./stringPaths"
import { stringOpenedBefore } from "./vSource"

/** The typed path at the `|` marker of `source`. */
function at(source: string): string | undefined {
	const offset = source.indexOf("|")
	return vStringPathAt(source.slice(0, offset) + source.slice(offset + 1), offset)
}

describe("stringOpenedBefore", () => {
	const inside = (line: string) => {
		const offset = line.indexOf("|")
		return stringOpenedBefore(line.slice(0, offset) + line.slice(offset + 1), offset)
	}

	it("finds the quote of the string around the column", () => {
		assert.equal(inside("x := 'abc|"), 5)
		assert.equal(inside('x := "a\\"b|'), 5)
		assert.equal(inside("x := r'a\\|"), 6)
	})

	it("is undefined in code, comments, runes and interpolations", () => {
		assert.equal(inside("x := 'abc' + y|"), undefined)
		assert.equal(inside("x := 1 // 'abc|"), undefined)
		assert.equal(inside("x := `'`|"), undefined)
		assert.equal(inside("x := 'a ${b.|"), undefined)
	})

	it("is back in the string after an interpolation closes", () => {
		assert.equal(inside("x := 'a ${b} c|"), 5)
		assert.equal(inside("x := 'a ${m['k']} c|"), 5)
	})
})

describe("vStringPathAt", () => {
	it("offers paths in compile-time calls and directives", () => {
		assert.equal(at("const logo = $embed_file('assets/lo|')"), "assets/lo")
		assert.equal(at("return $tmpl('templates/|')"), "templates/")
		assert.equal(at('#include "@VMODROOT/c/|"'), "@VMODROOT/c/")
		assert.equal(at("#flag -I @VMODROOT/inc|"), "@VMODROOT/inc")
		assert.equal(at("#flag -lm|"), undefined)
	})

	it("offers paths in file functions of os and in image loaders", () => {
		assert.equal(at("data := os.read_file('data/|') or { '' }"), "data/")
		assert.equal(at("os.cp('a.txt', 'b|')"), "b")
		assert.equal(
			at("img := app.gg.create_image(os.resource_abs_path('assets/sh|'))"),
			"assets/sh",
		)
		assert.equal(at("img := ctx.create_image('x|')"), "x")
	})

	it("stays quiet in other strings", () => {
		assert.equal(at("println('hello wo|')"), undefined)
		assert.equal(at("@['/index|']"), undefined)
		assert.equal(at("name := 'assets/|'"), undefined)
		assert.equal(at("os.read_file(dir + '/x|')"), undefined)
		assert.equal(at("os.getenv('HO|')"), undefined)
		assert.equal(at("os.read_file('${dir}/|')"), undefined)
		assert.equal(at("// os.read_file('|')"), undefined)
	})

	it("offers paths in any string that already reads as one", () => {
		assert.equal(at("path := './conf|'"), "./conf")
		assert.equal(at("path := '../|'"), "../")
		assert.equal(at("path := '@VMODROOT/|'"), "@VMODROOT/")
		assert.equal(at("path := '~/.con|'"), "~/.con")
	})

	it("reads the call across lines", () => {
		assert.equal(at("os.write_file(\n\t'out/|',\n\tdata)"), "out/")
	})
})

describe("resolveVPath", () => {
	const base = path.resolve("/proj/src")
	const roots = {
		vmodRoot: path.resolve("/proj"),
		vexeRoot: path.resolve("/v"),
		home: path.resolve("/home/u"),
	}

	it("starts relative paths at the file's folder", () => {
		assert.deepEqual(resolveVPath("assets/sh", base, roots), {
			dir: path.join(base, "assets"),
			partial: "sh",
		})
		assert.deepEqual(resolveVPath("", base, roots), { dir: base, partial: "" })
		assert.deepEqual(resolveVPath("../", base, roots), {
			dir: path.resolve("/proj"),
			partial: "",
		})
	})

	it("expands @VMODROOT, @VEXEROOT and ~", () => {
		assert.equal(resolveVPath("@VMODROOT/c/", base, roots)?.dir, path.resolve("/proj/c"))
		assert.equal(resolveVPath("@VEXEROOT/vlib/", base, roots)?.dir, path.resolve("/v/vlib"))
		assert.equal(resolveVPath("~/x", base, roots)?.dir, path.resolve("/home/u"))
		assert.equal(resolveVPath("@VEXEROOT/", base, { home: roots.home }), undefined)
	})

	it("keeps absolute paths absolute", () => {
		assert.equal(resolveVPath("/etc/ho", base, roots)?.dir, path.resolve("/etc"))
	})
})

describe("findVmodRoot and pathEntries", () => {
	it("find the nearest v.mod and list a folder, folders first", () => {
		const root = fs.mkdtempSync(path.join(os.tmpdir(), "vdev-paths-"))
		try {
			fs.writeFileSync(path.join(root, "v.mod"), "Module {}")
			const deep = path.join(root, "a", "b")
			fs.mkdirSync(deep, { recursive: true })
			fs.mkdirSync(path.join(root, "assets"))
			fs.writeFileSync(path.join(root, "app.v"), "")
			fs.writeFileSync(path.join(root, ".hidden"), "")
			assert.equal(findVmodRoot(deep), root)
			assert.equal(
				findVmodRoot(path.parse(root).root, () => false),
				undefined,
			)
			assert.deepEqual(
				pathEntries(root, "a").map((entry) => entry.name),
				["a", "assets", "app.v"],
			)
			assert.deepEqual(
				pathEntries(root, ".").map((entry) => entry.name),
				[".hidden"],
			)
			assert.deepEqual(pathEntries(path.join(root, "missing"), ""), [])
		} finally {
			fs.rmSync(root, { recursive: true, force: true })
		}
	})
})
