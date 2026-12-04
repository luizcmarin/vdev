/** Debugging V: which C compiler builds the program, which debug adapter runs
 * it, and what each adapter is told. No `vscode` here.
 *
 * VDev has no debug adapter of its own. It builds the program with `-g` and
 * hands it to a debugger that already speaks the Debug Adapter Protocol:
 * GDB 14 or newer (`gdb -i=dap`) or LLVM's `lldb-dap`. Both read the `#line`
 * information V writes, so breakpoints, stepping and the call stack are in
 * the `.v` files. VDev's pretty printers (`debug/`) show V strings, arrays
 * and maps as values instead of C structs.
 */

import * as path from "node:path"
import { tempDir } from "./tempDir"

export type DebugAdapterKind = "gdb" | "lldb"

/** The C compiler a debug build passes as `-cc`; undefined for V's default.
 *
 * On Windows V builds with TCC unless told otherwise, and neither TCC nor
 * MSVC writes debug information GDB or LLDB can read there: a breakpoint in a
 * `.v` file never binds. Clang targeting MinGW (LLVM-MinGW) and GCC write
 * DWARF, so `auto` takes the first of them on PATH. Elsewhere V's default
 * compiler writes DWARF already. A named compiler always wins. */
export function debugCompiler(
	setting: string | undefined,
	platform: NodeJS.Platform,
	find: (name: string) => string | undefined,
): { cc?: string; missing?: boolean } {
	const chosen = (setting ?? "").trim()
	if (chosen && chosen !== "auto") return { cc: chosen }
	if (platform !== "win32") return {}
	const cc = ["clang", "gcc"].find((name) => find(name) !== undefined)
	return cc ? { cc } : { missing: true }
}

export const missingCompilerAdvice =
	"Debugging V on Windows needs a C compiler that writes DWARF debug information; TCC and MSVC do not. " +
	"Install LLVM-MinGW (`winget install MartinStorsjo.LLVM-MinGW.UCRT`, which also brings lldb-dap), " +
	"or put a MinGW gcc on PATH, or name a compiler in `vdev.debug.cc`."

/** The executable names each adapter goes by. */
export const adapterNames: Record<DebugAdapterKind, readonly string[]> = {
	gdb: ["gdb"],
	lldb: ["lldb-dap", "lldb-vscode"],
}

/** The order adapters are tried in for `auto`: LLDB is the system debugger on
 * macOS, GDB everywhere else. */
export function adapterOrder(
	setting: string | undefined,
	platform: NodeJS.Platform,
): DebugAdapterKind[] {
	if (setting === "gdb" || setting === "lldb") return [setting]
	return platform === "darwin" ? ["lldb", "gdb"] : ["gdb", "lldb"]
}

/** The major version in `gdb --version` output, e.g. 16 for `GNU gdb (GDB) 16.3`. */
export function parseGdbMajor(output: string): number | undefined {
	const match = /^GNU gdb\b.*?\s(\d+)\.\d+/m.exec(output)
	return match ? Number(match[1]) : undefined
}

/** GDB speaks DAP (`-i=dap`) from version 14 on, when it has Python. */
export const gdbDapMinimum = 14

/** Programs that ship a GDB of their own for their own use. That GDB works,
 * but it is there by chance: an update of the program can change or remove
 * it. Matched against the folders of the path. */
const gdbHosts: readonly [RegExp, string][] = [
	[/^inkscape$/i, "Inkscape"],
	[/^gimp(?:[\s-]?\d.*)?$/i, "GIMP"],
	[/^krita$/i, "Krita"],
	[/^scribus/i, "Scribus"],
	[/^octave/i, "GNU Octave"],
	[/^freecad/i, "FreeCAD"],
	[/^kicad$/i, "KiCad"],
	[/^qgis/i, "QGIS"],
]

/** The program a GDB came with, when it came with one (Inkscape, GIMP...);
 * undefined for a GDB installed as a tool (MSYS2, WinLibs, a distribution's
 * package). */
export function gdbBorrowedFrom(executable: string): string | undefined {
	for (const folder of executable.split(/[\\/]+/).slice(0, -1)) {
		const host = gdbHosts.find(([pattern]) => pattern.test(folder))
		if (host) return host[1]
	}
	return undefined
}

/** Where a GDB of its own is installed without going on PATH: MSYS2's
 * environments, in the order MSYS2 recommends them. */
export function knownGdbLocations(
	platform: NodeJS.Platform,
	env: Record<string, string | undefined> = process.env,
): string[] {
	if (platform !== "win32") return []
	const roots = [env.MSYS2_ROOT, "C:\\msys64", `${env.SystemDrive ?? "C:"}\\msys64`]
	const unique = [...new Set(roots.filter((root): root is string => Boolean(root)))]
	return unique.flatMap((root) =>
		["ucrt64", "clang64", "mingw64"].map((environment) =>
			path.win32.join(root, environment, "bin", "gdb.exe"),
		),
	)
}

/** The GDB to use: the configured one; else one on PATH that is a tool of its
 * own; else one at a known location; else the one on PATH that came with
 * another program. `exists` checks a known location. */
export function locateGdb(
	configured: string | undefined,
	platform: NodeJS.Platform,
	find: (name: string) => string | undefined,
	exists: (file: string) => boolean,
	env: Record<string, string | undefined> = process.env,
): string | undefined {
	if (configured) return configured
	const onPath = find("gdb")
	if (onPath && !gdbBorrowedFrom(onPath)) return onPath
	return knownGdbLocations(platform, env).find(exists) ?? onPath
}

/** How to install a GDB that belongs to the V setup. */
export function dedicatedGdbAdvice(platform: NodeJS.Platform): string {
	if (platform === "win32") {
		return (
			"Install a GDB of its own for V. MSYS2: `winget install MSYS2.MSYS2`, then in the MSYS2 UCRT64 shell " +
			"`pacman -S mingw-w64-ucrt-x86_64-gdb`; VDev finds it in `C:\\msys64\\ucrt64\\bin` without touching PATH. " +
			"Or WinLibs (`winget install BrechtSanders.WinLibs.POSIX.UCRT`), which also puts its gcc on PATH. " +
			"Or set `vdev.debug.gdbPath`."
		)
	}
	return "Install the `gdb` package of your distribution (version 14 or newer), or set `vdev.debug.gdbPath`."
}

export const missingAdapterAdvice =
	"Debugging needs GDB 14 or newer (with Python) or lldb-dap on PATH, or their paths in " +
	"`vdev.debug.gdbPath` / `vdev.debug.lldbDapPath`. On Windows, LLVM-MinGW brings lldb-dap; " +
	"on Linux, install the `gdb` package (or `lldb` for lldb-dap)."

/** How the adapter process starts. */
export function adapterCommand(
	kind: DebugAdapterKind,
	executable: string,
	printers: string,
): { command: string; args: string[] } {
	if (kind === "gdb") {
		// `-iex` runs before anything is loaded, so the printers are in place for
		// the first stop. Paths go through `source` verbatim: GDB reads the rest
		// of the line as the file name, spaces included.
		return {
			command: executable,
			args: ["-q", "-i=dap", "-iex", `source ${printers}`],
		}
	}
	return { command: executable, args: [] }
}

/** What a `v` debug configuration says, after VS Code substituted variables. */
export interface VLaunchRequest {
	/** The `.v` file, `.vsh` script or folder to build. */
	program: string
	args?: string[]
	cwd?: string
	env?: Record<string, string | null>
	stopOnEntry?: boolean
	/** More options for the debug build, e.g. `-d trace`. */
	buildArgs?: string[]
	/** For a test file: the test functions to keep (`-run-only`). */
	runOnly?: string[]
}

/** The `v` arguments of a debug build. */
export function debugBuildArgs(
	request: VLaunchRequest,
	output: string,
	cc: string | undefined,
	flags: { defines?: readonly string[]; extraArgs?: readonly string[] } = {},
): string[] {
	const args = ["-g", "-d", "panics_break_into_debugger"]
	if (cc) args.push("-cc", cc)
	for (const define of flags.defines ?? []) args.push("-d", define)
	args.push(...(flags.extraArgs ?? []), ...(request.buildArgs ?? []))
	if (request.runOnly && request.runOnly.length > 0) {
		args.push("-run-only", request.runOnly.join(","))
	}
	args.push("-o", output, request.program)
	return args
}

let builds = 0

/** Where a debug build is written: a fresh name in the temp folder each time,
 * so a program still running under a previous session is never overwritten. */
export function debugOutputPath(
	program: string,
	platform: NodeJS.Platform = process.platform,
	tmp: string = tempDir(),
): string {
	builds += 1
	// The target's own path rules, so a Windows path reads the same on any host.
	const paths = platform === "win32" ? path.win32 : path.posix
	const base = paths.basename(program).replace(/\.(?:vsh|v)$/, "") || "program"
	const name = `${base.replace(/[^\w.-]+/g, "_")}-${process.pid}-${builds}`
	return paths.join(tmp, "vdev-debug", platform === "win32" ? `${name}.exe` : name)
}

/** The launch arguments the adapter itself reads. Both adapters take
 * `program`, `args` and `cwd`; they differ in how the environment is given
 * and in how to stop at the start. */
export function adapterLaunch(
	kind: DebugAdapterKind,
	request: VLaunchRequest,
	binary: string,
	cwd: string,
	printers: string,
): Record<string, unknown> {
	const env = Object.entries(request.env ?? {})
	const launch: Record<string, unknown> = {
		program: binary,
		args: request.args ?? [],
		cwd,
	}
	if (kind === "gdb") {
		if (env.length > 0)
			launch.env = Object.fromEntries(env.filter(([, value]) => value !== null))
		if (request.stopOnEntry) launch.stopAtBeginningOfMainSubprogram = true
	} else {
		if (env.length > 0) {
			launch.env = env
				.filter(([, value]) => value !== null)
				.map(([key, value]) => `${key}=${value}`)
		}
		if (request.stopOnEntry) launch.stopOnEntry = true
		launch.initCommands = [`command script import "${printers.replace(/\\/g, "/")}"`]
	}
	return launch
}
