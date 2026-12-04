/** Running the V compiler for the language features. No `vscode` here.
 *
 * Two lanes, one compiler at a time in each: editor questions (hover,
 * completion...) never wait behind a diagnostics check of a large program, and
 * neither lane floods the machine with parallel compilers. A question is
 * dropped long before a full check would be, so a stuck compiler never leaves a
 * hover "Loading..." for minutes.
 */

import { execFile } from "node:child_process"

export type Lane = "query" | "check"

export interface RunResult {
	stdout: string
	stderr: string
	/** The exit code; -1 when the compiler did not run or was stopped. */
	code: number
}

export const laneTimeouts: Record<Lane, number> = { query: 30_000, check: 120_000 }

/** How to start `executable` with `args`. A `.bat` or `.cmd` wrapper (some V
 * installs put one on PATH) only runs through `cmd.exe`, with every argument
 * quoted, since Node refuses to start one directly. */
export function launchCommand(
	executable: string,
	args: readonly string[],
	platform: NodeJS.Platform = process.platform,
): { command: string; args: string[]; verbatim: boolean } {
	if (platform === "win32" && /\.(?:bat|cmd)$/i.test(executable)) {
		// Every character `cmd.exe` would act on gets a `^`, the quotes too, so
		// nothing is ever inside a quoted span: there `^` is literal and `%VAR%`
		// would still expand. The carets are gone by the time the wrapper runs.
		const caret = (value: string) => value.replace(/([()\][%!^"`<>&|;, *?])/g, "^$1")
		// A quote inside is `""`, which keeps the quotes paired when the wrapper
		// reads `%*` again; the program's parser takes `\"` as an escaped quote,
		// so the backslashes before a quote, or before the closing one, double.
		const quote = (value: string) => `"${quoteInside(value)}"`
		const line = [caret(executable), ...args.map((arg) => caret(quote(arg)))].join(" ")
		return { command: "cmd.exe", args: ["/d", "/s", "/c", `"${line}"`], verbatim: true }
	}
	return { command: executable, args: [...args], verbatim: false }
}

/** The inside of a quoted `cmd.exe` argument: a quote becomes `""` and the
 * backslashes before it, or at the end, double. One pass, so a long run of
 * backslashes costs no more than its length. */
function quoteInside(value: string): string {
	let out = ""
	let slashes = 0
	for (const ch of value) {
		if (ch === "\\") {
			slashes += 1
			continue
		}
		const quote = ch === '"'
		out += "\\".repeat(quote ? slashes * 2 : slashes) + (quote ? '""' : ch)
		slashes = 0
	}
	return out + "\\".repeat(slashes * 2)
}

export class CompilerRunner {
	private readonly lanes: Record<Lane, Promise<unknown>> = {
		query: Promise.resolve(),
		check: Promise.resolve(),
	}
	private running = 0
	/** How many compilers this runner has started. */
	started = 0

	constructor(
		private readonly log: (message: string) => void = () => undefined,
		/** Told how many compilers run, each time that changes. */
		private readonly onBusy: (running: number) => void = () => undefined,
	) {}

	/** Run `executable` in `cwd`. A non-zero exit is an answer (diagnostics),
	 * not a failure; nothing here throws. */
	run(
		executable: string | undefined,
		args: string[],
		cwd: string,
		lane: Lane,
		signal?: AbortSignal,
	): Promise<RunResult> {
		const job = this.lanes[lane].then(
			() =>
				new Promise<RunResult>((resolve) => {
					if (signal?.aborted || !executable) {
						if (!executable) this.log("No V compiler to run.")
						resolve({ stdout: "", stderr: "", code: -1 })
						return
					}
					const launch = launchCommand(executable, args)
					this.started += 1
					this.busy(+1)
					const child = execFile(
						launch.command,
						launch.args,
						{
							cwd,
							windowsHide: true,
							windowsVerbatimArguments: launch.verbatim,
							timeout: laneTimeouts[lane],
							maxBuffer: 32 * 1024 * 1024,
							env: { ...process.env, VCOLORS: "never" },
						},
						(error, stdout, stderr) => {
							this.busy(-1)
							signal?.removeEventListener("abort", stop)
							const code =
								error === null
									? 0
									: typeof error.code === "number"
										? error.code
										: -1
							if (code === -1 && error && !error.killed) {
								this.log(`V compiler did not run: ${error.message}`)
							} else if (error?.killed && !signal?.aborted) {
								this.log(
									`V compiler gave no answer within ${laneTimeouts[lane] / 1000} s and was stopped: v ${args.join(" ")}`,
								)
							}
							resolve({ stdout: String(stdout), stderr: String(stderr), code })
						},
					)
					const stop = () => child.kill()
					signal?.addEventListener("abort", stop, { once: true })
				}),
		)
		this.lanes[lane] = job.catch(() => undefined)
		return job
	}

	private busy(change: number): void {
		this.running += change
		this.onBusy(this.running)
	}
}
