import { execFile } from "node:child_process"
import * as fs from "node:fs"
import * as path from "node:path"
import * as vscode from "vscode"
import {
	adapterCommand,
	adapterLaunch,
	adapterNames,
	adapterOrder,
	type DebugAdapterKind,
	debugBuildArgs,
	debugCompiler,
	debugOutputPath,
	gdbDapMinimum,
	locateGdb,
	missingAdapterAdvice,
	missingCompilerAdvice,
	parseGdbMajor,
	type VLaunchRequest,
} from "../core/debugSetup"
import { launchCommand } from "../core/runner"
import { expandPath, findInPath } from "../core/toolchain"
import { programTarget } from "../core/vCommands"
import { isTestFile } from "../core/vTests"
import { vFor } from "./vtasks"

export const debugType = "v"

const isFile = (file: string) => {
	try {
		return fs.statSync(file).isFile()
	} catch {
		return false
	}
}

/** Fields VDev adds to a resolved configuration for its adapter factory. */
interface ResolvedExtras {
	vdevAdapter: DebugAdapterKind
	vdevAdapterPath: string
	vdevBinary: string
	vdevProgram: string
}

interface FoundAdapter {
	kind: DebugAdapterKind
	executable: string
}

function run(executable: string, args: string[], cwd?: string, token?: vscode.CancellationToken) {
	return new Promise<{ code: number; output: string }>((resolve) => {
		const launch = launchCommand(executable, args)
		const child = execFile(
			launch.command,
			launch.args,
			{
				cwd,
				windowsHide: true,
				windowsVerbatimArguments: launch.verbatim,
				maxBuffer: 32 * 1024 * 1024,
				env: { ...process.env, VCOLORS: "never" },
			},
			(error, stdout, stderr) => {
				const code = error === null ? 0 : typeof error.code === "number" ? error.code : -1
				resolve({ code, output: `${String(stdout)}${String(stderr)}` })
			},
		)
		token?.onCancellationRequested(() => child.kill())
	})
}

/** The first adapter that is there and new enough, in the configured order.
 * Each candidate is probed; the reasons the others were skipped are kept for
 * the error message. */
async function findAdapter(scope: vscode.Uri | undefined): Promise<FoundAdapter | string> {
	const config = vscode.workspace.getConfiguration("vdev.debug", scope)
	const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath
	const reasons: string[] = []
	for (const kind of adapterOrder(config.get<string>("adapter", "auto"), process.platform)) {
		const configured = expandPath(
			config.get<string>(kind === "gdb" ? "gdbPath" : "lldbDapPath", ""),
			folder,
		)
		const executable =
			kind === "gdb"
				? locateGdb(configured, process.platform, (name) => findInPath(name), isFile)
				: configured || adapterNames[kind].map((name) => findInPath(name)).find(Boolean)
		if (!executable) {
			reasons.push(`${adapterNames[kind][0]} is not on PATH`)
			continue
		}
		if (kind === "gdb") {
			const probe = await run(executable, ["--version"])
			const major = parseGdbMajor(probe.output)
			if (major === undefined || major < gdbDapMinimum) {
				reasons.push(
					`${executable} is GDB ${major ?? "of unknown version"}; DAP needs ${gdbDapMinimum} or newer`,
				)
				continue
			}
		}
		return { kind, executable }
	}
	return reasons.join("; ")
}

/** Builds a V program with debug information and hands it to GDB or
 * lldb-dap. The configuration the user writes names the `.v` program; the
 * adapter receives the built executable. */
export class VDebugProvider
	implements vscode.DebugConfigurationProvider, vscode.DebugAdapterDescriptorFactory
{
	private readonly binaries = new Map<string, string>()

	constructor(
		private readonly context: vscode.ExtensionContext,
		private readonly output: vscode.LogOutputChannel,
	) {}

	provideDebugConfigurations(): vscode.DebugConfiguration[] {
		return [
			{
				type: debugType,
				request: "launch",
				name: "Debug V program",
				program: "${workspaceFolder}",
			},
		]
	}

	/** F5 with no `launch.json`: debug the program of the active V file. */
	resolveDebugConfiguration(
		_folder: vscode.WorkspaceFolder | undefined,
		config: vscode.DebugConfiguration,
	): vscode.DebugConfiguration | undefined {
		if (!config.type && !config.request && !config.name) {
			const document = vscode.window.activeTextEditor?.document
			if (document?.languageId !== "v" || document.uri.scheme !== "file") {
				void vscode.window.showInformationMessage(
					"Open a V file to debug it, or add a `v` configuration to launch.json.",
				)
				return undefined
			}
			const file = document.uri.fsPath
			return {
				type: debugType,
				request: "launch",
				name: `Debug ${path.basename(file)}`,
				program: isTestFile(file) ? file : programTarget(file),
			}
		}
		if (!config.program) {
			void vscode.window.showErrorMessage("A `v` debug configuration needs `program`.")
			return undefined
		}
		return config
	}

	async resolveDebugConfigurationWithSubstitutedVariables(
		folder: vscode.WorkspaceFolder | undefined,
		config: vscode.DebugConfiguration,
		token?: vscode.CancellationToken,
	): Promise<vscode.DebugConfiguration | undefined> {
		if (config.request !== "launch") {
			void vscode.window.showErrorMessage(
				"VDev debugs V programs it builds: use `request: launch`.",
			)
			return undefined
		}
		const request = config as unknown as VLaunchRequest
		const program = path.resolve(folder?.uri.fsPath ?? process.cwd(), request.program)
		const scope = folder?.uri ?? vscode.Uri.file(program)
		const executable = vFor(folder ?? vscode.workspace.getWorkspaceFolder(scope))
		if (!executable) return undefined

		const debugConfig = vscode.workspace.getConfiguration("vdev.debug", scope)
		const compiler = debugCompiler(
			debugConfig.get<string>("cc", "auto"),
			process.platform,
			(name) => findInPath(name),
		)
		if (compiler.missing) {
			void vscode.window.showErrorMessage(missingCompilerAdvice)
			return undefined
		}
		const adapter = await findAdapter(scope)
		if (typeof adapter === "string") {
			void vscode.window.showErrorMessage(`${missingAdapterAdvice} (${adapter}.)`)
			return undefined
		}

		const binary = debugOutputPath(program)
		fs.mkdirSync(path.dirname(binary), { recursive: true })
		const compilerFlags = vscode.workspace.getConfiguration("vdev.compiler", scope)
		const args = debugBuildArgs({ ...request, program }, binary, compiler.cc, {
			defines: compilerFlags.get<string[]>("defines", []),
			extraArgs: compilerFlags.get<string[]>("extraArgs", []),
		})
		const cwd = request.cwd
			? path.resolve(folder?.uri.fsPath ?? process.cwd(), request.cwd)
			: (folder?.uri.fsPath ?? path.dirname(program))
		this.output.info(`Debug build: ${executable} ${args.join(" ")}`)
		const built = await vscode.window.withProgress(
			{
				location: vscode.ProgressLocation.Notification,
				title: `Building ${path.basename(program)} for debugging`,
				cancellable: true,
			},
			(_progress, cancel) => run(executable, args, cwd, cancel),
		)
		if (token?.isCancellationRequested) return undefined
		if (built.code !== 0 || !fs.existsSync(binary)) {
			this.output.error(`Debug build failed:\n${built.output}`)
			const first =
				built.output.split(/\r?\n/).find((line) => /: error: /.test(line)) ??
				"see the VDev output for details"
			const choice = await vscode.window.showErrorMessage(
				`The debug build failed: ${first}`,
				"Show Output",
			)
			if (choice) this.output.show(true)
			return undefined
		}

		const printers = vscode.Uri.joinPath(
			this.context.extensionUri,
			"debug",
			adapter.kind === "gdb" ? "gdb/v_printers.py" : "lldb/v_formatters.py",
		).fsPath
		const extras: ResolvedExtras = {
			vdevAdapter: adapter.kind,
			vdevAdapterPath: adapter.executable,
			vdevBinary: binary,
			vdevProgram: program,
		}
		return {
			type: debugType,
			request: "launch",
			name: config.name,
			...adapterLaunch(adapter.kind, request, binary, cwd, printers),
			...extras,
		}
	}

	createDebugAdapterDescriptor(
		session: vscode.DebugSession,
	): vscode.ProviderResult<vscode.DebugAdapterDescriptor> {
		const extras = session.configuration as unknown as Partial<ResolvedExtras>
		if (!extras.vdevAdapter || !extras.vdevAdapterPath) return undefined
		if (extras.vdevBinary) this.binaries.set(session.id, extras.vdevBinary)
		const printers = vscode.Uri.joinPath(
			this.context.extensionUri,
			"debug",
			"gdb",
			"v_printers.py",
		).fsPath
		const command = adapterCommand(extras.vdevAdapter, extras.vdevAdapterPath, printers)
		this.output.info(`Debug adapter: ${command.command} ${command.args.join(" ")}`)
		return new vscode.DebugAdapterExecutable(command.command, command.args)
	}

	/** Deletes the executable a finished session was running. */
	sessionEnded(session: vscode.DebugSession): void {
		const binary = this.binaries.get(session.id)
		if (!binary) return
		this.binaries.delete(session.id)
		// The debugger may still hold the file for a moment on Windows.
		setTimeout(() => fs.rm(binary, { force: true, maxRetries: 3 }, () => undefined), 1000)
	}
}

export function registerDebugging(
	context: vscode.ExtensionContext,
	output: vscode.LogOutputChannel,
): VDebugProvider {
	const provider = new VDebugProvider(context, output)
	context.subscriptions.push(
		vscode.debug.registerDebugConfigurationProvider(debugType, provider),
		vscode.debug.registerDebugAdapterDescriptorFactory(debugType, provider),
		vscode.debug.onDidTerminateDebugSession((session) => provider.sessionEnded(session)),
		vscode.commands.registerCommand("vdev.debugMain", (uri?: vscode.Uri) => {
			const file = uri ?? vscode.window.activeTextEditor?.document.uri
			if (!file || file.scheme !== "file") return
			const folder = vscode.workspace.getWorkspaceFolder(file)
			return vscode.debug.startDebugging(folder, {
				type: debugType,
				request: "launch",
				name: `Debug ${path.basename(file.fsPath)}`,
				program: programTarget(file.fsPath),
			})
		}),
	)
	return provider
}

/** Starts a debug session for some test functions of one test file. */
export function debugTests(
	file: string,
	functions: readonly string[],
	parent?: vscode.DebugSession,
): Thenable<boolean> {
	const folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(file))
	return vscode.debug.startDebugging(
		folder,
		{
			type: debugType,
			request: "launch",
			name: functions.length === 1 ? `Debug ${functions[0]}` : `Debug ${path.basename(file)}`,
			program: file,
			runOnly: [...functions],
		},
		parent ? { parentSession: parent } : undefined,
	)
}
