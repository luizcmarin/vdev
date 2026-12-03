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

async function main() {
	delete process.env.ELECTRON_RUN_AS_NODE
	const root = path.resolve(__dirname, "..")
	const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "vdev-test-"))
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
			extensionTestsPath: path.join(root, "out", "test", "smoke.integration.js"),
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
