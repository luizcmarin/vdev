// Runs the V Repo checks (src/test/vrepo.integration.ts) in a real VS Code,
// opened on a checkout of vlang/v (or a fork) with its compiler built.
//
//   V_CHECKOUT=/path/to/v CODE_EXECUTABLE=/path/to/Code npm run test:vrepo
//
// V_CHECKOUT defaults to ../vlang next to this repository. Nothing is written
// to the checkout: the settings go to the test editor's own user-data folder,
// and only read-only commands run (git status, missdoc, check-md).
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { runTests } = require("@vscode/test-electron")

async function main() {
	delete process.env.ELECTRON_RUN_AS_NODE
	const root = path.resolve(__dirname, "..")
	const checkout = path.resolve(process.env.V_CHECKOUT || path.join(root, "..", "vlang"))
	if (!fs.existsSync(path.join(checkout, "cmd", "v", "v.v"))) {
		throw new Error(`${checkout} is not a checkout of vlang/v. Set V_CHECKOUT.`)
	}
	const temporary = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "vdev-vrepo-")))
	const userData = path.join(temporary, "user-data")
	fs.mkdirSync(path.join(userData, "User"), { recursive: true })
	fs.writeFileSync(
		path.join(userData, "User", "settings.json"),
		JSON.stringify({ "vdev.diagnostics.enabled": false, "git.enabled": false }),
	)
	try {
		await runTests({
			vscodeExecutablePath: process.env.CODE_EXECUTABLE || undefined,
			extensionDevelopmentPath: root,
			cachePath: path.join(root, "dist", ".vscode-test"),
			extensionTestsPath: path.join(root, "dist", "test", "vrepo.integration.js"),
			extensionTestsEnv: { TEST_WORKSPACE: checkout },
			launchArgs: [
				checkout,
				"--disable-workspace-trust",
				"--skip-welcome",
				"--skip-release-notes",
				`--user-data-dir=${userData}`,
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
