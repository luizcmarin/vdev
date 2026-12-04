// Runs src/test/*.integration.ts in a real VS Code with a real V compiler.
//
//   V_BINARY=/path/to/v CODE_EXECUTABLE=/path/to/Code npm run test:vscode
//
// V_BINARY defaults to `v` on PATH. CODE_EXECUTABLE defaults to a downloaded
// VS Code. The editor gets its own user-data and extensions directories, so the
// user's installation (and any other V extension in it) is never touched.
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { spawnSync } = require("node:child_process")
const zlib = require("node:zlib")
const { runTests } = require("@vscode/test-electron")

function resolveV() {
	const candidate = process.env.V_BINARY || "v"
	if (path.isAbsolute(candidate)) return candidate
	const lookup = spawnSync(process.platform === "win32" ? "where" : "which", [candidate], {
		encoding: "utf8",
	})
	if (lookup.status !== 0) throw new Error(`Cannot find ${candidate}. Set V_BINARY.`)
	return lookup.stdout.trim().split(/\r?\n/)[0]
}

function write(file, text) {
	fs.mkdirSync(path.dirname(file), { recursive: true })
	fs.writeFileSync(file, text)
}

/** A minimal RGB PNG, painted by `color(x, y)`, for the Image to SVG test. */
function png(width, height, color) {
	const crcTable = Array.from({ length: 256 }, (_, n) => {
		let c = n
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
		return c >>> 0
	})
	const crc = (bytes) => {
		let c = 0xffffffff
		for (const byte of bytes) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8)
		return (c ^ 0xffffffff) >>> 0
	}
	const chunk = (type, data) => {
		const length = Buffer.alloc(4)
		length.writeUInt32BE(data.length)
		const body = Buffer.concat([Buffer.from(type, "ascii"), data])
		const sum = Buffer.alloc(4)
		sum.writeUInt32BE(crc(body))
		return Buffer.concat([length, body, sum])
	}
	const header = Buffer.alloc(13)
	header.writeUInt32BE(width, 0)
	header.writeUInt32BE(height, 4)
	header[8] = 8 // bit depth
	header[9] = 2 // RGB
	const rows = []
	for (let y = 0; y < height; y++) {
		rows.push(Buffer.from([0]))
		for (let x = 0; x < width; x++) rows.push(Buffer.from(color(x, y)))
	}
	return Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		chunk("IHDR", header),
		chunk("IDAT", zlib.deflateSync(Buffer.concat(rows))),
		chunk("IEND", Buffer.alloc(0)),
	])
}

async function main() {
	delete process.env.ELECTRON_RUN_AS_NODE
	const root = path.resolve(__dirname, "..")
	const temporary = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "vdev-test-")))
	const workspace = path.join(temporary, "project")
	write(
		path.join(workspace, ".vscode", "settings.json"),
		JSON.stringify({
			"vdev.executablePath": resolveV(),
			"vdev.actions": [
				{ tab: "Project", label: "Notes", file: "notes.md" },
				{ tab: "Tools", label: "Broken" },
			],
			"vdev.hiddenActions": ["Project: Watch"],
		}),
	)
	write(
		path.join(workspace, "v.mod"),
		"Module {\n\tname: 'smoke'\n\tversion: '0.0.1'\n\tdependencies: ['nothere@1.0']\n}\n",
	)
	write(
		path.join(workspace, "main.v"),
		"module main\n\n// TODO: smoke marker\nfn main() {\n\tprintln('// FIXME: not a comment')\n}\n",
	)
	write(
		path.join(workspace, "lib", "util.v"),
		"module lib\n\npub fn one() int {\n\treturn 1\n}\n",
	)
	write(path.join(workspace, "notes.md"), "# Notes\n")
	// Two example programs with one function copied: the Project view groups
	// them under examples/, and Duplicates finds the copy.
	for (const [name, total] of [
		["one", "total"],
		["two", "acc"],
	]) {
		write(
			path.join(workspace, "examples", name, "main.v"),
			[
				"module main",
				"",
				"fn sum(items []int, factor int) int {",
				`\tmut ${total} := 0`,
				"\tfor i, item in items {",
				"\t\tif item > 10 && i % 2 == 0 {",
				`\t\t\t${total} += item * factor`,
				"\t\t} else {",
				`\t\t\t${total} -= item`,
				"\t\t}",
				"\t}",
				`\treturn ${total}`,
				"}",
				"",
				"fn main() {",
				"\tprintln(sum([1, 2, 30], 2))",
				"}",
				"",
			].join("\n"),
		)
	}
	// Phase 4: colors, an embedded file, C interop, veb routes, a template.
	write(
		path.join(workspace, "extras", "extras.v"),
		[
			"module extras",
			"",
			"import gg",
			"",
			"#flag -I @VMODROOT/c",
			'#include "lib.h"',
			'#include "@VMODROOT/c/missing.h"',
			"",
			"fn C.add(a int, b int) int",
			"",
			"const red = gg.rgb(255, 0, 0)",
			"const blue = gg.Color{r: 0, g: 0, b: 255}",
			"const notes = $embed_file('../notes.md')",
			"",
			"pub fn sum() int {",
			"\treturn C.add(1, 2)",
			"}",
			"",
		].join("\n"),
	)
	// Phase 6: the grammar's V scopes, check-md in Markdown, Image to SVG.
	write(
		path.join(workspace, "extras", "grammar.v"),
		[
			"module extras",
			"",
			"@[heap]",
			"struct Point {",
			"\tx int",
			"}",
			"",
			"fn comptime_os() string {",
			"\t$if windows {",
			"\t\treturn @FN",
			"\t}",
			"\treturn 'other'",
			"}",
			"",
		].join("\n"),
	)
	write(
		path.join(workspace, "docs", "guide.md"),
		[
			"# Guide",
			"",
			"See [the start](#guide) and [nowhere](#missing).",
			"",
			"x".repeat(101),
			"",
			"```v oksyntax bogus",
			"fn main() {}",
			"```",
			"",
			"```v",
			"fn main(){",
			"println( 'hi' )",
			"}",
			"```",
			"",
			"```v",
			"fn main() {",
			"\tprintln('ok')",
			"}",
			"```",
			"",
		].join("\n"),
	)
	write(path.join(workspace, "docs", ".vcheckignore"), "skipped.md\n")
	write(path.join(workspace, "docs", "skipped.md"), "y".repeat(150) + "\n")
	fs.mkdirSync(path.join(workspace, "art"), { recursive: true })
	fs.writeFileSync(
		path.join(workspace, "art", "logo.png"),
		png(48, 40, (x, y) =>
			x >= 12 && x < 36 && y >= 10 && y < 30 ? [20, 30, 200] : [255, 255, 255],
		),
	)
	write(path.join(workspace, "c", "lib.h"), "#pragma once\n\nint add(int a, int b);\n")
	write(
		path.join(workspace, "web", "routes.v"),
		[
			"module web",
			"",
			"import veb",
			"",
			"pub struct Context {",
			"\tveb.Context",
			"}",
			"",
			"pub struct App {}",
			"",
			"pub fn (app &App) index(mut ctx Context) veb.Result {",
			"\treturn ctx.text('home')",
			"}",
			"",
			"@['/items'; post]",
			"pub fn (app &App) add_item(mut ctx Context) veb.Result {",
			"\treturn ctx.text('added')",
			"}",
			"",
			"@['/items/:id']",
			"pub fn (app &App) item(mut ctx Context, id int) veb.Result {",
			"\treturn ctx.text('item')",
			"}",
			"",
		].join("\n"),
	)
	write(
		path.join(workspace, "templates", "index.html"),
		"<ul>\n@for item in items\n<li>@{item.name}</li>\n@end\n</ul>\n@include 'footer.html'\n",
	)
	try {
		await runTests({
			vscodeExecutablePath: process.env.CODE_EXECUTABLE || undefined,
			extensionDevelopmentPath: root,
			cachePath: path.join(root, "dist", ".vscode-test"),
			extensionTestsPath: path.join(root, "dist", "test", "smoke.integration.js"),
			launchArgs: [
				workspace,
				"--disable-workspace-trust",
				"--skip-welcome",
				"--skip-release-notes",
				`--user-data-dir=${path.join(temporary, "user-data")}`,
				`--extensions-dir=${path.join(temporary, "extensions")}`,
			],
		})
	} finally {
		fs.rmSync(temporary, { recursive: true, force: true, maxRetries: 3 })
	}
}

main().catch((error) => {
	console.error(error)
	process.exit(1)
})
