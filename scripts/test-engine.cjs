// Runs the language checks (src/test/engine.integration.ts) in a real VS Code,
// with a real V compiler and no language server.
//
//   V_BINARY=/path/to/v CODE_EXECUTABLE=/path/to/Code npm run test:engine
//
// V_BINARY defaults to `v` on PATH. CODE_EXECUTABLE defaults to a downloaded
// VS Code. The editor runs with its own user-data and extensions directories,
// so the user's installation (and any other V extension in it) is never touched.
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

function write(file, lines) {
	fs.mkdirSync(path.dirname(file), { recursive: true })
	fs.writeFileSync(file, Array.isArray(lines) ? lines.join("\n") + "\n" : lines)
}

async function main() {
	delete process.env.ELECTRON_RUN_AS_NODE
	const root = path.resolve(__dirname, "..")
	const temporary = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "vdev-engine-")))
	const workspace = path.join(temporary, "project")
	write(
		path.join(workspace, ".vscode", "settings.json"),
		JSON.stringify({
			"vdev.executablePath": resolveV(),
			"vdev.diagnostics.delay": 300,
		}),
	)
	write(path.join(workspace, "v.mod"), "Module {\n\tname: 'engine'\n\tversion: '0.0.1'\n}\n")
	write(path.join(workspace, "main.v"), [
		"module main",
		"",
		"import util",
		"import strings",
		"",
		"fn main() {",
		"\tp := Point{1, 2}",
		"\td := p.dist(Point{3, 4})",
		"\tn := util.twice(d)",
		"\tprintln(n)",
		"\tprintln(helper())",
		"\tmask := 0xFF",
		"\tprintln(mask)",
		"\told()",
		"}",
	])
	write(path.join(workspace, "helper.v"), [
		"module main",
		"",
		"// Point is a place.",
		"struct Point {",
		"\tx int",
		"\ty int",
		"}",
		"",
		"// dist measures the distance.",
		"fn (p Point) dist(o Point) int {",
		"\treturn (p.x - o.x) + (p.y - o.y)",
		"}",
		"",
		"fn helper() string {",
		"\treturn 'h'",
		"}",
		"",
		"@[deprecated: 'use helper']",
		"fn old() {}",
	])
	write(path.join(workspace, "util", "util.v"), [
		"module util",
		"",
		"// twice doubles n.",
		"pub fn twice(n int) int {",
		"\treturn n * 2",
		"}",
	])
	try {
		await runTests({
			vscodeExecutablePath: process.env.CODE_EXECUTABLE || undefined,
			extensionDevelopmentPath: root,
			cachePath: path.join(root, "dist", ".vscode-test"),
			extensionTestsPath: path.join(root, "dist", "test", "engine.integration.js"),
			extensionTestsEnv: { TEST_WORKSPACE: workspace },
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
