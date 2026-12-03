import * as fs from "node:fs"
import * as vscode from "vscode"
import { resolveV } from "../core/toolchain"
import {
	allProfiles,
	type BuildProfile,
	commandLabel,
	describeProfile,
	isToolKind,
	programTarget,
	targetFrom,
	usesProfile,
	vCommandArgs,
	type VCommandKind,
	vCommandKinds,
	toolLabel,
	vToolArgs,
	type VToolKind,
} from "../core/vCommands"
import { isTestFile } from "../core/vTests"

/** What a `vdev` task in `tasks.json` says. */
export interface VTaskDefinition extends vscode.TaskDefinition {
	type: "vdev"
	command: VCommandKind | VToolKind
	/** File or folder, relative to the workspace folder; `.` when left out. */
	target?: string
	/** A build profile by name; the selected one when left out. */
	profile?: string
	/** Arguments for the program (run, watch), or module names and search
	 * words (install, update, remove, search, why). */
	args?: string[]
}

const profileKey = "vdev.profile"

/** The build profiles and the one selected for this workspace. */
export class Profiles implements vscode.Disposable {
	private readonly changed = new vscode.EventEmitter<void>()
	readonly onDidChange = this.changed.event
	private readonly listener: vscode.Disposable

	constructor(private readonly context: vscode.ExtensionContext) {
		this.listener = vscode.workspace.onDidChangeConfiguration((event) => {
			if (event.affectsConfiguration("vdev.profiles")) this.changed.fire()
		})
	}

	all(): BuildProfile[] {
		return allProfiles(vscode.workspace.getConfiguration("vdev").get<unknown>("profiles", []))
			.profiles
	}

	problems(): string[] {
		return allProfiles(vscode.workspace.getConfiguration("vdev").get<unknown>("profiles", []))
			.problems
	}

	get(name: string | undefined): BuildProfile | undefined {
		return this.all().find((profile) => profile.name === name)
	}

	/** The selected profile; `Default` until one is picked. */
	current(): BuildProfile {
		const all = this.all()
		const name = this.context.workspaceState.get<string>(profileKey)
		return all.find((profile) => profile.name === name) ?? (all[0] as BuildProfile)
	}

	async select(name: string): Promise<void> {
		await this.context.workspaceState.update(profileKey, name)
		this.changed.fire()
	}

	async pick(): Promise<void> {
		const current = this.current().name
		const chosen = await vscode.window.showQuickPick(
			this.all().map((profile) => ({
				label: profile.name,
				description: describeProfile(profile),
				picked: profile.name === current,
			})),
			{
				title: "Build profile for Run, Build, Test and Watch",
				placeHolder: `Current: ${current}. Add your own in the vdev.profiles setting.`,
			},
		)
		if (chosen) await this.select(chosen.label)
	}

	dispose(): void {
		this.changed.dispose()
		this.listener.dispose()
	}
}

/** The `v` to run for files under `folder`, or undefined after telling the user. */
export function vFor(folder: vscode.WorkspaceFolder | undefined): string | undefined {
	const configured = vscode.workspace
		.getConfiguration("vdev", folder?.uri)
		.get<string>("executablePath", "")
	const executable = resolveV(configured, folder?.uri.fsPath)
	if (!executable) {
		void vscode.window.showErrorMessage(
			"VDev cannot find the V compiler. Install V or set `vdev.executablePath`.",
		)
	}
	return executable
}

/** Whether a folder holds a V project: a `v.mod`, or `.v` files at its top. */
export function isVFolder(folder: string): boolean {
	try {
		return fs
			.readdirSync(folder)
			.some((name) => name === "v.mod" || name.endsWith(".v") || name.endsWith(".vsh"))
	} catch {
		return false
	}
}

/** A task that runs `v` for `definition` in `folder`. */
export function createVTask(
	definition: VTaskDefinition,
	folder: vscode.WorkspaceFolder,
	executable: string,
	profile: BuildProfile | undefined,
): vscode.Task {
	if (isToolKind(definition.command)) return createToolTask(definition, folder, executable)
	const command = definition.command
	const target = definition.target ?? "."
	const args = vCommandArgs(command, target, {
		profile,
		programArgs: definition.args,
	})
	const label = `${commandLabel(command, profile)}${target === "." ? "" : `: ${target}`}`
	const task = new vscode.Task(
		definition,
		folder,
		label,
		"V",
		new vscode.ProcessExecution(executable, args, { cwd: folder.uri.fsPath }),
		command === "watch" ? [] : ["$vdev", "$vdev-notice"],
	)
	task.isBackground = command === "watch"
	task.presentationOptions = {
		reveal: vscode.TaskRevealKind.Always,
		panel: vscode.TaskPanelKind.Dedicated,
		clear: true,
		showReuseMessage: false,
	}
	if (command === "build") task.group = vscode.TaskGroup.Build
	if (command === "test") task.group = vscode.TaskGroup.Test
	return task
}

/** A task for one of V's tools (`v self`, `v install`...), run from the
 * workspace folder so VPM records a project's dependencies next to its `v.mod`. */
function createToolTask(
	definition: VTaskDefinition,
	folder: vscode.WorkspaceFolder,
	executable: string,
): vscode.Task {
	const kind = definition.command as VToolKind
	const task = new vscode.Task(
		definition,
		folder,
		toolLabel(kind, definition.args),
		"V",
		new vscode.ProcessExecution(executable, vToolArgs(kind, definition.args), {
			cwd: folder.uri.fsPath,
		}),
		// `v self` compiles the compiler: its errors are V errors too.
		kind === "self" || kind === "up" ? ["$vdev"] : [],
	)
	task.presentationOptions = {
		reveal: vscode.TaskRevealKind.Always,
		panel: vscode.TaskPanelKind.Dedicated,
		clear: true,
		showReuseMessage: false,
	}
	return task
}

/** Runs one of V's tools as a task in the first workspace folder. */
export async function runVTool(
	kind: VToolKind,
	args: readonly string[] = [],
	folder = vscode.workspace.workspaceFolders?.[0],
): Promise<vscode.TaskExecution | undefined> {
	if (!folder) {
		void vscode.window.showWarningMessage("Open a folder first.")
		return undefined
	}
	const executable = vFor(folder)
	if (!executable) return undefined
	return vscode.tasks.executeTask(
		createVTask(
			{ type: "vdev", command: kind, args: [...args] },
			folder,
			executable,
			undefined,
		),
	)
}

export interface VArgsOptions {
	/** The terminal's name. */
	name: string
	/** What goes after `v`. */
	args: string[]
	/** Names the kind of tool in the task definition, e.g. `profile`. */
	kind: string
	/** Where it runs; the workspace folder when left out. */
	cwd?: string
	folder?: vscode.WorkspaceFolder
	/** `$vdev` reads V errors into Problems. */
	problemMatchers?: string[]
}

/** Runs `v <args>` as a task: the Tools tab's way to run a V tool that has
 * no fixed command line (`v -profile`, `v reduce`, `v bin2v`...). */
export async function runVArgs(options: VArgsOptions): Promise<vscode.TaskExecution | undefined> {
	const folder = options.folder ?? vscode.workspace.workspaceFolders?.[0]
	if (!folder) {
		void vscode.window.showWarningMessage("Open a folder first.")
		return undefined
	}
	const executable = vFor(folder)
	if (!executable) return undefined
	const task = new vscode.Task(
		{ type: "vdev", command: options.kind as VToolKind, args: options.args },
		folder,
		options.name,
		"V",
		new vscode.ProcessExecution(executable, options.args, {
			cwd: options.cwd ?? folder.uri.fsPath,
		}),
		options.problemMatchers ?? [],
	)
	task.presentationOptions = {
		reveal: vscode.TaskRevealKind.Always,
		panel: vscode.TaskPanelKind.Dedicated,
		clear: true,
		showReuseMessage: false,
	}
	return vscode.tasks.executeTask(task)
}

/** The exit code of a task once it ends; undefined if it never started a
 * process or was stopped. */
export function taskEnded(execution: vscode.TaskExecution): Promise<number | undefined> {
	return new Promise((resolve) => {
		const listener = vscode.tasks.onDidEndTaskProcess((event) => {
			if (event.execution !== execution) return
			listener.dispose()
			resolve(event.exitCode)
		})
	})
}

/** Offers Build, Run, Test, Check, Vet and Format for each V workspace
 * folder in the Run Task list, and runs the `vdev` tasks of `tasks.json`. */
export class VTaskProvider implements vscode.TaskProvider {
	static readonly type = "vdev"

	constructor(private readonly profiles: Profiles) {}

	provideTasks(): vscode.Task[] {
		const tasks: vscode.Task[] = []
		for (const folder of vscode.workspace.workspaceFolders ?? []) {
			if (!isVFolder(folder.uri.fsPath)) continue
			const configured = vscode.workspace
				.getConfiguration("vdev", folder.uri)
				.get<string>("executablePath", "")
			const executable = resolveV(configured, folder.uri.fsPath)
			if (!executable) continue
			for (const command of vCommandKinds) {
				if (command === "watch") continue
				tasks.push(
					createVTask(
						{ type: "vdev", command },
						folder,
						executable,
						this.profiles.current(),
					),
				)
			}
		}
		return tasks
	}

	resolveTask(task: vscode.Task): vscode.Task | undefined {
		const definition = task.definition as VTaskDefinition
		if (
			!vCommandKinds.includes(definition.command as VCommandKind) &&
			!isToolKind(definition.command)
		) {
			return undefined
		}
		const folder =
			typeof task.scope === "object" && task.scope !== null && "uri" in task.scope
				? (task.scope as vscode.WorkspaceFolder)
				: vscode.workspace.workspaceFolders?.[0]
		if (!folder) return undefined
		const configured = vscode.workspace
			.getConfiguration("vdev", folder.uri)
			.get<string>("executablePath", "")
		const executable = resolveV(configured, folder.uri.fsPath)
		if (!executable) return undefined
		const profile =
			!isToolKind(definition.command) && usesProfile(definition.command)
				? (this.profiles.get(definition.profile) ?? this.profiles.current())
				: undefined
		const resolved = createVTask(definition, folder, executable, profile)
		// VS Code requires the resolved task to keep the definition it was given.
		return new vscode.Task(
			definition,
			folder,
			resolved.name,
			resolved.source,
			resolved.execution,
			resolved.problemMatchers,
		)
	}
}

/** Where a command acts: the folder of the active V file, or the first V
 * workspace folder. Run, Build and Watch take the program of the active file
 * (the file, or its folder when other `module main` files go with it); the
 * other commands take the whole folder. */
export function commandTarget(
	kind: VCommandKind,
	uri?: vscode.Uri,
): { folder: vscode.WorkspaceFolder; target: string } | undefined {
	const file =
		uri ??
		(vscode.window.activeTextEditor?.document.languageId === "v"
			? vscode.window.activeTextEditor.document.uri
			: undefined)
	const folder =
		(file && vscode.workspace.getWorkspaceFolder(file)) ??
		vscode.workspace.workspaceFolders?.find((candidate) => isVFolder(candidate.uri.fsPath)) ??
		vscode.workspace.workspaceFolders?.[0]
	if (!folder) return undefined
	if (!file || file.scheme !== "file") return { folder, target: "." }
	const root = folder.uri.fsPath
	if (kind === "run" || kind === "build" || kind === "watch") {
		if (isTestFile(file.fsPath)) return { folder, target: "." }
		return { folder, target: targetFrom(root, programTarget(file.fsPath)) }
	}
	if (kind === "test" && uri) return { folder, target: targetFrom(root, file.fsPath) }
	return { folder, target: "." }
}

/** Runs a V command as a task, so it gets its own terminal, its errors land
 * in Problems, and running it again reuses that terminal. */
export async function runVCommand(
	kind: VCommandKind,
	profiles: Profiles,
	uri?: vscode.Uri,
): Promise<vscode.TaskExecution | undefined> {
	const where = commandTarget(kind, uri)
	if (!where) {
		void vscode.window.showWarningMessage("Open a folder with a V project first.")
		return undefined
	}
	const executable = vFor(where.folder)
	if (!executable) return undefined
	const profile = usesProfile(kind) ? profiles.current() : undefined
	const task = createVTask(
		{ type: "vdev", command: kind, target: where.target },
		where.folder,
		executable,
		profile,
	)
	return vscode.tasks.executeTask(task)
}
