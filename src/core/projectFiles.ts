/** Finding V files and modules on disk. No `vscode` here. */

import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"

/** Directories never searched for files, references or modules. */
export const skippedDirectories = new Set([
	".git",
	"node_modules",
	".vmodules",
	".vscode",
	"out",
	"dist",
])

/** Directories holding `.v` files under `dir`, as module names, `depth` deep. */
export function collectModules(
	dir: string,
	prefix: string,
	into: Set<string>,
	depth: number,
): void {
	let entries: fs.Dirent[]
	try {
		entries = fs.readdirSync(dir, { withFileTypes: true })
	} catch {
		return
	}
	for (const entry of entries) {
		if (!entry.isDirectory() || entry.name.startsWith(".")) continue
		if (skippedDirectories.has(entry.name) || !/^[A-Za-z_]\w*$/.test(entry.name)) continue
		if (entry.name === "tests" || entry.name === "testdata") continue
		const full = path.join(dir, entry.name)
		const name = prefix ? `${prefix}.${entry.name}` : entry.name
		let hasSource = false
		try {
			hasSource = fs
				.readdirSync(full)
				.some((file) => file.endsWith(".v") && !file.endsWith("_test.v"))
		} catch {
			continue
		}
		if (hasSource) into.add(name)
		if (depth > 1) collectModules(full, name, into, depth - 1)
	}
}

/** The modules a V compiler can import, sorted: its `vlib` and the VPM folder
 * (`VMODULES`, else `~/.vmodules`). */
export function compilerModules(executable: string, env = process.env): string[] {
	const modules = new Set<string>()
	let real = executable
	try {
		real = fs.realpathSync(executable)
	} catch {
		// Unresolvable: use the path as given.
	}
	collectModules(path.join(path.dirname(real), "vlib"), "", modules, 2)
	collectModules(env.VMODULES || path.join(os.homedir(), ".vmodules"), "", modules, 2)
	return [...modules].sort()
}

/** Every `.v` and `.vsh` file under `root`, skipping build and VCS folders. */
export function listVFiles(root: string, limit = 5000): string[] {
	const files: string[] = []
	const walk = (dir: string) => {
		if (files.length >= limit) return
		let entries: fs.Dirent[]
		try {
			entries = fs.readdirSync(dir, { withFileTypes: true })
		} catch {
			return
		}
		for (const entry of entries) {
			if (entry.name.startsWith(".") || skippedDirectories.has(entry.name)) continue
			const full = path.join(dir, entry.name)
			if (entry.isDirectory()) walk(full)
			else if (entry.name.endsWith(".v") || entry.name.endsWith(".vsh")) files.push(full)
			if (files.length >= limit) return
		}
	}
	walk(root)
	return files
}
