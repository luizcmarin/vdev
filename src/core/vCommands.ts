/** The V command lines behind Run, Build, Test, Watch, Check, Vet and Format,
 * and the build profiles that change them. No `vscode` here.
 *
 * Every way to run something (the Run Main lens, the panel, the command
 * palette, `tasks.json`) ends in one of these command lines, so the same
 * button always means the same `v ...`.
 */

import * as fs from "node:fs"
import * as path from "node:path"
import { declaresMain, moduleName } from "./vSource"

export type VCommandKind = "run" | "build" | "test" | "watch" | "check" | "vet" | "fmt"

export const vCommandKinds: readonly VCommandKind[] = [
	"run",
	"build",
	"test",
	"watch",
	"check",
	"vet",
	"fmt",
]

/** The commands a build profile changes. Check, Vet and Format ignore it. */
export function usesProfile(kind: VCommandKind): boolean {
	return kind === "run" || kind === "build" || kind === "test" || kind === "watch"
}

/** How to build: one entry of the profile picker. */
export interface BuildProfile {
	name: string
	/** `-g`: debug information, V source lines in backtraces. */
	debug?: boolean
	/** `-prod`: optimized. */
	prod?: boolean
	/** `-cc <compiler>`. */
	cc?: string
	/** `-os <target>`, to cross-compile. */
	os?: string
	/** `-gc <mode>`, e.g. `none` or `boehm_full_opt`. */
	gc?: string
	/** `-autofree`. */
	autofree?: boolean
	/** Each one `-d <flag>`. */
	defines?: string[]
	/** Any other compiler option, passed as written. */
	args?: string[]
}

export const builtinProfiles: readonly BuildProfile[] = [
	{ name: "Default" },
	{ name: "Debug", debug: true },
	{ name: "Release", prod: true },
]

/** The compiler options a profile stands for. */
export function profileArgs(profile: BuildProfile | undefined): string[] {
	if (!profile) return []
	const args: string[] = []
	if (profile.debug) args.push("-g")
	if (profile.prod) args.push("-prod")
	if (profile.cc) args.push("-cc", profile.cc)
	if (profile.os) args.push("-os", profile.os)
	if (profile.gc) args.push("-gc", profile.gc)
	if (profile.autofree) args.push("-autofree")
	for (const define of profile.defines ?? []) args.push("-d", define)
	args.push(...(profile.args ?? []))
	return args
}

/** One line describing what a profile adds, for pickers and tooltips. */
export function describeProfile(profile: BuildProfile): string {
	const args = profileArgs(profile)
	return args.length > 0 ? args.join(" ") : "V's defaults"
}

const strings = (value: unknown): string[] | undefined =>
	Array.isArray(value) && value.every((item) => typeof item === "string")
		? (value as string[])
		: undefined
const text = (value: unknown): string | undefined =>
	typeof value === "string" && value.trim() ? value.trim() : undefined

/** The built-in profiles plus the user's (`vdev.profiles`). A user profile
 * with a built-in's name replaces it; an entry that is not a profile is
 * skipped and reported in `problems`. */
export function allProfiles(configured: unknown): { profiles: BuildProfile[]; problems: string[] } {
	const profiles = builtinProfiles.map((profile) => ({ ...profile }))
	const problems: string[] = []
	for (const [index, raw] of (Array.isArray(configured) ? configured : []).entries()) {
		if (typeof raw !== "object" || raw === null) {
			problems.push(`vdev.profiles[${index}] is not an object.`)
			continue
		}
		const entry = raw as Record<string, unknown>
		const name = text(entry.name)
		if (!name) {
			problems.push(`vdev.profiles[${index}] has no name.`)
			continue
		}
		const profile: BuildProfile = { name }
		if (entry.debug === true) profile.debug = true
		if (entry.prod === true) profile.prod = true
		if (entry.autofree === true) profile.autofree = true
		const cc = text(entry.cc)
		if (cc) profile.cc = cc
		const target = text(entry.os)
		if (target) profile.os = target
		const gc = text(entry.gc)
		if (gc) profile.gc = gc
		const defines = strings(entry.defines)
		if (defines) profile.defines = defines
		const args = strings(entry.args)
		if (args) profile.args = args
		const existing = profiles.findIndex((other) => other.name === name)
		if (existing >= 0) profiles[existing] = profile
		else profiles.push(profile)
	}
	return { profiles, problems }
}

export interface VCommandOptions {
	profile?: BuildProfile
	/** Arguments for the program itself (Run and Watch). */
	programArgs?: string[]
	/** Test functions to run, by name or glob (Test). */
	runOnly?: string[]
	/** Print one line per test function (Test). */
	stats?: boolean
	/** Folder for `-coverage` counters (Test). */
	coverageDir?: string
}

/** The arguments after `v` for a command on `target` (a file or a folder, as
 * the compiler should see it from the working directory). */
export function vCommandArgs(
	kind: VCommandKind,
	target: string,
	options: VCommandOptions = {},
): string[] {
	const profile = usesProfile(kind) ? profileArgs(options.profile) : []
	switch (kind) {
		case "run":
			return [...profile, "run", target, ...(options.programArgs ?? [])]
		case "build":
			return [...profile, target]
		case "test": {
			const args = [...profile]
			if (options.stats) args.push("-stats")
			if (options.coverageDir) args.push("-coverage", options.coverageDir)
			args.push("test", target)
			if (options.runOnly && options.runOnly.length > 0) {
				args.push("-run-only", options.runOnly.join(","))
			}
			return args
		}
		case "watch":
			return ["watch", "--clear", ...profile, "run", target, ...(options.programArgs ?? [])]
		case "check":
			return ["-check", target]
		case "vet":
			return ["vet", target]
		case "fmt":
			return ["fmt", "-w", target]
	}
}

/** What the user sees for a command, e.g. `Run`, `Build (Release)`. */
export function commandLabel(kind: VCommandKind, profile?: BuildProfile): string {
	const base = {
		run: "Run",
		build: "Build",
		test: "Test",
		watch: "Watch",
		check: "Check",
		vet: "Vet",
		fmt: "Format",
	}[kind]
	return usesProfile(kind) && profile && profile.name !== "Default"
		? `${base} (${profile.name})`
		: base
}

function readText(file: string): string | undefined {
	try {
		return fs.readFileSync(file, "utf8")
	} catch {
		return undefined
	}
}

/** The program a file belongs to, as V must be told to build it.
 *
 * A `.vsh` script and a `fn main` file alone in its folder are programs by
 * themselves. When other files of `module main` sit beside it, they are one
 * program and V is given the folder, the way `v run .` builds it. Test files
 * never count: V leaves them out of a build. */
export function programTarget(
	file: string,
	list: (dir: string) => string[] = (dir) => {
		try {
			return fs.readdirSync(dir)
		} catch {
			return []
		}
	},
	read: (file: string) => string | undefined = readText,
): string {
	if (file.endsWith(".vsh")) return file
	const dir = path.dirname(file)
	const siblings = list(dir).filter(
		(name) =>
			name.endsWith(".v") &&
			!name.endsWith("_test.v") &&
			path.join(dir, name) !== path.join(dir, path.basename(file)),
	)
	const partners = siblings.filter((name) => {
		const source = read(path.join(dir, name))
		return source !== undefined && moduleName(source) === "main" && !declaresMain(source)
	})
	return partners.length > 0 ? dir : file
}

/** `target` as the compiler should see it from `cwd`: relative when inside
 * it (`.` for `cwd` itself), else absolute. Short command lines read better
 * in the terminal and in task labels. */
export function targetFrom(cwd: string, target: string): string {
	const relative = path.relative(cwd, target)
	if (relative === "") return "."
	if (relative.startsWith("..") || path.isAbsolute(relative)) return target
	return relative.split(path.sep).join("/")
}

/** V's own tools: the toolchain and VPM. They take no target and no profile;
 * `args` are module names or search words. */
export type VToolKind =
	| "self"
	| "up"
	| "doctor"
	| "install"
	| "update"
	| "upgrade"
	| "remove"
	| "outdated"
	| "search"
	| "why"

export const vToolKinds: readonly VToolKind[] = [
	"self",
	"up",
	"doctor",
	"install",
	"update",
	"upgrade",
	"remove",
	"outdated",
	"search",
	"why",
]

/** The tools that change which modules are installed. */
export const changesModules: ReadonlySet<VToolKind> = new Set([
	"install",
	"update",
	"upgrade",
	"remove",
])

/** The tools that replace the V compiler itself. */
export const changesCompiler: ReadonlySet<VToolKind> = new Set(["self", "up"])

export function isToolKind(value: unknown): value is VToolKind {
	return vToolKinds.includes(value as VToolKind)
}

/** The arguments after `v` for a tool. */
export function vToolArgs(kind: VToolKind, args: readonly string[] = []): string[] {
	return [kind, ...args]
}

/** What the user sees for a tool, e.g. `Rebuild V`, `Install vsl`. */
export function toolLabel(kind: VToolKind, args: readonly string[] = []): string {
	const names = args.join(" ")
	switch (kind) {
		case "self":
			return "Rebuild V"
		case "up":
			return "Update V"
		case "doctor":
			return "V Doctor"
		case "install":
			return names ? `Install ${names}` : "Install"
		case "update":
			return names ? `Update ${names}` : "Update Modules"
		case "upgrade":
			return "Upgrade Modules"
		case "remove":
			return `Remove ${names}`
		case "outdated":
			return "Outdated Modules"
		case "search":
			return `Search: ${names}`
		case "why":
			return names ? `Why ${names}` : "Dependency Graph"
	}
}
