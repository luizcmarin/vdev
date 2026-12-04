import * as vscode from "vscode"

const dark = "VDev Dark"
const light = "VDev Light"

/** A status bar button that switches between VDev Dark and VDev Light. From
 * any other theme it goes to the VDev theme of the same kind. */
export function registerThemeSwitch(): vscode.Disposable[] {
	const item = vscode.window.createStatusBarItem(
		"vdev.theme",
		vscode.StatusBarAlignment.Right,
		100,
	)
	item.name = "VDev Theme"
	item.command = "vdev.toggleTheme"
	const render = () => {
		const current = vscode.workspace.getConfiguration("workbench").get<string>("colorTheme")
		const next = nextTheme(current)
		item.text = next === light ? "$(color-mode) Light" : "$(color-mode) Dark"
		item.tooltip = `Theme: ${current ?? "default"}. Click for ${next}.`
	}
	render()
	item.show()
	return [
		item,
		vscode.workspace.onDidChangeConfiguration((event) => {
			if (event.affectsConfiguration("workbench.colorTheme")) render()
		}),
		vscode.window.onDidChangeActiveColorTheme(render),
		vscode.commands.registerCommand("vdev.toggleTheme", async () => {
			const config = vscode.workspace.getConfiguration("workbench")
			await config.update(
				"colorTheme",
				nextTheme(config.get<string>("colorTheme")),
				vscode.ConfigurationTarget.Global,
			)
		}),
	]
}

function nextTheme(current: string | undefined): string {
	if (current === dark) return light
	if (current === light) return dark
	const kind = vscode.window.activeColorTheme.kind
	const isLight =
		kind === vscode.ColorThemeKind.Light || kind === vscode.ColorThemeKind.HighContrastLight
	return isLight ? light : dark
}
