// The V Repo tab: working on a checkout of vlang/v itself. No `vscode` here.
//
// Command lines for the contributor's checks (the ones CONTRIBUTING.md,
// TESTS.md and V's CI ask for), what `git` and `v git-fmt-hook` say about the
// checkout, and the bisection of a regression with `oldv`.

import * as fs from "node:fs"
import * as path from "node:path"
import { findInPath, type PathEnvironment } from "./toolchain"

/** The compiler of the checkout itself (`v.exe` or `v` at its root): the one
 * `v self` rebuilds and the test suites must run. Undefined before the first
 * build (`make` / `makev.bat`). */
export function repoCompiler(
	root: string,
	platform: NodeJS.Platform = process.platform,
	exists: (file: string) => boolean = fs.existsSync,
): string | undefined {
	const candidate = path.join(root, platform === "win32" ? "v.exe" : "v")
	return exists(candidate) ? candidate : undefined
}

export type RepoCheckId =
	| "self"
	| "testSelf"
	| "testAll"
	| "cleanCode"
	| "testFmt"
	| "checkMd"
	| "vetVlib"
	| "missingDocs"
	| "buildTools"
	| "buildExamples"

export interface RepoCheck {
	/** The terminal's name. */
	name: string
	args: string[]
	/** Problem matchers (package.json) that read its output into Problems. */
	matchers: string[]
}

/** The command line of a check. `target` is the file or folder for the ones
 * that take one (`checkMd`, `missingDocs`), relative to the checkout. */
export function repoCheck(id: RepoCheckId, target?: string): RepoCheck {
	const v = ["$vdev", "$vdev-notice"]
	switch (id) {
		case "self":
			return { name: "v self", args: ["self"], matchers: v }
		case "testSelf":
			return { name: "v test-self", args: ["test-self"], matchers: v }
		case "testAll":
			return { name: "v test-all", args: ["test-all"], matchers: v }
		case "cleanCode":
			return {
				name: "v test-cleancode",
				args: ["test-cleancode"],
				matchers: ["$vdev-vet", "$vdev-vet-notice"],
			}
		case "testFmt":
			return { name: "v test-fmt", args: ["test-fmt"], matchers: v }
		case "checkMd": {
			const where = target ?? "."
			const args = ["check-md", "-silent"]
			// The whole checkout as CI checks it: errors only.
			if (where === ".") args.push("-hide-warnings")
			return { name: `v check-md ${where}`, args: [...args, where], matchers: ["$vdev-md"] }
		}
		case "vetVlib":
			return {
				name: "v vet vlib",
				args: ["vet", "vlib"],
				matchers: ["$vdev-vet", "$vdev-vet-notice"],
			}
		case "missingDocs": {
			const where = target ?? "vlib"
			return {
				name: `v missdoc ${where}`,
				args: ["missdoc", where],
				matchers: ["$vdev-missdoc"],
			}
		}
		case "buildTools":
			return { name: "v build-tools", args: ["build-tools"], matchers: v }
		case "buildExamples":
			return { name: "v build-examples", args: ["build-examples"], matchers: v }
	}
}

/** The target of Markdown Check and Missing Docs: the active file's (or its
 * folder's) path relative to the checkout, or undefined for the default.
 * A file outside the checkout gives undefined. */
export function repoTarget(
	root: string,
	file: string | undefined,
	kind: "md" | "folder",
	pathApi: typeof path = path,
): string | undefined {
	if (!file) return undefined
	const relative = pathApi.relative(root, kind === "folder" ? pathApi.dirname(file) : file)
	if (!relative || relative.startsWith("..") || pathApi.isAbsolute(relative)) return undefined
	if (kind === "md" && !/\.md$/i.test(relative)) return undefined
	return relative.split(pathApi.sep).join("/")
}

// ---- git ----

/** The remote that points at vlang/v, from `git remote -v`. `upstream` wins
 * over the others (V's own scripts name it `V_REPO`). Undefined when the
 * checkout has none: then nothing is fetched. */
export function upstreamRemote(remotes: string): string | undefined {
	const names = new Set<string>()
	for (const line of remotes.split(/\r?\n/)) {
		const match = /^(\S+)\s+(\S+)\s+\(fetch\)/.exec(line.trim())
		if (!match?.[1] || !match[2]) continue
		if (/github\.com[/:]vlang\/v(?:\.git)?\/?$/i.test(match[2])) names.add(match[1])
	}
	if (names.has("upstream")) return "upstream"
	if (names.has("V_REPO")) return "V_REPO"
	return [...names][0]
}

export interface AheadBehind {
	/** Commits of yours that vlang/v does not have. */
	ahead: number
	/** Commits of vlang/v that you do not have. */
	behind: number
}

/** Reads `git rev-list --left-right --count HEAD...<remote>/master`. */
export function parseAheadBehind(output: string): AheadBehind | undefined {
	const match = /^\s*(\d+)\s+(\d+)\s*$/.exec(output)
	if (!match) return undefined
	return { ahead: Number(match[1]), behind: Number(match[2]) }
}

/** One line for the panel, e.g. `3 behind, 1 ahead of upstream/master`. */
export function describeAheadBehind(counts: AheadBehind, against: string): string {
	const { ahead, behind } = counts
	if (ahead && behind) return `${behind} behind, ${ahead} ahead of ${against}`
	if (behind) return `${behind} behind ${against}`
	if (ahead) return `${ahead} ahead of ${against}`
	return `Up to date with ${against}`
}

export type HookState = "installed" | "outdated" | "missing"

/** Reads `v git-fmt-hook status`. */
export function parseHookStatus(output: string): HookState {
	if (/pre-commit hook:\s*missing/i.test(output)) return "missing"
	if (/different hashes/i.test(output)) return "outdated"
	return "installed"
}

// ---- bisecting a regression ----

/** What a step of the bisection says about a commit. With `oldv`, the check
 * exits 0 on a good commit, 125 when that V could not be built, and anything
 * else on a bad one (the same rules as `git bisect run`). */
export type BisectVerdict = "good" | "bad" | "skip"

export function verdictOf(exitCode: number | undefined): BisectVerdict | undefined {
	if (exitCode === undefined) return undefined
	if (exitCode === 0) return "good"
	if (exitCode === 125) return "skip"
	return "bad"
}

export type BisectRole = "check-good" | "check-bad" | "probe"

export interface BisectStep {
	commit: string
	role: BisectRole
}

export type BisectOutcome =
	| { kind: "found"; commit: string }
	/** Every commit between the last good and the first bad could not be built. */
	| { kind: "ambiguous"; commits: string[] }
	/** The check fails on the commit given as good: the bug is older, or the
	 * check or the toolchain is broken. */
	| { kind: "good-fails" }
	/** The check passes on the commit given as bad. */
	| { kind: "bad-passes" }
	/** An end of the range could not be built. */
	| { kind: "cannot-build"; commit: string }

/** A bisection over `commits` (oldest first, the last one the bad commit;
 * `good` is older than all of them). It first checks both ends, so a broken
 * check or toolchain is reported instead of blaming a wrong commit; then it
 * halves the range, stepping around the commits that cannot be built. */
export class Bisection {
	private phase: BisectRole = "check-good"
	private low = 0
	private high: number
	private readonly skipped = new Set<number>()
	private current: number | undefined
	outcome: BisectOutcome | undefined
	readonly tested: { commit: string; verdict: BisectVerdict }[] = []

	constructor(
		readonly good: string,
		readonly commits: readonly string[],
	) {
		if (commits.length === 0)
			throw new Error("Nothing to bisect: no commits after the good one.")
		this.high = commits.length - 1
	}

	/** The commit to check now, or undefined once there is an outcome. */
	next(): BisectStep | undefined {
		if (this.outcome) return undefined
		if (this.phase === "check-good") return { commit: this.good, role: "check-good" }
		if (this.phase === "check-bad") {
			return { commit: this.commits[this.high] as string, role: "check-bad" }
		}
		if (this.low === this.high) {
			this.outcome = { kind: "found", commit: this.commits[this.high] as string }
			return undefined
		}
		const middle = (this.low + this.high - 1) / 2
		let best: number | undefined
		for (let index = this.low; index < this.high; index++) {
			if (this.skipped.has(index)) continue
			if (best === undefined || Math.abs(index - middle) < Math.abs(best - middle))
				best = index
		}
		if (best === undefined) {
			this.outcome = {
				kind: "ambiguous",
				commits: this.commits.slice(this.low, this.high + 1),
			}
			return undefined
		}
		this.current = best
		return { commit: this.commits[best] as string, role: "probe" }
	}

	/** Records the verdict on the commit `next()` gave. */
	record(verdict: BisectVerdict): void {
		const step = this.next()
		if (!step) return
		this.tested.push({ commit: step.commit, verdict })
		if (this.phase === "check-good") {
			if (verdict === "good") this.phase = "check-bad"
			else if (verdict === "bad") this.outcome = { kind: "good-fails" }
			else this.outcome = { kind: "cannot-build", commit: step.commit }
			return
		}
		if (this.phase === "check-bad") {
			if (verdict === "bad") this.phase = "probe"
			else if (verdict === "good") this.outcome = { kind: "bad-passes" }
			else this.outcome = { kind: "cannot-build", commit: step.commit }
			return
		}
		const index = this.current as number
		if (verdict === "good") this.low = index + 1
		else if (verdict === "bad") this.high = index
		else this.skipped.add(index)
	}

	/** Commits that may still be the first bad one. */
	candidates(): number {
		return this.high - this.low + 1
	}

	/** About how many more checks it takes (the two end checks included). */
	stepsLeft(): number {
		if (this.outcome) return 0
		const ends = this.phase === "check-good" ? 2 : this.phase === "check-bad" ? 1 : 0
		return ends + Math.ceil(Math.log2(this.candidates()))
	}
}

/** `git rev-list` for the commits to bisect: oldest first, along the first
 * parent (V lands pull requests as single commits), `bad` last. */
export function revListArgs(good: string, bad: string): string[] {
	return ["rev-list", "--first-parent", "--reverse", `${good}..${bad}`]
}

/** The command `oldv` runs inside the old V's folder, whose compiler is
 * `./v`: the program to check, run by that V. */
export function defaultBisectCheck(file: string): string {
	return `./v run "${file.replace(/\\/g, "/")}"`
}

/** The arguments of the compiled `oldv` for one step. `--vrepo` clones the
 * history from your checkout, so no step fetches vlang/v from the network. */
export function oldvArgs(options: {
	commit: string
	checkout: string
	check: string
	cc?: string
}): string[] {
	const args = [options.commit, "--vrepo", options.checkout, "-c", options.check]
	if (options.cc) args.push("--cc", options.cc)
	return args
}

export interface ToolLookup {
	/** Tools found, with the folder each was found in. */
	found: Map<string, string>
	/** Folders to add to PATH for the run, since a tool was found there and
	 * not on PATH (Git's and MSYS2's `usr\bin`). */
	extraPath: string[]
	/** Tools found nowhere. */
	missing: string[]
}

/** Folders where Windows keeps the Unix tools `oldv` needs, outside PATH. */
export const windowsToolFolders = [
	"C:\\Program Files\\Git\\usr\\bin",
	"C:\\msys64\\usr\\bin",
	"C:\\msys64\\ucrt64\\bin",
]

/** The tools `oldv` checks for before it starts (`oldv_required_tools`). */
export function oldvTools(platform: NodeJS.Platform = process.platform): string[] {
	return platform === "win32" ? ["git", "wc", "make", "robocopy"] : ["git", "wc", "make", "cc"]
}

/** Finds each tool on PATH, then in `extraFolders`. */
export function lookupTools(
	tools: readonly string[],
	env: PathEnvironment = process.env,
	platform: NodeJS.Platform = process.platform,
	extraFolders: readonly string[] = platform === "win32" ? windowsToolFolders : [],
	isFile?: (file: string) => boolean,
): ToolLookup {
	const lookup: ToolLookup = { found: new Map(), extraPath: [], missing: [] }
	for (const tool of tools) {
		let where = findInPath(tool, env, platform, isFile)
		if (!where) {
			for (const folder of extraFolders) {
				where = findInPath(tool, { ...env, PATH: folder }, platform, isFile)
				if (where) {
					if (!lookup.extraPath.includes(folder)) lookup.extraPath.push(folder)
					break
				}
			}
		}
		if (where) lookup.found.set(tool, where)
		else lookup.missing.push(tool)
	}
	return lookup
}

/** How to get the tools `oldv` still misses. */
export function oldvAdvice(missing: readonly string[], platform = process.platform): string {
	const list = missing.map((tool) => `\`${tool}\``).join(", ")
	if (platform === "win32") {
		const hints: string[] = []
		if (missing.includes("make")) {
			hints.push(
				"`make`: install MSYS2 (`winget install MSYS2.MSYS2`), then `pacman -S make` in its shell; VDev finds C:\\msys64\\usr\\bin by itself",
			)
		}
		if (missing.includes("wc")) hints.push("`wc` comes with Git for Windows")
		if (missing.includes("git")) hints.push("`git`: `winget install Git.Git`")
		return `Bisect needs ${list}. ${hints.join("; ")}.`
	}
	return `Bisect needs ${list}: install them with your package manager.`
}

/** The page of a vlang/v commit. */
export function commitUrl(commit: string): string {
	return `https://github.com/vlang/v/commit/${commit}`
}
