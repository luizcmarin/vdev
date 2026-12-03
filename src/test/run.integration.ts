import * as assert from "node:assert/strict"
import * as path from "node:path"
import * as vscode from "vscode"
import type { VDevApi } from "../extension"

/** End-to-end checks of running, testing and debugging in a real VS Code, with
 * a real V compiler, GDB and lldb-dap. Driven by `npm run test:run`
 * (`scripts/test-run.cjs` writes the project). */

async function waitFor<T>(
	getValue: () => Promise<T | undefined> | T | undefined,
	label: string,
	timeout = 120_000,
): Promise<T> {
	const deadline = Date.now() + timeout
	while (Date.now() < deadline) {
		const value = await getValue()
		if (value !== undefined) return value
		await new Promise((resolve) => setTimeout(resolve, 250))
	}
	throw new Error(`Timed out waiting for ${label}`)
}

function step(name: string): void {
	console.log(`  ✔ ${name}`)
}

function note(name: string): void {
	console.log(`  - ${name}`)
}

interface DapMessage {
	type: string
	event?: string
	command?: string
	body?: Record<string, unknown>
}

/** Every message the adapters send, for the checks below. */
const messages: DapMessage[] = []
vscode.debug.registerDebugAdapterTrackerFactory("v", {
	createDebugAdapterTracker: () => ({
		onDidSendMessage: (message: DapMessage) => messages.push(message),
	}),
})

interface Variable {
	name: string
	value: string
	variablesReference: number
}

async function variablesOf(session: vscode.DebugSession, frameId: number): Promise<Variable[]> {
	const { scopes } = (await session.customRequest("scopes", { frameId })) as {
		scopes: { name: string; variablesReference: number }[]
	}
	const all: Variable[] = []
	for (const scope of scopes) {
		if (/regist/i.test(scope.name)) continue
		try {
			const { variables } = (await session.customRequest("variables", {
				variablesReference: scope.variablesReference,
			})) as { variables: Variable[] }
			all.push(...variables)
		} catch {
			// A scope the target does not have (GDB's thread-locals on Windows):
			// VS Code shows it empty, and so does this check.
		}
	}
	return all
}

async function children(session: vscode.DebugSession, variable: Variable): Promise<string[]> {
	const { variables } = (await session.customRequest("variables", {
		variablesReference: variable.variablesReference,
	})) as { variables: Variable[] }
	return variables.map((child) => child.value)
}

async function stopSession(session: vscode.DebugSession): Promise<void> {
	const ended = new Promise<void>((resolve) => {
		const listener = vscode.debug.onDidTerminateDebugSession((ending) => {
			if (ending.id === session.id) {
				listener.dispose()
				resolve()
			}
		})
	})
	await vscode.debug.stopDebugging(session)
	await Promise.race([ended, new Promise((resolve) => setTimeout(resolve, 10_000))])
}

/** Starts a session and waits for its first stop at a breakpoint. */
async function startAndStop(
	start: () => Thenable<boolean>,
): Promise<{ session: vscode.DebugSession; threadId: number }> {
	const before = messages.length
	assert.ok(await start(), "the debug session did not start")
	const session = await waitFor(() => vscode.debug.activeDebugSession, "a debug session")
	const stopped = await waitFor(
		() =>
			messages
				.slice(before)
				.find((message) => message.type === "event" && message.event === "stopped"),
		"the breakpoint",
	)
	return { session, threadId: Number(stopped.body?.threadId ?? 1) }
}

async function debugChecks(
	api: VDevApi,
	kind: "gdb" | "lldb",
	folder: vscode.WorkspaceFolder,
	calc: vscode.Uri,
	test: vscode.Uri,
): Promise<void> {
	await vscode.workspace
		.getConfiguration("vdev.debug")
		.update("adapter", kind, vscode.ConfigurationTarget.Global)
	vscode.debug.removeBreakpoints(vscode.debug.breakpoints)
	vscode.debug.addBreakpoints([
		new vscode.SourceBreakpoint(new vscode.Location(calc, new vscode.Position(8, 0))),
	])
	const label = kind === "gdb" ? "GDB" : "lldb-dap"
	const before = messages.length
	const { session, threadId } = await startAndStop(() =>
		vscode.debug.startDebugging(folder, {
			type: "v",
			request: "launch",
			name: `calc (${kind})`,
			program: calc.fsPath,
		}),
	)
	assert.equal(session.configuration.vdevAdapter, kind)
	const { stackFrames } = (await session.customRequest("stackTrace", { threadId })) as {
		stackFrames: { id: number; name: string; line: number; source?: { path?: string } }[]
	}
	const top = stackFrames[0]
	assert.ok(top)
	assert.equal(path.basename(top.source?.path ?? ""), "calc.v", JSON.stringify(top))
	assert.equal(top.line, 9)
	step(`${label}: stops at a breakpoint in calc.v:9, inside ${top.name}`)

	const args = await variablesOf(session, top.id)
	const a = args.find((variable) => variable.name === "a")
	const b = args.find((variable) => variable.name === "b")
	assert.equal(a?.value, "1")
	assert.equal(b?.value, "3")
	step(`${label}: arguments a=1, b=3`)

	const caller = stackFrames.find((frame) => /main/.test(frame.name) && frame !== top)
	assert.ok(caller, `no caller in ${stackFrames.map((frame) => frame.name).join(", ")}`)
	const locals = await variablesOf(session, caller.id)
	const value = (name: string) => locals.find((variable) => variable.name === name)
	assert.match(value("name")?.value ?? "", /hello V/)
	const nums = value("nums")
	assert.match(nums?.value ?? "", /len=3/)
	assert.deepEqual(await children(session, nums as Variable), ["1", "2", "3"])
	const ages = value("ages")
	assert.match(ages?.value ?? "", /len=1/)
	assert.ok((await children(session, ages as Variable)).includes("42"))
	const pts = value("pts")
	assert.match(pts?.value ?? "", /len=1/)
	step(`${label}: pretty printers show the string, the array [1, 2, 3] and the map {bob: 42}`)

	await session.customRequest("continue", { threadId })
	await waitFor(
		() =>
			messages
				.slice(before)
				.find((message) => message.type === "event" && message.event === "terminated")
				? true
				: undefined,
		"the program to end",
		60_000,
	)
	const output = messages
		.slice(before)
		.filter((message) => message.event === "output")
		.map((message) => String(message.body?.output ?? ""))
		.join("")
	if (output.includes("hello V 4 1 1")) step(`${label}: program output reaches the Debug Console`)
	else
		note(
			`${label}: the program's output did not reach the Debug Console (it went to a console)`,
		)
	await stopSession(session)

	// A test function, through the Testing view's way in: -run-only.
	vscode.debug.removeBreakpoints(vscode.debug.breakpoints)
	vscode.debug.addBreakpoints([
		new vscode.SourceBreakpoint(new vscode.Location(test, new vscode.Position(4, 0))),
	])
	const testSession = await startAndStop(() =>
		vscode.debug.startDebugging(folder, {
			type: "v",
			request: "launch",
			name: `test_add (${kind})`,
			program: test.fsPath,
			runOnly: ["test_add"],
		}),
	)
	const testStack = (await testSession.session.customRequest("stackTrace", {
		threadId: testSession.threadId,
	})) as { stackFrames: { id: number; line: number; source?: { path?: string } }[] }
	const testTop = testStack.stackFrames[0]
	assert.equal(path.basename(testTop?.source?.path ?? ""), "calc_test.v")
	assert.equal(testTop?.line, 5)
	const testLocals = await variablesOf(testSession.session, testTop?.id ?? 0)
	assert.equal(testLocals.find((variable) => variable.name === "sum")?.value, "3")
	step(`${label}: debugs one test function (test_add, sum=3)`)
	await stopSession(testSession.session)
	vscode.debug.removeBreakpoints(vscode.debug.breakpoints)
	void api
}

async function runTask(task: vscode.Task): Promise<number | undefined> {
	const ended = new Promise<number | undefined>((resolve) => {
		const listener = vscode.tasks.onDidEndTaskProcess((event) => {
			if (event.execution.task.name === task.name) {
				listener.dispose()
				resolve(event.exitCode)
			}
		})
	})
	await vscode.tasks.executeTask(task)
	return Promise.race([
		ended,
		new Promise<number | undefined>((_, reject) =>
			setTimeout(() => reject(new Error(`task ${task.name} did not end`)), 120_000),
		),
	])
}

async function externalProject(api: VDevApi, workspace: string): Promise<void> {
	await api.tests.controller.resolveHandler?.(undefined)
	const files: vscode.TestItem[] = []
	api.tests.controller.items.forEach((item) => files.push(item))
	assert.ok(files.length > 0, "no _test.v files found")
	await vscode.commands.executeCommand("testing.runAll")
	let tests = 0
	for (const file of files) tests += file.children.size
	const outcomes = await waitFor(
		() => (api.tests.lastOutcomes.size >= tests ? api.tests.lastOutcomes : undefined),
		"every test to finish",
		600_000,
	)
	const counts = new Map<string, number>()
	for (const outcome of outcomes.values()) counts.set(outcome, (counts.get(outcome) ?? 0) + 1)
	step(
		`Testing view in ${path.basename(workspace)}: ${files.length} files, ${tests} tests (` +
			[...counts].map(([outcome, count]) => `${count} ${outcome}`).join(", ") +
			")",
	)
	for (const file of files) {
		const names: string[] = []
		file.children.forEach((child) => names.push(child.label))
		console.log(`      ${file.label}: ${names.join(", ")}`)
	}
}

export async function run(): Promise<void> {
	const workspace = process.env.TEST_WORKSPACE
	assert.ok(workspace)
	const extension = vscode.extensions.getExtension<VDevApi>("luizcmarin.v-dev")
	assert.ok(extension)
	const api = await extension.activate()
	if (process.env.TEST_EXTERNAL) {
		await externalProject(api, workspace)
		return
	}
	const folder = vscode.workspace.workspaceFolders?.[0]
	assert.ok(folder)
	const calc = vscode.Uri.file(path.join(workspace, "calc.v"))
	const test = vscode.Uri.file(path.join(workspace, "calc_test.v"))

	// Lenses.
	const document = await vscode.workspace.openTextDocument(calc)
	await vscode.window.showTextDocument(document)
	const lenses = await waitFor(async () => {
		const found = await vscode.commands.executeCommand<vscode.CodeLens[]>(
			"vscode.executeCodeLensProvider",
			calc,
		)
		return found && found.length >= 2 ? found : undefined
	}, "the Run and Debug lenses")
	assert.deepEqual(
		lenses.map((lens) => [lens.command?.command, lens.range.start.line]),
		[
			["vdev.run", 11],
			["vdev.debugMain", 11],
		],
	)
	step("Run and Debug lenses above fn main()")

	// Tasks.
	const allTasks = await vscode.tasks.fetchTasks({ type: "vdev" })
	const tasks = allTasks.filter((task) => task.source === "V")
	assert.deepEqual(tasks.map((task) => task.name).sort(), [
		"Build",
		"Check",
		"Format",
		"Run",
		"Test",
		"Vet",
	])
	step("the task list offers Build, Run, Test, Check, Vet and Format")
	assert.equal(await runTask(tasks.find((task) => task.name === "Build") as vscode.Task), 0)
	step("the Build task builds the project")

	await api.profiles.select("Release")
	const ran = new Promise<vscode.TaskProcessEndEvent>((resolve) => {
		const listener = vscode.tasks.onDidEndTaskProcess((event) => {
			listener.dispose()
			resolve(event)
		})
	})
	await vscode.commands.executeCommand("vdev.run", calc)
	const runEnd = await ran
	assert.equal(runEnd.exitCode, 0)
	assert.equal(runEnd.execution.task.name, "Run (Release): calc.v")
	const execution = runEnd.execution.task.execution as vscode.ProcessExecution
	assert.deepEqual(execution.args, ["-prod", "run", "calc.v"])
	await api.profiles.select("Default")
	step("Run uses the selected profile: v -prod run calc.v")

	// Problems from a task, through the $vdev problem matcher.
	const bad = vscode.Uri.file(path.join(workspace, "bad", "bad.v"))
	await vscode.workspace.fs.writeFile(
		bad,
		Buffer.from("module main\n\nfn main() {\n\tx := y\n}\n"),
	)
	// A `vdev` task of tasks.json, resolved by the provider.
	const check = allTasks.find((task) => task.name === "check bad")
	assert.ok(check, `no "check bad" in ${allTasks.map((task) => task.name).join(", ")}`)
	await runTask(check)
	const problems = await waitFor(() => {
		const found = vscode.languages.getDiagnostics(bad).filter((item) => item.source === "v")
		return found.length > 0 ? found : undefined
	}, "a problem in bad/bad.v")
	assert.match(problems[0]?.message ?? "", /undefined variable/)
	assert.equal(problems[0]?.range.start.line, 3)
	await vscode.workspace.fs.delete(vscode.Uri.file(path.join(workspace, "bad")), {
		recursive: true,
	})
	step("a vdev task's errors land in Problems (bad/bad.v:4)")

	// Toggle test file.
	await vscode.commands.executeCommand("vdev.toggleTestFile")
	await waitFor(
		() =>
			vscode.window.activeTextEditor?.document.uri.fsPath.endsWith("calc_test.v")
				? true
				: undefined,
		"calc_test.v to open",
	)
	step("Toggle Test File opens calc_test.v")

	// Testing view.
	const fileItem = await waitFor(
		() => api.tests.controller.items.get(test.toString()),
		"calc_test.v in the Testing view",
	)
	const names: string[] = []
	fileItem.children.forEach((child) => names.push(child.label))
	assert.deepEqual(names, ["test_add", "test_bad", "test_boom", "test_after"])
	step("the Testing view lists test_add, test_bad, test_boom and test_after")

	await vscode.commands.executeCommand("testing.runAll")
	const outcomes = await waitFor(
		() => (api.tests.lastOutcomes.size >= 4 ? api.tests.lastOutcomes : undefined),
		"the test results",
	)
	const outcome = (name: string) => outcomes.get(`${test.toString()}#${name}`)
	assert.equal(outcome("test_add"), "passed")
	assert.equal(outcome("test_bad"), "failed")
	assert.equal(outcome("test_boom"), "errored")
	assert.equal(outcome("test_after"), "skipped")
	step("Run: test_add passes, test_bad fails, test_boom panics, test_after never runs")

	api.tests.lastCoverage = []
	await vscode.commands.executeCommand("testing.coverageAll")
	const covered = await waitFor(
		() => (api.tests.lastCoverage.length > 0 ? api.tests.lastCoverage : undefined),
		"a coverage report",
	)
	assert.deepEqual(
		covered.map((file) => path.basename(file)),
		["calc.v"],
	)
	step("Coverage: calc.v is reported, the test file and the V tools are not")

	// Debugging, with each adapter that is there.
	for (const kind of ["gdb", "lldb"] as const) {
		try {
			await debugChecks(api, kind, folder, calc, test)
		} catch (error) {
			const text = String(error instanceof Error ? error.message : error)
			if (/not on PATH|DAP needs/.test(text)) note(`${kind}: not installed, skipped`)
			else throw error
		}
	}
}
