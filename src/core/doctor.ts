/** The Doctor: is this machine ready to build, run and debug V? No `vscode`
 * here.
 *
 * Two rules hold the module together:
 *
 *  - **Probe, never assume.** A tool's version comes from running it. What a
 *    setting says is the intention; what the machine answers is the fact, and
 *    the fact explains why a build broke.
 *  - **Degrade quietly.** A missing tool is a check with advice, never an
 *    exception, and the rest of the report still comes.
 */

import { execFile } from "node:child_process"
import * as fs from "node:fs"
import * as path from "node:path"
import {
	adapterNames,
	dedicatedGdbAdvice,
	gdbBorrowedFrom,
	gdbDapMinimum,
	locateGdb,
	missingAdapterAdvice,
	missingCompilerAdvice,
	parseGdbMajor,
} from "./debugSetup"
import { findInPath, type PathEnvironment, probeV, type VProbe } from "./toolchain"

export type CheckStatus = "ok" | "warning" | "error"

export interface DoctorCheck {
	label: string
	status: CheckStatus
	detail: string
	/** What to do about it; empty when the check passed. */
	advice: string
}

export interface DoctorFact {
	label: string
	value: string
}

export interface DoctorReport {
	checks: DoctorCheck[]
	facts: DoctorFact[]
	status: CheckStatus
	/** One line, for the top of the Doctor and the status bar tooltip. */
	verdict: string
}

/** What running a tool told us. */
export interface ToolProbe {
	path?: string
	/** The first line of its `--version`, when it answered. */
	banner?: string
	version?: string
	/** The rest of the answer, for tools whose kind shows later (`Target:`). */
	output?: string
}

export type ToolId = "git" | "cc" | "gcc" | "clang" | "tcc" | "msvc" | "gdb" | "lldbDap"

export interface DoctorFacts {
	platform: NodeJS.Platform
	arch: string
	v: VProbe
	/** `v env`, KEY to value; empty when it failed. */
	env: Record<string, string>
	tools: Partial<Record<ToolId, ToolProbe>>
}

/** Reads `v env`: one `KEY="value"` per line, with C escapes in the value. */
export function parseVEnv(output: string): Record<string, string> {
	const env: Record<string, string> = {}
	for (const line of output.split(/\r?\n/)) {
		const match = /^([A-Z][A-Z0-9_]*)=(".*")\s*$/.exec(line)
		if (!match) continue
		let value: string
		try {
			value = JSON.parse(match[2] as string) as string
		} catch {
			value = (match[2] as string).slice(1, -1)
		}
		env[match[1] as string] = value
	}
	return env
}

/** The first `x.y[.z]` in a tool's banner. */
export function versionIn(text: string): string | undefined {
	return /(\d+\.\d+(?:\.\d+)?(?:rc\d*)?)/.exec(text)?.[1]
}

/** True when `clang --version` (or a `gcc` that is clang) targets MinGW:
 * LLVM-MinGW, the toolchain that also brings `lldb-dap` on Windows. */
export function isMingwClang(output: string): boolean {
	return /^Target:\s*\S*(?:mingw|windows-gnu)/im.test(output)
}

function compilerName(id: "cc" | "gcc" | "clang", probe: ToolProbe): string {
	const output = `${probe.banner ?? ""}\n${probe.output ?? ""}`
	const clang = /clang version/i.test(output)
	let name = id === "clang" || !clang ? id : `${id} (clang)`
	if (clang && isMingwClang(output)) name += ", LLVM-MinGW"
	return `${name} ${probe.version ?? ""}`.trim()
}

const ok = (label: string, detail: string): DoctorCheck => ({
	label,
	status: "ok",
	detail,
	advice: "",
})

const weight = (status: CheckStatus) => (status === "error" ? 2 : status === "warning" ? 1 : 0)

/** The checks, the facts and the verdict, from what the probes found. */
export function doctorReport(facts: DoctorFacts): DoctorReport {
	const { tools, platform } = facts
	const windows = platform === "win32"
	const checks: DoctorCheck[] = []

	if (facts.v.found) {
		checks.push(
			ok(
				"V compiler",
				`V ${facts.v.version}${facts.v.commit ? ` ${facts.v.commit}` : ""} at ${facts.v.executable}`,
			),
		)
	} else {
		checks.push({
			label: "V compiler",
			status: "error",
			detail: facts.v.problem,
			advice: facts.v.advice,
		})
	}

	const compilers = (["tcc", "cc", "gcc", "clang", "msvc"] as const).filter(
		(id) => tools[id]?.version,
	)
	if (compilers.length > 0) {
		const names = compilers.map((id) => {
			const probe = tools[id] as ToolProbe
			if (id === "tcc") return `tcc ${probe.version}`
			if (id === "msvc") return `MSVC ${probe.version}`
			return compilerName(id, probe)
		})
		checks.push(ok("C compiler", names.join("; ")))
	} else {
		checks.push({
			label: "C compiler",
			status: "error",
			detail: "No C compiler answered (tcc, cc, gcc, clang or MSVC).",
			advice: windows
				? "V builds through C. V ships TCC in `thirdparty/tcc`: rebuild V from its folder with `makev.bat`, or install LLVM-MinGW (`winget install MartinStorsjo.LLVM-MinGW.UCRT`)."
				: "V builds through C. Install gcc or clang with your system's package manager.",
		})
	}

	if (windows) {
		if (tools.clang?.version || tools.gcc?.version) {
			checks.push(
				ok("Debug builds", "clang or gcc writes debug information GDB and LLDB read"),
			)
		} else {
			checks.push({
				label: "Debug builds",
				status: "warning",
				detail: "No clang or gcc on PATH: TCC and MSVC builds cannot be debugged.",
				advice: missingCompilerAdvice,
			})
		}
	}

	const gdbMajor = tools.gdb?.banner
		? parseGdbMajor(`${tools.gdb.banner}\n${tools.gdb.output ?? ""}`)
		: undefined
	const gdbReady = gdbMajor !== undefined && gdbMajor >= gdbDapMinimum
	const debuggers = [
		gdbMajor !== undefined
			? `GDB ${tools.gdb?.version ?? gdbMajor}${gdbReady ? "" : " (too old for DAP)"}`
			: "",
		tools.lldbDap?.path ? `lldb-dap ${tools.lldbDap.version ?? ""}`.trim() : "",
	].filter(Boolean)
	if (gdbReady || tools.lldbDap?.path) {
		checks.push(ok("Debugger", debuggers.join("; ")))
	} else {
		checks.push({
			label: "Debugger",
			status: "warning",
			detail:
				gdbMajor !== undefined
					? `GDB ${tools.gdb?.version ?? gdbMajor} has no DAP mode (needs ${gdbDapMinimum} or newer), and there is no lldb-dap.`
					: "Neither GDB nor lldb-dap answered.",
			advice: missingAdapterAdvice,
		})
	}

	// GDB on its own: lldb-dap may cover debugging, but the GDB printers and
	// `test:run` need GDB, and a GDB that came with another program can go
	// away with that program's next update.
	if (platform !== "darwin") {
		const gdbPath = tools.gdb?.path ?? ""
		const host = gdbPath ? gdbBorrowedFrom(gdbPath) : undefined
		const advice = dedicatedGdbAdvice(platform)
		if (gdbMajor === undefined) {
			checks.push({
				label: "GDB",
				status: "warning",
				detail: tools.lldbDap?.path
					? "No GDB found: debugging works through lldb-dap only."
					: "No GDB found.",
				advice,
			})
		} else if (!gdbReady) {
			checks.push({
				label: "GDB",
				status: "warning",
				detail: `GDB ${tools.gdb?.version ?? gdbMajor} at ${gdbPath} is too old: debugging needs ${gdbDapMinimum} or newer.`,
				advice,
			})
		} else if (host) {
			checks.push({
				label: "GDB",
				status: "warning",
				detail: `GDB ${tools.gdb?.version ?? gdbMajor} came with ${host} (${gdbPath}). It works, but ${host}'s next update can change or remove it.`,
				advice,
			})
		} else {
			checks.push(ok("GDB", `GDB ${tools.gdb?.version ?? gdbMajor} at ${gdbPath}`))
		}
	}

	if (tools.git?.version) {
		checks.push(ok("Git", `git ${tools.git.version}`))
	} else {
		checks.push({
			label: "Git",
			status: "warning",
			detail: "`git` is not on PATH.",
			advice: "VPM installs and updates modules with git, and `v self` reports the commit through it. Install it from https://git-scm.com.",
		})
	}

	const env = facts.env
	const factList: DoctorFact[] = [{ label: "System", value: `${platform} ${facts.arch}` }]
	if (facts.v.found) factList.push({ label: "V executable", value: facts.v.executable })
	for (const [key, label] of [
		["VROOT", "V home"],
		["VMODULES", "Modules (VMODULES)"],
		["VTMP", "Temporary files (VTMP)"],
		["VCACHE", "Cache (VCACHE)"],
		["VFLAGS", "VFLAGS"],
		["CC", "CC"],
	] as const) {
		const value = env[key]
		if (value) factList.push({ label, value })
	}
	for (const [id, label] of [
		["tcc", "TCC"],
		["gcc", "gcc"],
		["clang", "clang"],
		["msvc", "MSVC"],
		["gdb", "GDB"],
		["lldbDap", "lldb-dap"],
	] as const) {
		const probe = tools[id]
		if (probe?.path) factList.push({ label, value: probe.path })
	}

	const worst = checks.reduce<CheckStatus>(
		(current, check) => (weight(check.status) > weight(current) ? check.status : current),
		"ok",
	)
	return { checks, facts: factList, status: worst, verdict: verdictOf(checks, worst) }
}

function plural(count: number, word: string): string {
	return `${count} ${word}${count === 1 ? "" : "s"}`
}

function verdictOf(checks: readonly DoctorCheck[], worst: CheckStatus): string {
	if (worst === "ok") return `Ready: ${plural(checks.length, "check")} passed.`
	const errors = checks.filter((check) => check.status === "error").length
	const warnings = checks.filter((check) => check.status === "warning").length
	const parts = [
		errors ? plural(errors, "error") : "",
		warnings ? plural(warnings, "warning") : "",
	]
	return `${parts.filter(Boolean).join(" and ")} in ${plural(checks.length, "check")}.`
}

/** Runs a tool and keeps its answer; never rejects. */
export function runTool(
	executable: string,
	args: readonly string[],
	timeoutMs = 10_000,
): Promise<{ stdout: string; stderr: string; failed: boolean }> {
	return new Promise((resolve) => {
		execFile(
			executable,
			args,
			{ timeout: timeoutMs, windowsHide: true },
			(error, stdout, stderr) =>
				resolve({ stdout: String(stdout), stderr: String(stderr), failed: error !== null }),
		)
	})
}

/** `--version` of a tool found at `executable`. */
async function probeTool(
	executable: string | undefined,
	args: readonly string[] = ["--version"],
	timeoutMs?: number,
): Promise<ToolProbe | undefined> {
	if (!executable) return undefined
	const { stdout, stderr } = await runTool(executable, args, timeoutMs)
	const text = (stdout.trim() || stderr.trim()).replace(/\r/g, "")
	if (!text) return { path: executable }
	const [banner, ...rest] = text.split("\n")
	// `lldb-dap --version` starts with `lldb-dap: LLVM (http://llvm.org/):`.
	const version = versionIn(banner as string) ?? versionIn(text)
	return {
		path: executable,
		banner: banner as string,
		...(version ? { version } : {}),
		output: rest.join("\n"),
	}
}

export interface DoctorOptions {
	/** The `v` to examine; undefined when none was found. */
	v: string | undefined
	platform?: NodeJS.Platform
	arch?: string
	env?: PathEnvironment & Record<string, string | undefined>
	/** `vdev.debug.gdbPath` and `vdev.debug.lldbDapPath`, when set. */
	gdbPath?: string
	lldbDapPath?: string
	timeoutMs?: number
}

function isFile(file: string): boolean {
	try {
		return fs.statSync(file).isFile()
	} catch {
		return false
	}
}

/** Runs every probe, in parallel, and builds the report. */
export async function runDoctor(options: DoctorOptions): Promise<DoctorReport> {
	const platform = options.platform ?? process.platform
	const env = options.env ?? process.env
	const windows = platform === "win32"
	const find = (name: string) => findInPath(name, env, platform)
	const timeout = options.timeoutMs

	const [v, envOutput] = await Promise.all([
		probeV(options.v, timeout),
		options.v ? runTool(options.v, ["env"], timeout ?? 30_000) : Promise.resolve(undefined),
	])
	const vEnv = envOutput && !envOutput.failed ? parseVEnv(envOutput.stdout) : {}
	const vroot = vEnv.VROOT ?? (options.v ? path.dirname(options.v) : undefined)
	const bundledTcc = vroot
		? path.join(vroot, "thirdparty", "tcc", windows ? "tcc.exe" : "tcc")
		: undefined
	const tccPath = bundledTcc && fs.existsSync(bundledTcc) ? bundledTcc : find("tcc")
	const vswhere = windows
		? path.join(
				env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)",
				"Microsoft Visual Studio",
				"Installer",
				"vswhere.exe",
			)
		: undefined

	const lldbDap = options.lldbDapPath || adapterNames.lldb.map(find).find(Boolean)
	const [git, cc, gcc, clang, tcc, msvc, gdb, lldb] = await Promise.all([
		probeTool(find("git"), ["--version"], timeout),
		windows ? undefined : probeTool(find("cc"), ["--version"], timeout),
		probeTool(find("gcc"), ["--version"], timeout),
		probeTool(find("clang"), ["--version"], timeout),
		probeTool(tccPath, ["-v"], timeout),
		vswhere && fs.existsSync(vswhere)
			? probeTool(
					vswhere,
					[
						"-latest",
						"-products",
						"*",
						"-requires",
						"Microsoft.VisualStudio.Component.VC.Tools.x86.x64",
						"-property",
						"catalog_productDisplayVersion",
					],
					timeout,
				)
			: undefined,
		probeTool(locateGdb(options.gdbPath, platform, find, isFile, env), ["--version"], timeout),
		probeTool(lldbDap, ["--version"], timeout),
	])
	const tools: Partial<Record<ToolId, ToolProbe>> = {}
	const entries: [ToolId, ToolProbe | undefined][] = [
		["git", git],
		["cc", cc],
		["gcc", gcc],
		["clang", clang],
		["tcc", tcc],
		["msvc", msvc],
		["gdb", gdb],
		["lldbDap", lldb],
	]
	for (const [id, probe] of entries) if (probe) tools[id] = probe
	return doctorReport({ platform, arch: options.arch ?? process.arch, v, env: vEnv, tools })
}
