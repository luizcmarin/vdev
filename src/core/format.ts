/** Formatting with `v fmt`. No `vscode` here.
 *
 * The text goes to a temporary file with the document's own name (so `v fmt`
 * treats a `.vsh` or a `_test.v` as such) and `v fmt` prints the formatted
 * source. A file that does not parse is left as it is.
 */

import { execFile } from "node:child_process"
import * as fs from "node:fs"
import * as path from "node:path"
import { launchCommand } from "./runner"
import { tempDir } from "./tempDir"

export interface FormatResult {
	/** The formatted text, when `v fmt` succeeded. */
	text?: string
	/** Why it did not, in `v fmt`'s words. */
	problem?: string
}

let counter = 0

export function formatWithV(
	executable: string,
	fileName: string,
	text: string,
	timeoutMs = 20_000,
): Promise<FormatResult> {
	const dir = fs.mkdtempSync(path.join(tempDir(), `vdev-fmt-${process.pid}-${counter++}-`))
	const name = /\.(?:v|vsh|vv)$/.test(fileName) ? path.basename(fileName) : "untitled.v"
	const file = path.join(dir, name)
	fs.writeFileSync(file, text)
	const launch = launchCommand(executable, ["fmt", file])
	return new Promise((resolve) => {
		execFile(
			launch.command,
			launch.args,
			{
				cwd: dir,
				windowsHide: true,
				windowsVerbatimArguments: launch.verbatim,
				timeout: timeoutMs,
				maxBuffer: 64 * 1024 * 1024,
				env: { ...process.env, VCOLORS: "never" },
			},
			(error, stdout, stderr) => {
				fs.rmSync(dir, { recursive: true, force: true })
				if (error) {
					const problem = String(stderr || stdout || error.message)
						.replace(/\x1b\[[0-9;]*m/g, "")
						.trim()
					resolve({ problem: problem.split(/\r?\n/).slice(0, 5).join("\n") })
				} else {
					resolve({ text: String(stdout) })
				}
			},
		)
	})
}
