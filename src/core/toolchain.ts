// Finding the V compiler and asking it what it is. No `vscode` here: this runs
// under `node --test`, and later behind a language server for other editors.
import { execFile } from "node:child_process"
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"

/** Expands `~` and `${workspaceFolder}` in a configured path. */
export function expandPath(value: string, workspaceFolder?: string, home = os.homedir()): string {
	let expanded = value.trim().replace(/^~(?=$|[\\/])/, home)
	if (workspaceFolder) expanded = expanded.replace(/\$\{workspaceFolder\}/g, workspaceFolder)
	return expanded
}

export interface PathEnvironment {
	PATH?: string
	PATHEXT?: string
}

/** The first `name` on PATH, the way the shell would find it, or undefined.
 * On Windows each PATHEXT extension is tried, so `v` finds `v.exe`. */
export function findInPath(
	name: string,
	env: PathEnvironment = process.env,
	platform: NodeJS.Platform = process.platform,
	isFile: (file: string) => boolean = defaultIsFile,
): string | undefined {
	const windows = platform === "win32"
	const pathApi = windows ? path.win32 : path.posix
	const extensions = windows
		? ["", ...(env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean)]
		: [""]
	for (const raw of (env.PATH ?? "").split(windows ? ";" : ":")) {
		const directory = raw.trim().replace(/^"|"$/g, "")
		if (!directory) continue
		for (const extension of extensions) {
			const candidate = pathApi.join(directory, name + extension.toLowerCase())
			if (isFile(candidate)) return candidate
		}
	}
	return undefined
}

function defaultIsFile(file: string): boolean {
	try {
		return fs.statSync(file).isFile()
	} catch {
		return false
	}
}

/** The `v` to run: the configured path when there is one, else the first on PATH. */
export function resolveV(configured: string, workspaceFolder?: string): string | undefined {
	const expanded = expandPath(configured, workspaceFolder)
	if (!expanded) return findInPath("v")
	if (path.isAbsolute(expanded)) return expanded
	if (/[\\/]/.test(expanded)) return path.resolve(workspaceFolder ?? process.cwd(), expanded)
	return findInPath(expanded)
}

export interface VVersion {
	version: string
	commit?: string
}

/** Reads `v version` output, e.g. `V 0.5.2 8ef6ef3`. */
export function parseVVersion(output: string): VVersion | undefined {
	const match = /^\s*V\s+(\d+\.\d+(?:\.\d+)?)(?:\s+([0-9a-f]{6,40})\b)?/im.exec(output)
	if (!match?.[1]) return undefined
	return match[2] ? { version: match[1], commit: match[2] } : { version: match[1] }
}

export type VProbe =
	| ({ found: true; executable: string } & VVersion)
	| { found: false; executable?: string; problem: string; advice: string }

/** Runs `v version`. Never throws: a missing or broken compiler is a result. */
export function probeV(executable: string | undefined, timeoutMs = 15_000): Promise<VProbe> {
	if (!executable) {
		return Promise.resolve({
			found: false,
			problem: "No `v` on PATH.",
			advice: "Install V (https://github.com/vlang/v#installing-v-from-source) or set `vdev.executablePath`.",
		})
	}
	return new Promise((resolve) => {
		execFile(
			executable,
			["version"],
			{ timeout: timeoutMs, windowsHide: true },
			(error, stdout) => {
				const version = parseVVersion(String(stdout))
				if (version) return resolve({ found: true, executable, ...version })
				resolve({
					found: false,
					executable,
					problem: error
						? `\`${executable} version\` failed: ${error.message}`
						: "Unexpected `v version` output.",
					advice: "Check `vdev.executablePath`, or rebuild V with `v self`.",
				})
			},
		)
	})
}
