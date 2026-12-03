import * as fs from "node:fs"
import * as path from "node:path"
import * as vscode from "vscode"
import type { DiagnosticAnswer, VEngine } from "../core/engine"

const severities: Record<DiagnosticAnswer["severity"], vscode.DiagnosticSeverity> = {
	error: vscode.DiagnosticSeverity.Error,
	warning: vscode.DiagnosticSeverity.Warning,
	notice: vscode.DiagnosticSeverity.Information,
}

/** Compiler diagnostics in the Problems view: when a V file opens, when it is
 * saved and, after a pause, while it is typed in (the unsaved text is checked
 * through the engine's mirror). */
export class Diagnostics implements vscode.Disposable {
	private readonly collection = vscode.languages.createDiagnosticCollection("v")
	private readonly subscriptions: vscode.Disposable[] = []
	private readonly timers = new Map<string, ReturnType<typeof setTimeout>>()
	private readonly running = new Map<string, AbortController>()
	private readonly generation = new Map<string, number>()
	/** The files each check last reported on. */
	private readonly published = new Map<string, Set<string>>()

	constructor(private readonly engine: VEngine) {}

	start(): void {
		this.subscriptions.push(
			vscode.workspace.onDidOpenTextDocument((document) => this.schedule(document, 0)),
			vscode.workspace.onDidSaveTextDocument((document) => this.schedule(document, 0)),
			vscode.workspace.onDidChangeTextDocument((event) => {
				if (event.contentChanges.length === 0) return
				if (this.setting("onType", true, event.document.uri)) {
					this.schedule(event.document, this.setting("delay", 800, event.document.uri))
				}
			}),
			vscode.workspace.onDidCloseTextDocument((document) => {
				// An unsaved buffer that is closed returns to its file on disk.
				if (document.isDirty) this.schedule(document, 0)
			}),
			vscode.workspace.onDidChangeConfiguration((event) => {
				if (!event.affectsConfiguration("vdev")) return
				if (!this.setting("enabled", true)) {
					this.collection.clear()
					this.published.clear()
				}
				for (const document of vscode.workspace.textDocuments) this.schedule(document, 0)
			}),
		)
		for (const document of vscode.workspace.textDocuments) this.schedule(document, 0)
	}

	private setting<T>(key: string, fallback: T, uri?: vscode.Uri): T {
		return vscode.workspace.getConfiguration("vdev.diagnostics", uri).get<T>(key, fallback)
	}

	/** Check the program a document belongs to, after `delay` ms of quiet. */
	schedule(document: vscode.TextDocument, delay: number): void {
		if (document.languageId !== "v" || document.uri.scheme !== "file") return
		if (!this.setting("enabled", true, document.uri)) return
		const file = path.resolve(document.uri.fsPath)
		const key = this.engine.checkKey(file)
		const previous = this.timers.get(key)
		if (previous) clearTimeout(previous)
		this.timers.set(
			key,
			setTimeout(() => {
				this.timers.delete(key)
				void this.check(document, file, key)
			}, delay),
		)
	}

	private async check(document: vscode.TextDocument, file: string, key: string): Promise<void> {
		const generation = (this.generation.get(key) ?? 0) + 1
		this.generation.set(key, generation)
		// A check of an older text is worth nothing once a newer one is asked for.
		this.running.get(key)?.abort()
		const controller = new AbortController()
		this.running.set(key, controller)
		let answer
		try {
			const text = document.isClosed ? undefined : document.getText()
			answer = await this.engine.check(file, text ?? readOrEmpty(file), controller.signal)
		} catch (error) {
			console.error(`VDev check of ${file} failed:`, error)
			return
		} finally {
			if (this.running.get(key) === controller) this.running.delete(key)
		}
		// A newer check of the same program has started: its answer wins.
		if (this.generation.get(key) !== generation || !answer) return
		const now = new Set<string>()
		for (const [real, list] of answer.byFile) {
			const uri = vscode.Uri.file(real)
			now.add(uri.toString())
			this.collection.set(
				uri,
				list.map((entry) => {
					const diagnostic = new vscode.Diagnostic(
						new vscode.Range(
							entry.start.line,
							entry.start.character,
							entry.end.line,
							entry.end.character,
						),
						entry.message,
						entry.unused && entry.severity === "notice"
							? vscode.DiagnosticSeverity.Hint
							: severities[entry.severity],
					)
					diagnostic.source = "v"
					const tags: vscode.DiagnosticTag[] = []
					if (entry.unused) tags.push(vscode.DiagnosticTag.Unnecessary)
					if (entry.deprecated) tags.push(vscode.DiagnosticTag.Deprecated)
					if (tags.length) diagnostic.tags = tags
					return diagnostic
				}),
			)
		}
		// The document checked, and every file the last check of this program
		// reported on, are clean unless this check said otherwise.
		const before = this.published.get(key) ?? new Set<string>()
		before.add(vscode.Uri.file(file).toString())
		for (const uri of before) {
			if (!now.has(uri)) this.collection.delete(vscode.Uri.parse(uri))
		}
		this.published.set(key, now)
	}

	dispose(): void {
		for (const timer of this.timers.values()) clearTimeout(timer)
		for (const controller of this.running.values()) controller.abort()
		for (const subscription of this.subscriptions) subscription.dispose()
		this.collection.dispose()
	}
}

function readOrEmpty(file: string): string {
	try {
		return fs.readFileSync(file, "utf8")
	} catch {
		return ""
	}
}
