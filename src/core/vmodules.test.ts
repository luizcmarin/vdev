import * as assert from "node:assert/strict"
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import { after, before, describe, it } from "node:test"
import {
	installedModules,
	type LocalModule,
	localModules,
	moduleFolders,
	resolveDependencies,
	vmodulesPath,
} from "./vmodules"

let root: string

function write(relative: string, text = ""): void {
	const file = path.join(root, ...relative.split("/"))
	fs.mkdirSync(path.dirname(file), { recursive: true })
	fs.writeFileSync(file, text)
}

before(() => {
	root = fs.mkdtempSync(path.join(os.tmpdir(), "vdev-vmodules-"))
	// The VPM folder.
	write(
		"vmodules/markdown/v.mod",
		"Module {\n\tname: 'markdown'\n\tversion: '0.2.0'\n\tdescription: 'Markdown'\n}\n",
	)
	write("vmodules/markdown/markdown.v", "module markdown\n")
	write("vmodules/spytheman/vtray/vtray.v", "module vtray\n")
	write("vmodules/.cache/x.v", "")
	write("vmodules/empty/README.md", "")
	// A project.
	write(
		"project/v.mod",
		"Module {\n\tname: 'app'\n\tdependencies: ['markdown', 'spytheman.vtray', 'local_dep', 'missing@1.0']\n}\n",
	)
	write("project/main.v", "module main\n\nfn main() {}\n")
	write("project/util/strings.v", "module util\n")
	write("project/util/strings_test.v", "module util\n")
	write("project/util/deep/x.v", "module deep\n")
	write(
		"project/modules/local_dep/v.mod",
		"Module {\n\tname: 'local_dep'\n\tversion: '1.2.3'\n}\n",
	)
	write("project/modules/local_dep/dep.v", "module local_dep\n")
	write("project/.git/hooks/x.v", "")
	write("project/docs/readme.md", "")
})

after(() => fs.rmSync(root, { recursive: true, force: true }))

describe("vmodulesPath", () => {
	it("takes the first folder of VMODULES", () => {
		assert.equal(vmodulesPath({ VMODULES: "/a/b:/c" }, "/home/u", ":"), "/a/b")
	})

	it("falls back to ~/.vmodules", () => {
		assert.equal(vmodulesPath({}, "/home/u", ":"), path.join("/home/u", ".vmodules"))
		assert.equal(
			vmodulesPath({ VMODULES: "" }, "/home/u", ":"),
			path.join("/home/u", ".vmodules"),
		)
	})
})

describe("installedModules", () => {
	it("lists modules and the modules inside an author's folder", () => {
		const modules = installedModules(path.join(root, "vmodules"))
		assert.deepEqual(
			modules.map((module) => [module.importPath, module.version, module.description]),
			[
				["markdown", "0.2.0", "Markdown"],
				["spytheman.vtray", "", ""],
			],
		)
	})

	it("is empty for a folder that does not exist", () => {
		assert.deepEqual(installedModules(path.join(root, "nowhere")), [])
	})
})

describe("resolveDependencies", () => {
	it("finds each dependency in the project's modules, then in VMODULES", () => {
		const project = path.join(root, "project")
		const resolved = resolveDependencies(
			["markdown", "spytheman.vtray", "local_dep", "missing@1.0"],
			project,
			path.join(root, "vmodules"),
		)
		assert.deepEqual(
			resolved.map((dependency) => [
				dependency.name,
				dependency.dir && path.relative(root, dependency.dir).split(path.sep).join("/"),
				dependency.installedVersion,
			]),
			[
				["markdown", "vmodules/markdown", "0.2.0"],
				["spytheman.vtray", "vmodules/spytheman/vtray", undefined],
				["local_dep", "project/modules/local_dep", "1.2.3"],
				["missing", undefined, undefined],
			],
		)
		assert.equal(resolved[3]?.version, "1.0")
	})
})

describe("localModules", () => {
	it("lists every folder with V files, without VPM's modules and hidden folders", () => {
		const modules = localModules(path.join(root, "project"))
		assert.deepEqual(
			modules.map((module) => [
				module.name,
				module.relative,
				module.files.map((file) => path.basename(file)),
			]),
			[
				["main", "", ["main.v"]],
				["util", "util", ["strings.v", "strings_test.v"]],
				["util.deep", "util/deep", ["x.v"]],
			],
		)
	})

	it("names the root after the module it declares", () => {
		const modules = localModules(path.join(root, "vmodules", "markdown"))
		assert.equal(modules[0]?.name, "markdown")
	})
})

describe("moduleFolders", () => {
	const module = (name: string, relative: string): LocalModule => ({
		name,
		relative,
		dir: relative,
		files: [],
	})
	const shape = (folders: ReturnType<typeof moduleFolders>): unknown[] =>
		folders.map((folder) => [folder.label, folder.module?.name ?? null, shape(folder.children)])

	it("groups the programs of a project by the folders they are in", () => {
		const folders = moduleFolders([
			module("main", ""),
			module("main", "examples/web/server"),
			module("main", "examples/web/client"),
			module("main", "examples/hello"),
			module("util", "util"),
			module("util.deep", "util/deep"),
			module("main", "tools/gen/cmd"),
		])
		assert.deepEqual(shape(folders), [
			[
				"examples",
				null,
				[
					["hello", "main", []],
					[
						"web",
						null,
						[
							["client", "main", []],
							["server", "main", []],
						],
					],
				],
			],
			["tools/gen/cmd", "main", []],
			["util", "util", [["deep", "util.deep", []]]],
		])
	})

	it("leaves the root's own module to the caller", () => {
		assert.deepEqual(moduleFolders([module("main", "")]), [])
	})
})
