// Runs the run/debug/test checks (src/test/run.integration.ts) in a real VS
// Code, with a real V compiler, GDB and lldb-dap.
//
//   V_BINARY=/path/to/v npm run test:run
//   TEST_PROJECT=/path/to/a/v/project npm run test:run   (only the Testing view, on that project)
//
// V_BINARY defaults to `v` on PATH; GDB 14+ and lldb-dap are looked up on PATH
// by the extension itself, and a debugger that is missing is reported as
// skipped. The editor runs with its own user-data and extensions directories.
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
	const temporary = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "vdev-run-")))
	const external = process.env.TEST_PROJECT ? path.resolve(process.env.TEST_PROJECT) : undefined
	const workspace = external ?? path.join(temporary, "project")
	// User settings of the throwaway editor, so nothing is written into an
	// external project.
	write(
		path.join(temporary, "user-data", "User", "settings.json"),
		JSON.stringify({ "vdev.executablePath": resolveV(), "vdev.diagnostics.enabled": false }),
	)
	if (!external) {
		write(
			path.join(workspace, ".vscode", "tasks.json"),
			JSON.stringify({
				version: "2.0.0",
				tasks: [
					{
						type: "vdev",
						command: "check",
						target: "bad",
						label: "check bad",
						problemMatcher: ["$vdev"],
					},
				],
			}),
		)
		write(path.join(workspace, "v.mod"), "Module {\n\tname: 'calc'\n\tversion: '0.0.1'\n}\n")
		write(path.join(workspace, "calc.v"), [
			"module main",
			"",
			"struct Point {",
			"\tx int",
			"\ty int",
			"}",
			"",
			"fn add(a int, b int) int {",
			"\treturn a + b",
			"}",
			"",
			"fn main() {",
			"\tname := 'hello V'",
			"\tnums := [1, 2, 3]",
			"\tpts := [Point{1, 2}]",
			"\tmut ages := map[string]int{}",
			"\tages['bob'] = 42",
			"\ttotal := add(nums[0], nums[2])",
			"\tprintln('${name} ${total} ${pts.len} ${ages.len}')",
			"}",
		])
		write(path.join(workspace, "calc_test.v"), [
			"module main",
			"",
			"fn test_add() {",
			"\tsum := add(1, 2)",
			"\tassert sum == 3",
			"}",
			"",
			"fn test_bad() {",
			"\tassert add(2, 2) == 5",
			"}",
			"",
			"fn test_boom() {",
			"\ta := []int{}",
			"\tprintln(a[3])",
			"}",
			"",
			"fn test_after() {",
			"}",
		])
	}
	try {
		await runTests({
			vscodeExecutablePath: process.env.CODE_EXECUTABLE || undefined,
			extensionDevelopmentPath: root,
			cachePath: path.join(root, "dist", ".vscode-test"),
			extensionTestsPath: path.join(root, "dist", "test", "run.integration.js"),
			extensionTestsEnv: {
				TEST_WORKSPACE: workspace,
				TEST_EXTERNAL: external ? "1" : "",
			},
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
