import * as assert from "node:assert/strict"
import * as path from "node:path"
import { describe, it } from "node:test"
import {
	Bisection,
	type BisectVerdict,
	commitUrl,
	defaultBisectCheck,
	describeAheadBehind,
	lookupTools,
	oldvAdvice,
	oldvArgs,
	parseAheadBehind,
	parseHookStatus,
	repoCheck,
	repoCompiler,
	repoTarget,
	revListArgs,
	upstreamRemote,
	verdictOf,
} from "./vRepo"

describe("the checks of the V Repo tab", () => {
	it("uses the checkout's own compiler", () => {
		const root = "C:\\v"
		assert.equal(
			repoCompiler(root, "win32", (file) => file === path.join(root, "v.exe")),
			path.join(root, "v.exe"),
		)
		assert.equal(
			repoCompiler(root, "win32", () => false),
			undefined,
		)
	})

	it("builds the command lines and their problem matchers", () => {
		assert.deepEqual(repoCheck("testSelf").args, ["test-self"])
		assert.deepEqual(repoCheck("checkMd").args, ["check-md", "-silent", "-hide-warnings", "."])
		assert.deepEqual(repoCheck("checkMd", "doc/docs.md").args, [
			"check-md",
			"-silent",
			"doc/docs.md",
		])
		assert.deepEqual(repoCheck("checkMd").matchers, ["$vdev-md"])
		assert.deepEqual(repoCheck("missingDocs").args, ["missdoc", "vlib"])
		assert.deepEqual(repoCheck("missingDocs", "vlib/os").args, ["missdoc", "vlib/os"])
		assert.deepEqual(repoCheck("vetVlib").matchers, ["$vdev-vet", "$vdev-vet-notice"])
	})

	it("targets the active file or folder inside the checkout only", () => {
		const p = path.win32
		const root = "C:\\v"
		assert.equal(repoTarget(root, "C:\\v\\doc\\docs.md", "md", p), "doc/docs.md")
		assert.equal(repoTarget(root, "C:\\v\\vlib\\os\\os.v", "md", p), undefined)
		assert.equal(repoTarget(root, "C:\\v\\vlib\\os\\os.v", "folder", p), "vlib/os")
		assert.equal(repoTarget(root, "D:\\other\\a.v", "folder", p), undefined)
		assert.equal(repoTarget(root, "C:\\v\\main.v", "folder", p), undefined)
		assert.equal(repoTarget(root, undefined, "md", p), undefined)
	})
})

describe("git in the checkout", () => {
	const remotes = [
		"V_REPO\thttps://github.com/vlang/v (fetch)",
		"V_REPO\thttps://github.com/vlang/v (push)",
		"origin\thttps://github.com/someone/vlang.git (fetch)",
		"upstream\thttps://github.com/vlang/v.git (fetch)",
	].join("\n")

	it("finds the remote of vlang/v, upstream first", () => {
		assert.equal(upstreamRemote(remotes), "upstream")
		assert.equal(upstreamRemote(remotes.split("\n").slice(0, 3).join("\n")), "V_REPO")
		assert.equal(upstreamRemote("mine\tgit@github.com:vlang/v.git (fetch)"), "mine")
		assert.equal(upstreamRemote("origin\thttps://github.com/vlang/vls (fetch)"), undefined)
	})

	it("reads and describes ahead and behind", () => {
		const counts = parseAheadBehind("2\t15\n")
		assert.deepEqual(counts, { ahead: 2, behind: 15 })
		assert.equal(
			describeAheadBehind({ ahead: 2, behind: 15 }, "u/m"),
			"15 behind, 2 ahead of u/m",
		)
		assert.equal(describeAheadBehind({ ahead: 0, behind: 3 }, "u/m"), "3 behind u/m")
		assert.equal(describeAheadBehind({ ahead: 1, behind: 0 }, "u/m"), "1 ahead of u/m")
		assert.equal(describeAheadBehind({ ahead: 0, behind: 0 }, "u/m"), "Up to date with u/m")
		assert.equal(parseAheadBehind("fatal: bad revision"), undefined)
	})

	it("reads the state of the fmt hook", () => {
		assert.equal(
			parseHookStatus(
				"> CURRENT git repo pre-commit hook: missing C:/v/.git/hooks/pre-commit",
			),
			"missing",
		)
		assert.equal(
			parseHookStatus(
				"> CURRENT git repo pre-commit hook: size: 1\n> Files have different hashes.",
			),
			"outdated",
		)
		assert.equal(
			parseHookStatus(
				"> CURRENT git repo pre-commit hook: size: 1\n> Both files are the same.",
			),
			"installed",
		)
	})
})

/** Runs a bisection where `firstBad` (an index) and later are bad and the
 * indexes in `broken` cannot be built. */
function bisect(count: number, firstBad: number, broken: number[] = [], goodOk = true) {
	const commits = Array.from({ length: count }, (_, index) => `c${index}`)
	const bisection = new Bisection("good", commits)
	let steps = 0
	for (let step = bisection.next(); step; step = bisection.next()) {
		steps++
		let verdict: BisectVerdict
		if (step.commit === "good") verdict = goodOk ? "good" : "bad"
		else {
			const index = Number(step.commit.slice(1))
			verdict = broken.includes(index) ? "skip" : index >= firstBad ? "bad" : "good"
		}
		bisection.record(verdict)
		assert.ok(steps < 100, "the bisection ends")
	}
	return { bisection, steps }
}

describe("bisecting a regression", () => {
	it("maps exit codes as git bisect run does", () => {
		assert.equal(verdictOf(0), "good")
		assert.equal(verdictOf(125), "skip")
		assert.equal(verdictOf(1), "bad")
		assert.equal(verdictOf(undefined), undefined)
	})

	it("checks both ends, then finds the first bad commit in log2 steps", () => {
		for (const firstBad of [0, 1, 17, 62, 63]) {
			const { bisection, steps } = bisect(64, firstBad)
			assert.deepEqual(bisection.outcome, { kind: "found", commit: `c${firstBad}` })
			assert.ok(steps <= 2 + 6, `${steps} steps for 64 commits`)
		}
		const { bisection } = bisect(1, 0)
		assert.deepEqual(bisection.outcome, { kind: "found", commit: "c0" })
	})

	it("steps around commits that cannot be built", () => {
		const { bisection } = bisect(64, 30, [31, 32, 33])
		assert.deepEqual(bisection.outcome, { kind: "found", commit: "c30" })
		assert.deepEqual(bisect(64, 30, [29]).bisection.outcome, {
			kind: "ambiguous",
			commits: ["c29", "c30"],
		})
		const ambiguous = bisect(10, 5, [3, 4, 5])
		assert.deepEqual(ambiguous.bisection.outcome, {
			kind: "ambiguous",
			commits: ["c3", "c4", "c5", "c6"],
		})
	})

	it("stops when an end does not behave", () => {
		assert.deepEqual(bisect(8, 3, [], false).bisection.outcome, { kind: "good-fails" })
		assert.deepEqual(bisect(8, 99).bisection.outcome, { kind: "bad-passes" })
		assert.deepEqual(bisect(8, 3, [7]).bisection.outcome, {
			kind: "cannot-build",
			commit: "c7",
		})
	})

	it("estimates the steps left", () => {
		const bisection = new Bisection(
			"good",
			Array.from({ length: 100 }, (_, i) => `c${i}`),
		)
		assert.equal(bisection.stepsLeft(), 2 + 7)
		assert.equal(bisection.candidates(), 100)
		assert.throws(() => new Bisection("good", []))
	})

	it("builds the command lines", () => {
		assert.deepEqual(revListArgs("0.5.1", "HEAD"), [
			"rev-list",
			"--first-parent",
			"--reverse",
			"0.5.1..HEAD",
		])
		assert.equal(defaultBisectCheck("C:\\bugs\\a b.v"), './v run "C:/bugs/a b.v"')
		assert.deepEqual(
			oldvArgs({ commit: "abc", checkout: "C:\\v", check: "./v run x.v", cc: "gcc" }),
			["abc", "--vrepo", "C:\\v", "-c", "./v run x.v", "--cc", "gcc"],
		)
		assert.equal(commitUrl("abc"), "https://github.com/vlang/v/commit/abc")
	})

	it("finds the Unix tools outside PATH on Windows and advises on the rest", () => {
		const gitUsr = "C:\\Program Files\\Git\\usr\\bin"
		const files = new Set([
			"C:\\git\\cmd\\git.exe",
			path.win32.join(gitUsr, "wc.exe"),
			"C:\\Windows\\System32\\robocopy.exe",
		])
		const lookup = lookupTools(
			["git", "wc", "make", "robocopy"],
			{ PATH: "C:\\git\\cmd;C:\\Windows\\System32", PATHEXT: ".EXE" },
			"win32",
			[gitUsr, "C:\\msys64\\usr\\bin"],
			(file) => files.has(file),
		)
		assert.deepEqual(lookup.missing, ["make"])
		assert.deepEqual(lookup.extraPath, [gitUsr])
		assert.match(oldvAdvice(lookup.missing, "win32"), /pacman -S make/)
	})
})
