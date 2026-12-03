import * as assert from "assert"
import * as fs from "fs"
import * as os from "os"
import * as path from "path"
import { afterEach, beforeEach, describe, it } from "node:test"
import {
	CompilerOverlay,
	isInside,
	projectRoot,
	relativeForCompiler,
	removeTree,
	samePath,
} from "./overlay"

let scratch: string

function write(file: string, text: string): void {
	fs.mkdirSync(path.dirname(file), { recursive: true })
	fs.writeFileSync(file, text)
}

beforeEach(() => {
	scratch = fs.mkdtempSync(path.join(os.tmpdir(), "v-overlay-test-"))
})

afterEach(() => {
	removeTree(scratch)
})

describe("compiler overlay", () => {
	it("finds the project root at the nearest v.mod", () => {
		write(path.join(scratch, "p", "v.mod"), "Module {}")
		fs.mkdirSync(path.join(scratch, "p", "src", "deep"), { recursive: true })
		assert.ok(
			samePath(projectRoot(path.join(scratch, "p", "src", "deep")), path.join(scratch, "p")),
		)
		assert.ok(samePath(projectRoot(path.join(scratch, "loose")), path.join(scratch, "loose")))
	})

	it("is the project itself when no buffer is unsaved", () => {
		const overlay = new CompilerOverlay(path.join(scratch, "mirror"))
		const view = overlay.view(scratch, scratch, new Map())
		assert.strictEqual(view.mirrored, false)
		assert.ok(samePath(view.cwd, scratch))
		assert.strictEqual(fs.existsSync(path.join(scratch, "mirror")), false)
	})

	it("mirrors buffers, links the rest, and maps paths both ways", () => {
		const project = path.join(scratch, "p")
		write(path.join(project, "v.mod"), "Module {}")
		write(path.join(project, "main.v"), "module main // on disk")
		write(path.join(project, "helper.v"), "module main")
		write(path.join(project, "util", "util.v"), "module util")
		const overlay = new CompilerOverlay(path.join(scratch, "mirror"))
		const main = path.join(project, "main.v")
		const view = overlay.view(project, project, new Map([[main, "module main // buffer"]]))
		assert.strictEqual(view.mirrored, true)
		assert.strictEqual(
			fs.readFileSync(path.join(view.cwd, "main.v"), "utf8"),
			"module main // buffer",
		)
		assert.strictEqual(fs.readFileSync(path.join(view.cwd, "helper.v"), "utf8"), "module main")
		assert.ok(fs.lstatSync(path.join(view.cwd, "util")).isSymbolicLink())
		assert.strictEqual(
			fs.readFileSync(path.join(view.cwd, "util", "util.v"), "utf8"),
			"module util",
		)
		assert.strictEqual(view.toCompiler(main), "main.v")
		assert.strictEqual(view.toCompiler(path.join(project, "util", "util.v")), "util/util.v")
		assert.ok(samePath(view.toReal("./helper.v"), path.join(project, "helper.v")))
		assert.ok(
			samePath(
				view.toReal(path.join(view.cwd, "util", "util.v")),
				path.join(project, "util", "util.v"),
			),
		)
		// The project itself is untouched.
		assert.strictEqual(fs.readFileSync(main, "utf8"), "module main // on disk")
		overlay.dispose()
	})

	it("follows a later buffer change and a file the project dropped", () => {
		const project = path.join(scratch, "p")
		write(path.join(project, "main.v"), "a")
		write(path.join(project, "gone.v"), "b")
		const overlay = new CompilerOverlay(path.join(scratch, "mirror"))
		const main = path.join(project, "main.v")
		let view = overlay.view(project, project, new Map([[main, "one"]]))
		assert.ok(fs.existsSync(path.join(view.cwd, "gone.v")))
		fs.unlinkSync(path.join(project, "gone.v"))
		view = overlay.view(project, project, new Map([[main, "two"]]))
		assert.strictEqual(fs.readFileSync(path.join(view.cwd, "main.v"), "utf8"), "two")
		assert.strictEqual(fs.existsSync(path.join(view.cwd, "gone.v")), false)
		overlay.dispose()
	})

	it("mirrors the directories on the way to a nested buffer", () => {
		const project = path.join(scratch, "p")
		write(path.join(project, "v.mod"), "Module {}")
		write(path.join(project, "src", "app.v"), "disk")
		write(path.join(project, "lib", "x.v"), "lib")
		const overlay = new CompilerOverlay(path.join(scratch, "mirror"))
		const app = path.join(project, "src", "app.v")
		const view = overlay.view(project, path.join(project, "src"), new Map([[app, "buffer"]]))
		assert.strictEqual(fs.readFileSync(path.join(view.cwd, "app.v"), "utf8"), "buffer")
		assert.ok(fs.existsSync(path.join(view.cwd, "..", "v.mod")))
		assert.ok(fs.lstatSync(path.join(view.cwd, "..", "lib")).isSymbolicLink())
		overlay.dispose()
	})

	it("never deletes the project through a link when the mirror is removed", () => {
		const project = path.join(scratch, "p")
		write(path.join(project, "main.v"), "a")
		write(path.join(project, "keep", "precious.v"), "do not delete")
		const overlay = new CompilerOverlay(path.join(scratch, "mirror"))
		overlay.view(project, project, new Map([[path.join(project, "main.v"), "b"]]))
		overlay.dispose()
		assert.strictEqual(fs.existsSync(path.join(scratch, "mirror")), false)
		assert.strictEqual(
			fs.readFileSync(path.join(project, "keep", "precious.v"), "utf8"),
			"do not delete",
		)
		assert.strictEqual(fs.readFileSync(path.join(project, "main.v"), "utf8"), "a")
	})

	it("prunes mirrors of sessions that have ended, and keeps live ones", () => {
		const parent = path.join(scratch, "mirrors")
		const project = path.join(scratch, "p")
		write(path.join(project, "keep.v"), "kept")
		fs.mkdirSync(path.join(parent, "999999999", "abc"), { recursive: true })
		fs.symlinkSync(project, path.join(parent, "999999999", "abc", "link"), "junction")
		fs.mkdirSync(path.join(parent, String(process.pid)))
		CompilerOverlay.pruneStale(parent)
		assert.strictEqual(fs.existsSync(path.join(parent, "999999999")), false)
		assert.ok(fs.existsSync(path.join(parent, String(process.pid))))
		assert.strictEqual(fs.readFileSync(path.join(project, "keep.v"), "utf8"), "kept")
	})

	it("ignores buffers outside the project", () => {
		const overlay = new CompilerOverlay(path.join(scratch, "mirror"))
		const view = overlay.view(
			path.join(scratch, "p"),
			path.join(scratch, "p"),
			new Map([[path.join(scratch, "other.v"), "x"]]),
		)
		assert.strictEqual(view.mirrored, false)
	})

	it("relates paths the way the compiler takes them", () => {
		assert.strictEqual(
			relativeForCompiler(path.join(scratch, "a"), path.join(scratch, "a", "b", "c.v")),
			"b/c.v",
		)
		assert.ok(isInside(path.join(scratch, "a", "b"), path.join(scratch, "a")))
		assert.ok(!isInside(path.join(scratch, "ab"), path.join(scratch, "a")))
	})
})
