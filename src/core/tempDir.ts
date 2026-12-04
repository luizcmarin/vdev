/** The system's temporary folder by its long name. No `vscode` here.
 *
 * On Windows, `os.tmpdir()` often comes as an 8.3 short name
 * (`C:\Users\JOHNSM~1\AppData\Local\Temp`) when the user name is long or has
 * spaces. V and VS Code report the long name, so a file under the short one
 * would never match what they say about it. */

import * as fs from "node:fs"
import * as os from "node:os"

let cached: string | undefined

export function tempDir(): string {
	if (cached === undefined) {
		const tmp = os.tmpdir()
		try {
			cached = fs.realpathSync.native(tmp)
		} catch {
			cached = tmp
		}
	}
	return cached
}
