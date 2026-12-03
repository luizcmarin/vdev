import * as vscode from "vscode"
import { type DoctorReport, runDoctor } from "../core/doctor"
import { resolveV } from "../core/toolchain"

/** Runs the Doctor's probes and keeps the last report for the panel and the
 * status bar. */
export class Doctor implements vscode.Disposable {
	private readonly changed = new vscode.EventEmitter<void>()
	readonly onDidChange = this.changed.event
	private last: DoctorReport | undefined
	private pending: Promise<DoctorReport> | undefined

	/** The last report; undefined before the first run ends. */
	get report(): DoctorReport | undefined {
		return this.last
	}

	get running(): boolean {
		return this.pending !== undefined
	}

	/** The last report, or a run if there is none yet. */
	ensure(): Promise<DoctorReport> {
		if (this.last) return Promise.resolve(this.last)
		return this.refresh()
	}

	/** Probes again. Calls made while a run is going share it. */
	refresh(): Promise<DoctorReport> {
		if (this.pending) return this.pending
		const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath
		const config = vscode.workspace.getConfiguration("vdev")
		this.pending = runDoctor({
			v: resolveV(config.get<string>("executablePath", ""), folder),
			gdbPath: config.get<string>("debug.gdbPath", "") || undefined,
			lldbDapPath: config.get<string>("debug.lldbDapPath", "") || undefined,
		})
			.then((report) => {
				report.facts.push({ label: "VS Code", value: vscode.version })
				this.last = report
				return report
			})
			.finally(() => {
				this.pending = undefined
				this.changed.fire()
			})
		this.changed.fire()
		return this.pending
	}

	dispose(): void {
		this.changed.dispose()
	}
}
