import * as vscode from "vscode"
import type { DoctorReport } from "./core/doctor"
import { probeV, resolveV, type VProbe } from "./core/toolchain"

/** The one VDev item in the status bar: which V is in use, whether the
 * language features are running it right now, and whether the Doctor found a
 * problem. A click opens the Doctor. */
export class ToolchainStatus implements vscode.Disposable {
	private readonly item = vscode.window.createStatusBarItem(
		"vdev.toolchain",
		vscode.StatusBarAlignment.Left,
		10,
	)
	private probe: VProbe | undefined
	private generation = 0
	private busy = 0
	private doctor: DoctorReport | undefined

	constructor() {
		this.item.name = "VDev Toolchain"
		this.item.command = "vdev.doctor"
		this.item.show()
	}

	/** The last probe, once it has finished. */
	get current(): VProbe | undefined {
		return this.probe
	}

	async refresh(): Promise<VProbe> {
		const generation = ++this.generation
		this.item.text = "$(loading~spin) V"
		this.item.tooltip = "Looking for the V compiler..."
		const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath
		const configured = vscode.workspace
			.getConfiguration("vdev")
			.get<string>("executablePath", "")
		const probe = await probeV(resolveV(configured, folder))
		// A later refresh (the setting changed again) wins.
		if (generation !== this.generation) return probe
		this.probe = probe
		this.render()
		return probe
	}

	/** How many V compilers the language features run now. */
	setBusy(running: number): void {
		this.busy = running
		this.render()
	}

	/** The Doctor's last report, for the warning mark and the tooltip. */
	setDoctor(report: DoctorReport | undefined): void {
		this.doctor = report
		this.render()
	}

	private render(): void {
		const probe = this.probe
		if (!probe) return
		if (probe.found) {
			const spin = this.busy > 0 ? "$(sync~spin) " : ""
			const problem = this.doctor && this.doctor.status !== "ok" ? " $(warning)" : ""
			this.item.text = `${spin}V ${probe.version}${problem}`
			this.item.tooltip =
				`${probe.executable}${probe.commit ? ` (${probe.commit})` : ""}` +
				(this.busy > 0 ? "\nChecking..." : "") +
				(this.doctor ? `\nDoctor: ${this.doctor.verdict}` : "") +
				"\nClick to open the Doctor."
			this.item.backgroundColor = undefined
		} else {
			this.item.text = "$(warning) V not found"
			this.item.tooltip = `${probe.problem}\n${probe.advice}`
			this.item.backgroundColor = new vscode.ThemeColor("statusBarItem.warningBackground")
		}
	}

	dispose(): void {
		this.item.dispose()
	}
}
