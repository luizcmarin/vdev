import { execFile } from "node:child_process"
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import * as vscode from "vscode"
import { type FileCoverageData, mergeCoverage, parseLcov } from "../core/lcov"
import { launchCommand } from "../core/runner"
import { isInside, samePath } from "../core/overlay"
import { targetFrom, vCommandArgs } from "../core/vCommands"
import {
	findTestFunctions,
	isTestFile,
	outputTail,
	parseTestOutput,
	settleTests,
	type TestFailure,
} from "../core/vTests"
import { debugTests } from "./debug"
import { type Profiles, vFor } from "./vtasks"
import { tempDir } from "../core/tempDir"

const testGlob = "{**/*_test.v,**/*_test.*.v}"
const excludeGlob = "**/{node_modules,.git,.vmodules,.vscode-test}/**"

interface Exec {
	code: number
	output: string
}

function execute(
	executable: string,
	args: string[],
	cwd: string,
	token: vscode.CancellationToken,
): Promise<Exec> {
	return new Promise((resolve) => {
		const launch = launchCommand(executable, args)
		const child = execFile(
			launch.command,
			launch.args,
			{
				cwd,
				windowsHide: true,
				windowsVerbatimArguments: launch.verbatim,
				maxBuffer: 64 * 1024 * 1024,
				env: { ...process.env, VCOLORS: "never" },
			},
			(error, stdout, stderr) => {
				const code = error === null ? 0 : typeof error.code === "number" ? error.code : -1
				resolve({ code, output: `${String(stdout)}${String(stderr)}` })
			},
		)
		const listener = token.onCancellationRequested(() => child.kill())
		child.on("exit", () => listener.dispose())
	})
}

/** Left and right sides of a failed `assert a == b`, as V prints them. */
function assertionSides(message: string): { actual: string; expected: string } | undefined {
	const left = /Left value(?: \(len: \d+\))?: `([\s\S]*?)`\s*$/m.exec(message)
	const right = /Right value(?: \(len: \d+\))?: `([\s\S]*?)`\s*$/m.exec(message)
	if (!left || !right) return undefined
	return { actual: left[1] as string, expected: right[1] as string }
}

/** V tests in VS Code's Testing view: every `test_*` function of every
 * `_test.v` file, run with `v -stats test`, debugged through the `v` debug
 * type, and measured with `-coverage` + `v cover --lcov`. */
export class VTesting implements vscode.Disposable {
	readonly controller = vscode.tests.createTestController("vdev", "V")
	private readonly disposables: vscode.Disposable[] = []
	/** The last outcome of each test, by test id, and the files of the last
	 * coverage report; read by the integration tests. */
	readonly lastOutcomes = new Map<string, string>()
	lastCoverage: string[] = []
	private readonly coverageDetails = new WeakMap<
		vscode.FileCoverage,
		vscode.FileCoverageDetail[]
	>()

	constructor(private readonly profiles: Profiles) {
		const controller = this.controller
		controller.resolveHandler = async (item) => {
			if (!item) await this.discoverAll()
			else this.parseFile(item.uri as vscode.Uri)
		}
		controller.refreshHandler = () => this.discoverAll()
		controller.createRunProfile(
			"Run",
			vscode.TestRunProfileKind.Run,
			(request, token) => this.run(request, token, false),
			true,
		)
		controller.createRunProfile(
			"Debug",
			vscode.TestRunProfileKind.Debug,
			(request, token) => this.debug(request, token),
			true,
		)
		const coverage = controller.createRunProfile(
			"Coverage",
			vscode.TestRunProfileKind.Coverage,
			(request, token) => this.run(request, token, true),
			true,
		)
		coverage.loadDetailedCoverage = async (_run, fileCoverage) =>
			this.coverageDetails.get(fileCoverage) ?? []

		const watcher = vscode.workspace.createFileSystemWatcher(testGlob)
		this.disposables.push(
			controller,
			watcher,
			watcher.onDidCreate((uri) => this.parseFile(uri)),
			watcher.onDidChange((uri) => this.parseFile(uri)),
			watcher.onDidDelete((uri) => controller.items.delete(uri.toString())),
			vscode.workspace.onDidOpenTextDocument((document) => this.parseDocument(document)),
			vscode.workspace.onDidChangeTextDocument((event) => this.parseDocument(event.document)),
		)
		for (const document of vscode.workspace.textDocuments) this.parseDocument(document)
	}

	private async discoverAll(): Promise<void> {
		const files = await vscode.workspace.findFiles(testGlob, excludeGlob, 5000)
		for (const uri of files) {
			if (isTestFile(uri.fsPath)) this.fileItem(uri)
		}
	}

	/** The item of a test file, created (unexpanded) when it does not exist. */
	private fileItem(uri: vscode.Uri): vscode.TestItem {
		const id = uri.toString()
		let item = this.controller.items.get(id)
		if (!item) {
			const folder = vscode.workspace.getWorkspaceFolder(uri)
			const label = folder
				? path.relative(folder.uri.fsPath, uri.fsPath).split(path.sep).join("/")
				: path.basename(uri.fsPath)
			item = this.controller.createTestItem(id, label, uri)
			item.canResolveChildren = true
			this.controller.items.add(item)
		}
		return item
	}

	private parseDocument(document: vscode.TextDocument): void {
		if (document.uri.scheme !== "file" || !isTestFile(document.uri.fsPath)) return
		this.fillFile(this.fileItem(document.uri), document.getText())
	}

	private parseFile(uri: vscode.Uri): vscode.TestItem | undefined {
		if (!isTestFile(uri.fsPath)) return undefined
		const open = vscode.workspace.textDocuments.find((document) =>
			samePath(document.uri.fsPath, uri.fsPath),
		)
		let text = open?.getText()
		if (text === undefined) {
			try {
				text = fs.readFileSync(uri.fsPath, "utf8")
			} catch {
				this.controller.items.delete(uri.toString())
				return undefined
			}
		}
		const item = this.fileItem(uri)
		this.fillFile(item, text)
		return item
	}

	private fillFile(item: vscode.TestItem, text: string): void {
		const uri = item.uri as vscode.Uri
		const children = findTestFunctions(text).map((test) => {
			const child = this.controller.createTestItem(
				`${uri.toString()}#${test.name}`,
				test.name,
				uri,
			)
			child.range = new vscode.Range(test.line, test.character, test.endLine, 0)
			return child
		})
		item.children.replace(children)
		item.canResolveChildren = false
	}

	/** The requested tests, grouped by file: the functions to run, or all of
	 * them when the whole file was asked for. */
	private collect(request: vscode.TestRunRequest): Map<vscode.TestItem, vscode.TestItem[]> {
		const excluded = new Set(request.exclude ?? [])
		const byFile = new Map<vscode.TestItem, vscode.TestItem[]>()
		const roots: vscode.TestItem[] = request.include ? [...request.include] : []
		if (!request.include) this.controller.items.forEach((item) => roots.push(item))
		for (const item of roots) {
			if (excluded.has(item)) continue
			const file = item.parent ?? item
			if (file.canResolveChildren && file.uri) this.parseFile(file.uri)
			const list = byFile.get(file) ?? []
			if (item.parent) {
				if (!list.includes(item)) list.push(item)
			} else {
				file.children.forEach((child) => {
					if (!excluded.has(child) && !list.includes(child)) list.push(child)
				})
			}
			byFile.set(file, list)
		}
		for (const [file, list] of byFile) if (list.length === 0) byFile.delete(file)
		return byFile
	}

	private async run(
		request: vscode.TestRunRequest,
		token: vscode.CancellationToken,
		withCoverage: boolean,
	): Promise<void> {
		const run = this.controller.createTestRun(request)
		const groups = this.collect(request)
		for (const tests of groups.values()) for (const test of tests) run.enqueued(test)
		const coverageDirs: { dir: string; cwd: string; executable: string }[] = []
		const queue = [...groups.entries()]
		const workers = Math.max(1, Math.min(4, Math.floor(os.cpus().length / 2), queue.length))
		const next = async (): Promise<void> => {
			for (;;) {
				const entry = queue.shift()
				if (!entry || token.isCancellationRequested) return
				const coverage = await this.runFile(run, entry[0], entry[1], token, withCoverage)
				if (coverage) coverageDirs.push(coverage)
			}
		}
		await Promise.all(Array.from({ length: workers }, () => next()))
		if (withCoverage && !token.isCancellationRequested) {
			await this.reportCoverage(run, coverageDirs, token)
		}
		for (const entry of coverageDirs)
			fs.rm(entry.dir, { recursive: true, force: true }, () => undefined)
		run.end()
	}

	private async runFile(
		run: vscode.TestRun,
		fileItem: vscode.TestItem,
		tests: vscode.TestItem[],
		token: vscode.CancellationToken,
		withCoverage: boolean,
	): Promise<{ dir: string; cwd: string; executable: string } | undefined> {
		const uri = fileItem.uri as vscode.Uri
		const folder = vscode.workspace.getWorkspaceFolder(uri)
		const executable = vFor(folder)
		if (!executable) {
			for (const test of tests) run.skipped(test)
			return undefined
		}
		const cwd = folder?.uri.fsPath ?? path.dirname(uri.fsPath)
		const all = tests.length === fileItem.children.size
		const coverageDir = withCoverage
			? fs.mkdtempSync(path.join(tempDir(), "vdev-coverage-"))
			: undefined
		const args = vCommandArgs("test", targetFrom(cwd, uri.fsPath), {
			profile: this.profiles.current(),
			stats: true,
			runOnly: all ? undefined : tests.map((test) => test.label),
			coverageDir,
		})
		for (const test of tests) run.started(test)
		run.appendOutput(`> v ${args.join(" ")}\r\n`)
		const started = Date.now()
		const result = await execute(executable, args, cwd, token)
		run.appendOutput(result.output.replace(/\r?\n/g, "\r\n"))
		if (token.isCancellationRequested) {
			for (const test of tests) run.skipped(test)
			return coverageDir ? { dir: coverageDir, cwd, executable } : undefined
		}
		const report = parseTestOutput(result.output)
		const settled = settleTests(
			tests.map((test) => test.label),
			report,
			result.code !== 0
				? `The test file did not build or run:\n${outputTail(result.output)}`
				: undefined,
		)
		const elapsed = Date.now() - started
		for (const test of tests) {
			const outcome = settled.get(test.label)
			if (!outcome) continue
			const duration = outcome.result?.durationMs
			this.lastOutcomes.set(test.id, outcome.outcome)
			switch (outcome.outcome) {
				case "passed":
					run.passed(test, duration)
					break
				case "failed":
					run.failed(
						test,
						this.failureMessages(test, outcome.result?.failures ?? [], cwd),
						duration,
					)
					break
				case "errored": {
					const message = new vscode.TestMessage(
						outcome.message ?? "The test did not run.",
					)
					const error = report.compileErrors[0]
					message.location = error
						? new vscode.Location(
								vscode.Uri.file(path.resolve(cwd, error.file)),
								new vscode.Position(error.line, error.column),
							)
						: test.uri && test.range
							? new vscode.Location(test.uri, test.range.start)
							: undefined
					run.errored(test, message, tests.length === 1 ? elapsed : undefined)
					break
				}
				case "skipped":
					run.skipped(test)
					break
			}
		}
		return coverageDir ? { dir: coverageDir, cwd, executable } : undefined
	}

	private failureMessages(
		test: vscode.TestItem,
		failures: TestFailure[],
		cwd: string,
	): vscode.TestMessage[] {
		if (failures.length === 0) {
			const message = new vscode.TestMessage("The test failed.")
			if (test.uri && test.range)
				message.location = new vscode.Location(test.uri, test.range.start)
			return [message]
		}
		return failures.map((failure) => {
			const sides = assertionSides(failure.message)
			const message = sides
				? vscode.TestMessage.diff(failure.message, sides.expected, sides.actual)
				: new vscode.TestMessage(failure.message)
			message.location = new vscode.Location(
				vscode.Uri.file(path.resolve(cwd, failure.file)),
				new vscode.Position(failure.line, 0),
			)
			return message
		})
	}

	/** Turns the coverage counters of a run into VS Code's coverage: one
	 * `v cover --lcov` per counters folder, only for files of the workspace
	 * that are not tests. */
	private async reportCoverage(
		run: vscode.TestRun,
		dirs: { dir: string; cwd: string; executable: string }[],
		token: vscode.CancellationToken,
	): Promise<void> {
		const collected: FileCoverageData[] = []
		for (const entry of dirs) {
			const lcov = path.join(entry.dir, "vdev.lcov")
			const result = await execute(
				entry.executable,
				["cover", entry.dir, "--lcov", lcov, "-A"],
				entry.cwd,
				token,
			)
			if (result.code !== 0 && !fs.existsSync(lcov)) {
				run.appendOutput(`v cover failed:\r\n${result.output.replace(/\r?\n/g, "\r\n")}`)
				continue
			}
			try {
				collected.push(...parseLcov(fs.readFileSync(lcov, "utf8")))
			} catch {
				// No report: nothing was instrumented.
			}
		}
		this.lastCoverage = []
		const roots = (vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri.fsPath)
		for (const file of mergeCoverage(collected, (name) => path.resolve(name).toLowerCase())) {
			const full = path.resolve(file.file)
			if (isTestFile(full) || !roots.some((root) => isInside(full, root))) continue
			const details = file.lines.map(
				(line) =>
					new vscode.StatementCoverage(line.hits, new vscode.Position(line.line, 0)),
			)
			const declarations = file.functions.map(
				(fn) =>
					new vscode.DeclarationCoverage(
						fn.name,
						fn.hits,
						new vscode.Position(fn.line, 0),
					),
			)
			const all: vscode.FileCoverageDetail[] = [...details, ...declarations]
			const coverage = vscode.FileCoverage.fromDetails(vscode.Uri.file(full), all)
			this.coverageDetails.set(coverage, all)
			run.addCoverage(coverage)
			this.lastCoverage.push(full)
		}
	}

	private async debug(
		request: vscode.TestRunRequest,
		token: vscode.CancellationToken,
	): Promise<void> {
		const groups = this.collect(request)
		const run = this.controller.createTestRun(request, undefined, false)
		for (const [fileItem, tests] of groups) {
			if (token.isCancellationRequested) break
			const all = tests.length === fileItem.children.size
			for (const test of tests) run.started(test)
			const started = await debugTests(
				(fileItem.uri as vscode.Uri).fsPath,
				all ? [] : tests.map((test) => test.label),
			)
			if (!started) {
				for (const test of tests) run.skipped(test)
				continue
			}
			// A debug session has no outcome to report: what happened is what
			// the user saw in it. The tests go back to their last state.
			await new Promise<void>((resolve) => {
				const done = vscode.debug.onDidTerminateDebugSession(() => {
					done.dispose()
					resolve()
				})
				token.onCancellationRequested(() => {
					void vscode.debug.stopDebugging()
					done.dispose()
					resolve()
				})
			})
		}
		run.end()
	}

	dispose(): void {
		for (const disposable of this.disposables) disposable.dispose()
	}
}
