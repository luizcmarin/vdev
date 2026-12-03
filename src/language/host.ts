import * as fs from "node:fs"
import * as path from "node:path"
import * as vscode from "vscode"
import { samePath } from "../core/overlay"
import type { CompilerFlags } from "../core/protocol"
import { resolveV } from "../core/toolchain"
import type { Doc, EngineHost, Position, VEngine } from "../core/engine"

/** The engine's view of VS Code: open buffers, settings and the `v` to run. */
export class VSCodeHost implements EngineHost {
	constructor(private readonly output: vscode.LogOutputChannel) {}

	textOf(file: string): string | undefined {
		const open = vscode.workspace.textDocuments.find(
			(document) => document.uri.scheme === "file" && samePath(document.uri.fsPath, file),
		)
		if (open) return open.getText()
		try {
			return fs.readFileSync(file, "utf8")
		} catch {
			return undefined
		}
	}

	buffers(): Map<string, string> {
		const buffers = new Map<string, string>()
		for (const document of vscode.workspace.textDocuments) {
			if (document.uri.scheme === "file" && document.isDirty && document.languageId === "v") {
				buffers.set(path.resolve(document.uri.fsPath), document.getText())
			}
		}
		return buffers
	}

	vExecutable(file: string): string | undefined {
		const uri = vscode.Uri.file(file)
		const folder =
			vscode.workspace.getWorkspaceFolder(uri) ?? vscode.workspace.workspaceFolders?.[0]
		const configured = vscode.workspace
			.getConfiguration("vdev", uri)
			.get<string>("executablePath", "")
		return resolveV(configured, folder?.uri.fsPath)
	}

	flags(file: string): CompilerFlags {
		const config = vscode.workspace.getConfiguration("vdev.compiler", vscode.Uri.file(file))
		return {
			defines: config.get<string[]>("defines", []),
			extraArgs: config.get<string[]>("extraArgs", []),
		}
	}

	log(message: string): void {
		this.output.info(message)
	}
}

/** A document as the engine reads it. A never-saved buffer is written to a
 * scratch file first, so the compiler can read it. */
export function docOf(engine: VEngine, document: vscode.TextDocument): Doc {
	const text = document.getText()
	const file =
		document.uri.scheme === "file"
			? path.resolve(document.uri.fsPath)
			: engine.scratchFile(document.uri.path, text)
	return { file, text, version: document.version }
}

export function toPosition(position: Position): vscode.Position {
	return new vscode.Position(position.line, position.character)
}

export function toRange(range: { start: Position; end: Position }): vscode.Range {
	return new vscode.Range(toPosition(range.start), toPosition(range.end))
}

/** An editor cancellation as an AbortSignal, for the engine. */
export function signalOf(token: vscode.CancellationToken): AbortSignal {
	const controller = new AbortController()
	if (token.isCancellationRequested) controller.abort()
	else token.onCancellationRequested(() => controller.abort())
	return controller.signal
}
