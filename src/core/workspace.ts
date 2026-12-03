// What kind of V folder is open. No `vscode` here.
import * as fs from "node:fs"
import * as path from "node:path"

/** True when `root` is a checkout of the V compiler itself (vlang/v or a fork):
 * the folder where the V Repo tab makes sense. */
export function isVRepository(
	root: string,
	exists: (file: string) => boolean = fs.existsSync,
): boolean {
	return (
		exists(path.join(root, "cmd", "v", "v.v")) &&
		exists(path.join(root, "vlib", "builtin")) &&
		exists(path.join(root, "vlib", "v", "compiler_errors_test.v"))
	)
}
