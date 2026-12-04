import { randomBytes } from "node:crypto"
import * as os from "node:os"
import * as vscode from "vscode"
import type { VProbe } from "./core/toolchain"
import { escapeHtml } from "./panel/panelView"

interface AboutMessage {
	type: "help" | "changelog" | "doctor" | "source" | "license"
}

/** What VDev covers, one line each, for the About page. */
const highlights: [string, string][] = [
	["Language", "Errors, hover, definitions, rename and completion, from the V compiler itself."],
	[
		"Run and test",
		"Run, build, watch and test in tasks, with build profiles and the Testing view.",
	],
	["Debug", "GDB or lldb-dap, with V strings, arrays and maps shown as values."],
	["Doctor", "Checks that V, a C compiler, a debugger and git are ready on this machine."],
	["Modules", "Install, update and remove VPM modules, and see who requires each one."],
	["V Repo", "Rebuild and test the compiler, and bisect a regression, in a vlang/v checkout."],
]

/** The About page: the version of VDev and of the V in use, and the links. */
export function registerAbout(
	context: vscode.ExtensionContext,
	toolchain: () => VProbe | undefined,
): vscode.Disposable {
	let panel: vscode.WebviewPanel | undefined
	return vscode.commands.registerCommand("vdev.about", () => {
		if (panel) {
			panel.webview.html = aboutHtml(context, panel.webview, toolchain())
			panel.reveal()
			return
		}
		const media = vscode.Uri.joinPath(context.extensionUri, "media")
		panel = vscode.window.createWebviewPanel(
			"vdev.about",
			"About VDev",
			vscode.ViewColumn.Active,
			{
				enableScripts: true,
				localResourceRoots: [media],
			},
		)
		panel.iconPath = vscode.Uri.joinPath(media, "icon.png")
		panel.webview.html = aboutHtml(context, panel.webview, toolchain())
		panel.webview.onDidReceiveMessage((message: AboutMessage) => {
			const extension = context.extensionUri
			switch (message.type) {
				case "help":
					return vscode.commands.executeCommand("vdev.help")
				case "changelog":
					return vscode.commands.executeCommand(
						"markdown.showPreview",
						vscode.Uri.joinPath(extension, "CHANGELOG.md"),
					)
				case "doctor":
					return vscode.commands.executeCommand("vdev.doctor")
				case "source":
					return vscode.env.openExternal(vscode.Uri.parse(repositoryUrl(context)))
				case "license":
					return vscode.commands.executeCommand(
						"vscode.open",
						vscode.Uri.joinPath(extension, "LICENSE"),
					)
			}
		})
		panel.onDidDispose(() => {
			panel = undefined
		})
	})
}

/** The version in package.json, as `0.0.9`. */
export function vdevVersion(context: vscode.ExtensionContext): string {
	return String((context.extension.packageJSON as { version?: unknown }).version ?? "")
}

function repositoryUrl(context: vscode.ExtensionContext): string {
	const repository = (context.extension.packageJSON as { repository?: { url?: unknown } })
		.repository?.url
	return typeof repository === "string" ? repository.replace(/\.git$/, "") : "https://vlang.io"
}

function aboutHtml(
	context: vscode.ExtensionContext,
	webview: vscode.Webview,
	probe: VProbe | undefined,
): string {
	const nonce = randomBytes(16).toString("base64")
	const media = vscode.Uri.joinPath(context.extensionUri, "media")
	const css = webview.asWebviewUri(vscode.Uri.joinPath(media, "about.css"))
	const logo = webview.asWebviewUri(vscode.Uri.joinPath(media, "icon.png"))
	const veasel = webview.asWebviewUri(vscode.Uri.joinPath(media, "veasel.svg"))
	const js = webview.asWebviewUri(vscode.Uri.joinPath(media, "about.js"))
	const csp = [
		"default-src 'none'",
		`img-src ${webview.cspSource}`,
		`style-src ${webview.cspSource}`,
		`script-src 'nonce-${nonce}'`,
	].join("; ")
	const v = !probe
		? "looking for it..."
		: probe.found
			? `${probe.version}${probe.commit ? ` (${probe.commit.slice(0, 7)})` : ""}`
			: "not found"
	const facts: [string, string][] = [
		["VDev", vdevVersion(context)],
		["V compiler", v],
		["VS Code", vscode.version],
		["System", `${os.platform()} ${os.arch()}`],
	]
	const cards = highlights
		.map(([title, text]) => `<li><h3>${escapeHtml(title)}</h3><p>${escapeHtml(text)}</p></li>`)
		.join("")
	const rows = facts
		.map(([label, value]) => `<dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd>`)
		.join("")
	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${css.toString()}">
<title>About VDev</title>
</head>
<body>
<main>
<header class="hero">
<img class="logo" src="${logo.toString()}" alt="">
<div>
<h1>VDev <span class="version">v${escapeHtml(vdevVersion(context))}</span></h1>
<p class="tagline">A complete V development environment for VS Code, driven by the V compiler itself. No language server.</p>
<div class="links">
<button data-go="help" class="primary">Help</button>
<button data-go="changelog">What's new</button>
<button data-go="doctor">Doctor</button>
<button data-go="source">Source code</button>
</div>
</div>
</header>
<div class="track" aria-label="Veasel, the V mascot, running around">
<span class="hint">Click Veasel</span>
<div class="runner" role="button" title="Veasel, the V mascot" tabindex="-1"><img src="${veasel.toString()}" alt="Veasel, the V mascot"></div>
</div>
<dl class="facts">${rows}</dl>
<ul class="cards">${cards}</ul>
<footer>
<span>Free software under the <button class="link" data-go="license">GPL-3.0</button>.</span>
<span>Veasel by <a href="https://github.com/vlang/v-mascot">vlang/v-mascot</a> (CC BY-NC 4.0). Made for the <a href="https://vlang.io">V</a> community.</span>
</footer>
</main>
<script nonce="${nonce}" src="${js.toString()}"></script>
</body>
</html>`
}
