/** The V Repo tab: working on a checkout of vlang/v itself. Rebuilding the
 * compiler, the test suites and the checks CI runs, the fmt hook, fetching
 * vlang/v (never pushing) and bisecting a regression with `oldv`.
 *
 * Command lines and parsing live in `core/vRepo.ts`. Everything runs with the
 * checkout's own compiler, as a task in its own terminal; problem matchers
 * read the output into Problems. */

import * as fs from "node:fs"
import * as path from "node:path"
import * as vscode from "vscode"
import { findInPath } from "../core/toolchain"
import {
	Bisection,
	type BisectOutcome,
	type BisectStep,
	commitUrl,
	defaultBisectCheck,
	describeAheadBehind,
	type HookState,
	lookupTools,
	oldvAdvice,
	oldvArgs,
	oldvTools,
	parseAheadBehind,
	parseHookStatus,
	type RepoCheckId,
	repoCheck,
	repoCompiler,
	repoTarget,
	revListArgs,
	upstreamRemote,
	verdictOf,
} from "../core/vRepo"
import { isVRepository } from "../core/workspace"
import { taskEnded, vFor } from "../run/vtasks"
import { runV } from "../tools/tools"

/** The commands of the checks, by id. */
export const repoCheckCommands: Record<RepoCheckId, string> = {
	self: "vdev.vrepo.self",
	testSelf: "vdev.vrepo.testSelf",
	testAll: "vdev.vrepo.testAll",
	cleanCode: "vdev.vrepo.cleanCode",
	testFmt: "vdev.vrepo.testFmt",
	checkMd: "vdev.vrepo.checkMd",
	vetVlib: "vdev.vrepo.vetVlib",
	missingDocs: "vdev.vrepo.missingDocs",
	buildTools: "vdev.vrepo.buildTools",
	buildExamples: "vdev.vrepo.buildExamples",
}

export interface UpstreamState {
	remote: string
	/** e.g. `3 behind upstream/master`; undefined until it is fetched once. */
	text: string | undefined
}

export interface BisectState {
	running: boolean
	text: string
	/** The first bad commit, once found. */
	commit?: string
}

/** What the tab shows about the checkout, and the commands that change it. */
export class VRepo implements vscode.Disposable {
	private readonly changed = new vscode.EventEmitter<void>()
	readonly onDidChange = this.changed.event
	upstream: UpstreamState | undefined
	hook: HookState | undefined
	bisect: BisectState | undefined
	private stopBisect: (() => void) | undefined
	private readonly subscriptions: vscode.Disposable[]

	constructor(private readonly context: vscode.ExtensionContext) {
		this.subscriptions = [
			this.onDidChange(() => {
				void vscode.commands.executeCommand(
					"setContext",
					"vdev.bisecting",
					Boolean(this.bisect?.running),
				)
			}),
			vscode.workspace.onDidChangeWorkspaceFolders(() => void this.refresh()),
			vscode.tasks.onDidEndTaskProcess((event) => {
				const kind = (event.execution.task.definition as { command?: string }).command
				if (kind === "repo-fetch" || kind === "repo-hook") void this.refresh()
			}),
		]
		void this.refresh()
	}

	/** The workspace folder that is a checkout of vlang/v, if any. */
	get folder(): vscode.WorkspaceFolder | undefined {
		return vscode.workspace.workspaceFolders?.find((folder) => isVRepository(folder.uri.fsPath))
	}

	/** Reads, without touching the network, where the checkout stands
	 * against vlang/v and whether the fmt hook is installed. */
	async refresh(): Promise<void> {
		const folder = this.folder
		void vscode.commands.executeCommand("setContext", "vdev.vRepository", Boolean(folder))
		if (!folder) {
			this.upstream = undefined
			this.hook = undefined
			this.changed.fire()
			return
		}
		const root = folder.uri.fsPath
		const remote = upstreamRemote((await runV("git", ["remote", "-v"], root, 15_000)).stdout)
		if (remote) {
			const against = `${remote}/master`
			const counts = parseAheadBehind(
				(
					await runV(
						"git",
						["rev-list", "--left-right", "--count", `HEAD...${against}`],
						root,
						15_000,
					)
				).stdout,
			)
			this.upstream = {
				remote,
				text: counts ? describeAheadBehind(counts, against) : undefined,
			}
		} else {
			this.upstream = undefined
		}
		const v = repoCompiler(root)
		this.hook = v
			? parseHookStatus((await runV(v, ["git-fmt-hook", "status"], root, 30_000)).stdout)
			: undefined
		this.changed.fire()
	}

	/** The checkout, or undefined after saying there is none. */
	private root(): vscode.WorkspaceFolder | undefined {
		const folder = this.folder
		if (!folder) {
			void vscode.window.showInformationMessage(
				"Open a checkout of vlang/v (or of your fork) to use the V Repo tab.",
			)
		}
		return folder
	}

	/** The checkout's compiler; the configured one before its first build. */
	private compiler(folder: vscode.WorkspaceFolder): string | undefined {
		return repoCompiler(folder.uri.fsPath) ?? vFor(folder)
	}

	/** Runs a check of the tab as a task. */
	async check(id: RepoCheckId): Promise<vscode.TaskExecution | undefined> {
		const folder = this.root()
		if (!folder) return undefined
		const v = this.compiler(folder)
		if (!v) return undefined
		const active = vscode.window.activeTextEditor?.document
		const file = active?.uri.scheme === "file" ? active.uri.fsPath : undefined
		const root = folder.uri.fsPath
		const target =
			id === "checkMd"
				? repoTarget(root, file, "md")
				: id === "missingDocs"
					? repoTarget(root, file, "folder")
					: undefined
		if (id === "checkMd" && active?.isDirty && target) await active.save()
		const check = repoCheck(id, target)
		return runTask(folder, `repo-${id}`, check.name, v, check.args, check.matchers)
	}

	/** `git fetch` from vlang/v. Never pushes anything anywhere. */
	async fetchUpstream(): Promise<void> {
		const folder = this.root()
		if (!folder) return
		const remote = this.upstream?.remote
		if (!remote) {
			void vscode.window.showWarningMessage(
				"This checkout has no remote for vlang/v. Add one with `git remote add upstream https://github.com/vlang/v`.",
			)
			return
		}
		await runTask(folder, "repo-fetch", `git fetch ${remote}`, "git", ["fetch", remote])
	}

	/** Installs the fmt pre-commit hook, updates it, or removes it. */
	async fmtHook(): Promise<void> {
		const folder = this.root()
		if (!folder) return
		const v = this.compiler(folder)
		if (!v) return
		let action = "install"
		if (this.hook === "installed") {
			const answer = await vscode.window.showInformationMessage(
				"The fmt pre-commit hook is installed and up to date.",
				"Remove It",
			)
			if (answer !== "Remove It") return
			action = "remove"
		}
		await runTask(folder, "repo-hook", `v git-fmt-hook ${action}`, v, ["git-fmt-hook", action])
	}

	/** Finds the commit that broke a check, with `oldv` building each V. */
	async startBisect(): Promise<void> {
		if (this.bisect?.running) {
			void vscode.window.showInformationMessage("A bisection is already running.")
			return
		}
		const folder = this.root()
		if (!folder) return
		const root = folder.uri.fsPath
		const v = this.compiler(folder)
		if (!v) return
		const tools = lookupTools(oldvTools())
		if (tools.missing.length) {
			void vscode.window.showWarningMessage(`VDev: ${oldvAdvice(tools.missing)}`)
			return
		}
		const active = vscode.window.activeTextEditor?.document
		const program =
			active?.languageId === "v" && active.uri.scheme === "file"
				? active.uri.fsPath
				: undefined
		const check = await vscode.window.showInputBox({
			title: "Bisect: the check",
			prompt: "Runs in the old V's folder, whose compiler is ./v. Exit 0 = good, 125 = cannot tell, anything else = bad.",
			value: program ? defaultBisectCheck(program) : "./v run C:/path/to/bug.v",
			ignoreFocusOut: true,
		})
		if (!check) return
		const good = await pickGood(root)
		if (!good) return
		const bad = await vscode.window.showInputBox({
			title: "Bisect: a commit where the check fails",
			value: "HEAD",
			ignoreFocusOut: true,
		})
		if (!bad) return
		const goodHash = (await runV("git", ["rev-parse", `${good}^{commit}`], root)).stdout.trim()
		const list = await runV("git", revListArgs(good, bad), root, 60_000)
		const commits = list.stdout.split(/\r?\n/).filter(Boolean)
		if (!goodHash || list.code !== 0 || commits.length === 0) {
			void vscode.window.showWarningMessage(
				`VDev: no commits from ${good} to ${bad}. ${list.stderr.trim()}`.trim(),
			)
			return
		}
		const oldv = await this.buildOldv(v, root)
		if (!oldv) return
		await this.runBisection(
			folder,
			oldv,
			check,
			new Bisection(goodHash, commits),
			tools.extraPath,
		)
	}

	/** Compiles `cmd/tools/oldv.v` of the checkout once per bisection, out of
	 * the checkout: the checkouts of old commits must not change it. */
	private async buildOldv(v: string, root: string): Promise<string | undefined> {
		const storage = this.context.globalStorageUri.fsPath
		fs.mkdirSync(storage, { recursive: true })
		const output = path.join(storage, process.platform === "win32" ? "oldv.exe" : "oldv")
		const result = await vscode.window.withProgress(
			{ location: vscode.ProgressLocation.Notification, title: "VDev: building oldv..." },
			() => runV(v, ["-o", output, path.join("cmd", "tools", "oldv.v")], root, 300_000),
		)
		if (result.code !== 0 || !fs.existsSync(output)) {
			void vscode.window.showErrorMessage(
				`VDev: could not build cmd/tools/oldv.v. ${(result.stderr || result.stdout).trim().slice(0, 400)}`,
			)
			return undefined
		}
		return output
	}

	private async runBisection(
		folder: vscode.WorkspaceFolder,
		oldv: string,
		check: string,
		bisection: Bisection,
		extraPath: string[],
	): Promise<void> {
		const root = folder.uri.fsPath
		let stopped = false
		let current: vscode.TaskExecution | undefined
		this.stopBisect = () => {
			stopped = true
			current?.terminate()
		}
		// Windows builds pass `--cc gcc` when there is no `cc` (oldv's default).
		const cc =
			process.platform === "win32" &&
			!process.env.CC &&
			!findInPath("cc") &&
			findInPath("gcc")
				? "gcc"
				: undefined
		const env = extraPath.length ? withPath(extraPath) : undefined
		for (let step = bisection.next(); step; step = bisection.next()) {
			this.bisect = { running: true, text: describeStep(step, bisection) }
			this.changed.fire()
			current = await runTask(
				folder,
				"repo-bisect",
				`Bisect ${step.commit.slice(0, 10)}`,
				oldv,
				oldvArgs({ commit: step.commit, checkout: root, check, cc }),
				[],
				env,
			)
			const verdict = current && !stopped ? verdictOf(await taskEnded(current)) : undefined
			if (!verdict || stopped) {
				this.bisect = { running: false, text: "Bisection stopped." }
				this.stopBisect = undefined
				this.changed.fire()
				return
			}
			bisection.record(verdict)
		}
		this.stopBisect = undefined
		await this.finish(root, bisection.outcome as BisectOutcome)
	}

	private async finish(root: string, outcome: BisectOutcome): Promise<void> {
		const subject = async (commit: string) =>
			(await runV("git", ["log", "-1", "--format=%h %s", commit], root)).stdout.trim() ||
			commit.slice(0, 10)
		let text: string
		let commit: string | undefined
		switch (outcome.kind) {
			case "found":
				commit = outcome.commit
				text = `First bad commit: ${await subject(outcome.commit)}`
				break
			case "ambiguous":
				text = `The first bad commit is one of ${outcome.commits.map((hash) => hash.slice(0, 10)).join(", ")}: the others could not be built.`
				break
			case "good-fails":
				text =
					"The check fails on the good commit too: the bug is older, or the check or oldv's toolchain is broken (see the terminal)."
				break
			case "bad-passes":
				text = "The check passes on the bad commit: it does not show the bug."
				break
			case "cannot-build":
				text = `oldv could not build V at ${outcome.commit.slice(0, 10)} (see the terminal).`
				break
		}
		this.bisect = { running: false, text, ...(commit ? { commit } : {}) }
		this.changed.fire()
		if (!commit) {
			void vscode.window.showWarningMessage(`VDev: ${text}`)
			return
		}
		const open = "Open on GitHub"
		const copy = "Copy Hash"
		const answer = await vscode.window.showInformationMessage(`VDev: ${text}`, open, copy)
		if (answer === open) await this.openBisectCommit()
		if (answer === copy) await vscode.env.clipboard.writeText(commit)
	}

	stop(): void {
		this.stopBisect?.()
	}

	async openBisectCommit(): Promise<void> {
		if (this.bisect?.commit) {
			await vscode.env.openExternal(vscode.Uri.parse(commitUrl(this.bisect.commit)))
		}
	}

	dispose(): void {
		this.stop()
		for (const subscription of this.subscriptions) subscription.dispose()
		this.changed.dispose()
	}
}

function describeStep(step: BisectStep, bisection: Bisection): string {
	const short = step.commit.slice(0, 10)
	const left = `about ${bisection.stepsLeft()} checks left`
	if (step.role === "check-good") return `Checking that ${short} is good, ${left}...`
	if (step.role === "check-bad") return `Checking that ${short} is bad, ${left}...`
	return `Checking ${short}: ${bisection.candidates()} candidates, ${left}...`
}

/** The environment with `folders` at the end of PATH, under the name the
 * environment already uses (`Path` on Windows). */
function withPath(folders: string[]): Record<string, string> {
	const key = Object.keys(process.env).find((name) => name.toUpperCase() === "PATH") ?? "PATH"
	return { [key]: [process.env[key] ?? "", ...folders].filter(Boolean).join(path.delimiter) }
}

/** Offers the recent tags (weekly builds and releases) as the good commit. */
async function pickGood(root: string): Promise<string | undefined> {
	const tags = (await runV("git", ["tag", "--sort=-creatordate"], root)).stdout
		.split(/\r?\n/)
		.filter(Boolean)
		.slice(0, 20)
	const other = "Another commit..."
	const picked = await vscode.window.showQuickPick([...tags, other], {
		title: "Bisect: a commit where the check passes",
		placeHolder: "A tag, or another commit",
		ignoreFocusOut: true,
	})
	if (picked !== other) return picked
	return vscode.window.showInputBox({
		title: "Bisect: a commit where the check passes",
		prompt: "A commit hash, tag or branch",
		ignoreFocusOut: true,
	})
}

/** Runs a program as a task in its own terminal, in the checkout. */
function runTask(
	folder: vscode.WorkspaceFolder,
	kind: string,
	name: string,
	executable: string,
	args: string[],
	matchers: string[] = [],
	env?: Record<string, string>,
): Thenable<vscode.TaskExecution> {
	const task = new vscode.Task(
		{ type: "vdev", command: kind, args },
		folder,
		name,
		"V Repo",
		new vscode.ProcessExecution(executable, args, {
			cwd: folder.uri.fsPath,
			...(env ? { env } : {}),
		}),
		matchers,
	)
	task.presentationOptions = {
		reveal: vscode.TaskRevealKind.Always,
		panel: vscode.TaskPanelKind.Dedicated,
		clear: true,
		showReuseMessage: false,
	}
	return vscode.tasks.executeTask(task)
}

/** Registers the commands of the V Repo tab. */
export function registerVRepo(context: vscode.ExtensionContext): VRepo {
	const repo = new VRepo(context)
	context.subscriptions.push(
		repo,
		...(Object.entries(repoCheckCommands) as [RepoCheckId, string][]).map(([id, command]) =>
			vscode.commands.registerCommand(command, () => repo.check(id)),
		),
		vscode.commands.registerCommand("vdev.vrepo.fetchUpstream", () => repo.fetchUpstream()),
		vscode.commands.registerCommand("vdev.vrepo.fmtHook", () => repo.fmtHook()),
		vscode.commands.registerCommand("vdev.vrepo.bisect", () => repo.startBisect()),
		vscode.commands.registerCommand("vdev.vrepo.bisectStop", () => repo.stop()),
		vscode.commands.registerCommand("vdev.vrepo.refresh", () => repo.refresh()),
	)
	return repo
}
