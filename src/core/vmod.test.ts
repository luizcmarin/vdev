import * as assert from "node:assert/strict"
import { describe, it } from "node:test"
import { parseDependency, parseVMod } from "./vmod"

describe("parseVMod", () => {
	it("reads the fields of a v.mod", () => {
		const vmod = parseVMod(`Module {
	name: 'ved'
	author: 'medvednikov'
	version: '0.0.4'
	repo_url: 'https://github.com/vlang/ved'
	description: "An editor"
	license: 'GPL3'
	dependencies: ['vsl', "https://github.com/x/y@v1.2.0"]
}
`)
		assert.ok(vmod)
		assert.equal(vmod.name, "ved")
		assert.equal(vmod.version, "0.0.4")
		assert.equal(vmod.author, "medvednikov")
		assert.equal(vmod.repoUrl, "https://github.com/vlang/ved")
		assert.equal(vmod.description, "An editor")
		assert.equal(vmod.license, "GPL3")
		assert.deepEqual(vmod.dependencies, ["vsl", "https://github.com/x/y@v1.2.0"])
	})

	it("keeps `//` inside strings and drops comments", () => {
		const vmod = parseVMod(`// the manifest
Module {
	name: 'x' // the name
	repo_url: 'https://example.com/x'
	// dependencies: ['old']
	dependencies: [
		'a', // first
		'b',
	]
}`)
		assert.equal(vmod?.repoUrl, "https://example.com/x")
		assert.deepEqual(vmod?.dependencies, ["a", "b"])
	})

	it("reads escaped quotes and empty lists", () => {
		const vmod = parseVMod("Module {\n\tdescription: 'it\\'s V'\n\tdependencies: []\n}")
		assert.equal(vmod?.description, "it's V")
		assert.deepEqual(vmod?.dependencies, [])
		assert.equal(vmod?.name, "")
	})

	it("refuses what is not a Module", () => {
		assert.equal(parseVMod("name: 'x'"), undefined)
		assert.equal(parseVMod(""), undefined)
	})
})

describe("parseDependency", () => {
	it("takes a registered name as it is", () => {
		assert.deepEqual(parseDependency("vsl"), {
			spec: "vsl",
			name: "vsl",
			url: false,
			folders: [["vsl"]],
		})
	})

	it("puts author.name in author/name, normalized like VPM", () => {
		assert.deepEqual(parseDependency("Spytheman.V-Tray").folders, [["spytheman", "v_tray"]])
	})

	it("splits off a version", () => {
		const dependency = parseDependency("vsl@^0.1.50")
		assert.equal(dependency.name, "vsl")
		assert.equal(dependency.version, "^0.1.50")
	})

	it("finds the repository of a git URL", () => {
		const dependency = parseDependency("https://github.com/vlang/Pdf-Gen.git@v1.0.0")
		assert.equal(dependency.url, true)
		assert.equal(dependency.name, "https://github.com/vlang/Pdf-Gen.git")
		assert.equal(dependency.version, "v1.0.0")
		assert.deepEqual(dependency.folders, [["pdf_gen"], ["vlang", "pdf_gen"]])
	})

	it("does not read the @ of an ssh URL as a version", () => {
		const dependency = parseDependency("git@github.com:vlang/ui.git")
		assert.equal(dependency.url, true)
		assert.equal(dependency.version, undefined)
		assert.deepEqual(dependency.folders, [["ui"], ["vlang", "ui"]])
	})
})
