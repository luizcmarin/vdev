import * as vscode from "vscode"

/** Extensions that register the `v` language too. Both answering for the same
 * file gives doubled completions, hovers and diagnostics. */
export const conflictingExtensions = ["vlanguage.vscode-vlang"]

const silencedKey = "vdev.conflict.silenced"
const warnedKey = "vdev.conflict.warned"

/** Warns once per workspace when another V extension is enabled. */
export async function warnAboutConflicts(context: vscode.ExtensionContext): Promise<void> {
	const active = conflictingExtensions.filter((id) => vscode.extensions.getExtension(id))
	if (active.length === 0) return
	if (context.globalState.get<boolean>(silencedKey)) return
	if (context.workspaceState.get<boolean>(warnedKey)) return
	await context.workspaceState.update(warnedKey, true)
	const show = "Show Extension"
	const silence = "Don't Warn Again"
	const answer = await vscode.window.showWarningMessage(
		`VDev and ${active.join(", ")} both handle V files. Disable ${active.length === 1 ? "it" : "them"} in this workspace (Disable (Workspace)) to use VDev.`,
		show,
		silence,
	)
	if (answer === show) {
		await vscode.commands.executeCommand(
			"workbench.extensions.search",
			active.map((id) => `@id:${id}`).join(" "),
		)
	} else if (answer === silence) {
		await context.globalState.update(silencedKey, true)
	}
}
