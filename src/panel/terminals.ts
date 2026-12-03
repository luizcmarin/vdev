import * as vscode from "vscode"

/** How long a new terminal's shell integration is waited for before the
 * command is typed blind. */
const shellIntegrationWaitMs = 3000

/** One terminal per button, for your own buttons (`vdev.actions` with `run`).
 *
 * The terminal carries the button's name and is reused the next time the
 * same button is pressed, if its command has finished; while it runs, a new
 * one opens beside it, so two buttons (or the same one twice) run side by
 * side. VS Code's shell integration says when a command ends. Without it the
 * end never arrives and the terminal stays busy: better one terminal too many
 * than typing into a running command. (The built-in buttons are tasks, and
 * VS Code reuses their terminals the same way.)
 */
export class ActionTerminals implements vscode.Disposable {
	private readonly terminals = new Map<string, vscode.Terminal[]>()
	private readonly busy = new Set<vscode.Terminal>()
	private readonly subscriptions: vscode.Disposable[] = [
		vscode.window.onDidEndTerminalShellExecution((event) => {
			this.busy.delete(event.terminal)
		}),
		vscode.window.onDidCloseTerminal((terminal) => {
			this.busy.delete(terminal)
			for (const [name, list] of this.terminals) {
				const rest = list.filter((open) => open !== terminal)
				if (rest.length > 0) this.terminals.set(name, rest)
				else this.terminals.delete(name)
			}
		}),
	]

	/** Runs `command` where the user can see it: a real terminal, prompts and all. */
	async run(command: string, name: string, cwd: string | undefined): Promise<vscode.Terminal> {
		const terminal = this.idleTerminal(`VDev: ${name}`, cwd)
		this.busy.add(terminal)
		terminal.show(true)
		const integration = await shellIntegration(terminal)
		if (integration) integration.executeCommand(command)
		else terminal.sendText(command, true)
		return terminal
	}

	/** This button's terminal that is idle, or a new one, numbered if another exists. */
	private idleTerminal(name: string, cwd: string | undefined): vscode.Terminal {
		const list = (this.terminals.get(name) ?? []).filter((terminal) => !terminal.exitStatus)
		const idle = list.find((terminal) => !this.busy.has(terminal))
		if (idle) return idle
		const label = list.length === 0 ? name : `${name} (${list.length + 1})`
		const created = vscode.window.createTerminal(cwd ? { name: label, cwd } : { name: label })
		this.terminals.set(name, [...list, created])
		return created
	}

	dispose(): void {
		for (const subscription of this.subscriptions) subscription.dispose()
	}
}

/** The terminal's shell integration, waiting for it in a new terminal (the
 * shell is still starting); undefined when it does not come. */
function shellIntegration(
	terminal: vscode.Terminal,
): Promise<vscode.TerminalShellIntegration | undefined> {
	if (terminal.shellIntegration) return Promise.resolve(terminal.shellIntegration)
	return new Promise((resolve) => {
		const giveUp = setTimeout(() => {
			subscription.dispose()
			resolve(undefined)
		}, shellIntegrationWaitMs)
		const subscription = vscode.window.onDidChangeTerminalShellIntegration((event) => {
			if (event.terminal !== terminal) return
			clearTimeout(giveUp)
			subscription.dispose()
			resolve(event.shellIntegration)
		})
	})
}
