/** Image to SVG: the command, finding the file and the panel.
 *
 * You can type the image's **name** rather than its path: an absolute or
 * relative path still works, and a bare name is searched in the workspace,
 * asking only when more than one file matches.
 *
 * Decoding happens in the webview, because the editor's own Chromium opens
 * PNG, JPEG, WebP and GIF with no dependency. The extension only reads bytes;
 * the tracing runs on the `ImageData` the canvas returns.
 *
 * Off by default (`vdev.vectorize.enabled`). Ported from Kobi Dev (same
 * author). */

import { randomBytes } from "node:crypto"
import * as vscode from "vscode"
import { defaultOptions, type VectorizeOptions } from "../core/vectorize/vectorize"
import { escapeHtml } from "../panel/panelView"
import type { FromPanel, ToPanel } from "./vectorizeProtocol"

const mimeTypes: Record<string, string> = {
	png: "image/png",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	webp: "image/webp",
	gif: "image/gif",
	bmp: "image/bmp",
	avif: "image/avif",
}
const extensions = Object.keys(mimeTypes)

/** What is never source art, so a search by name brings no noise. */
const excluded = "**/{node_modules,.git,.vdev,thirdparty}/**"

function extensionOf(file: string): string {
	return file.split(".").pop()?.toLowerCase() ?? ""
}

async function isFile(uri: vscode.Uri): Promise<boolean> {
	try {
		return (await vscode.workspace.fs.stat(uri)).type === vscode.FileType.File
	} catch {
		return false
	}
}

/** Resolves what was typed into a real file, or `undefined` when nothing
 * matches or the choice is cancelled. */
export async function resolveImage(input: string): Promise<vscode.Uri | undefined> {
	const text = input.trim().replace(/^["']|["']$/g, "")
	if (!text) return undefined
	const root = vscode.workspace.workspaceFolders?.[0]?.uri
	const candidates = [
		text.startsWith("/") || /^[a-z]:[\\/]/i.test(text) ? vscode.Uri.file(text) : undefined,
		root ? vscode.Uri.joinPath(root, text) : undefined,
	].filter((uri): uri is vscode.Uri => uri !== undefined)
	for (const uri of candidates) if (await isFile(uri)) return uri
	// A bare name: search the whole workspace; with no extension, all of them.
	const withExtension = extensions.includes(extensionOf(text))
	const target = /[\\/]/.test(text) ? text.replaceAll("\\", "/") : `**/${text}`
	const glob = withExtension ? target : `${target}.{${extensions.join(",")}}`
	const found = await vscode.workspace.findFiles(glob, excluded, 50)
	if (found.length <= 1) return found[0]
	const choice = await vscode.window.showQuickPick(
		found.map((uri) => ({
			label: uri.path.split("/").pop() ?? uri.fsPath,
			description: vscode.workspace.asRelativePath(uri),
			uri,
		})),
		{ title: "More than one image with that name", placeHolder: "Pick the one to trace" },
	)
	return choice?.uri
}

/** The panel's starting options, from the settings. */
function configuredOptions(): VectorizeOptions {
	const config = vscode.workspace.getConfiguration("vdev.vectorize")
	return {
		...defaultOptions,
		colors: config.get("colors", defaultOptions.colors),
		threshold: config.get("threshold", defaultOptions.threshold),
		detail: config.get("detail", defaultOptions.detail),
		minArea: config.get("minArea", defaultOptions.minArea),
	}
}

function html(webview: vscode.Webview, extensionUri: vscode.Uri, name: string): string {
	const script = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, "dist", "vectorizer.js"))
	const style = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, "media", "vectorize.css"))
	const nonce = randomBytes(16).toString("base64")
	// `img-src` needs `data:` (the image arrives inline).
	const csp = [
		"default-src 'none'",
		`style-src ${webview.cspSource}`,
		`script-src 'nonce-${nonce}'`,
		`img-src ${webview.cspSource} data:`,
	].join("; ")
	const title = escapeHtml(name)
	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link href="${style.toString()}" rel="stylesheet">
<title>Image to SVG: ${title}</title>
</head>
<body>
<header class="top">
	<div class="title">
		<strong>${title}</strong>
		<span id="dimensions" class="meta"></span>
	</div>
	<div class="actions">
		<button id="save" type="button" disabled>Save SVG...</button>
		<button id="copy" type="button" disabled>Copy</button>
	</div>
</header>
<section class="stage">
	<figure>
		<figcaption>Original</figcaption>
		<div class="frame"><img id="original" alt="Source image"></div>
	</figure>
	<figure>
		<figcaption>Vector <span id="summary" class="meta"></span></figcaption>
		<div class="frame checkered"><div id="vector"></div></div>
	</figure>
</section>
<form id="controls">
	<label>
		<span>Colors <output id="v-colors"></output></span>
		<input id="colors" type="range" min="1" max="32" step="1">
	</label>
	<label>
		<span>Background threshold <output id="v-threshold"></output></span>
		<input id="threshold" type="range" min="0.01" max="0.6" step="0.005">
	</label>
	<label>
		<span>Detail <output id="v-detail"></output></span>
		<input id="detail" type="range" min="0" max="3" step="0.1">
	</label>
	<label>
		<span>Minimum area <output id="v-minArea"></output></span>
		<input id="minArea" type="range" min="0" max="400" step="4">
	</label>
	<label class="check">
		<input id="dropBorder" type="checkbox">
		<span>Drop what touches the border</span>
	</label>
	<label class="check">
		<input id="noBase" type="checkbox">
		<span>No base silhouette</span>
	</label>
	<label class="check" id="colorRow">
		<span>Silhouette color</span>
		<input id="color" type="color" value="#000000">
		<button id="autoColor" type="button" class="secondary">automatic</button>
	</label>
</form>
<p id="status" class="status" role="status"></p>
<script nonce="${nonce}" src="${script.toString()}"></script>
</body>
</html>`
}

export interface TraceSummary {
	file: string
	layers: number
	shapes: number
	width: number
	height: number
}

export class Vectorizer implements vscode.Disposable {
	/** The last tracing the panel reported; the integration tests read it. */
	lastResult: TraceSummary | undefined
	private readonly subscriptions: vscode.Disposable[]

	constructor(
		private readonly context: vscode.ExtensionContext,
		private readonly output: vscode.LogOutputChannel,
	) {
		this.subscriptions = [
			vscode.commands.registerCommand("vdev.vectorize", (target?: vscode.Uri | string) =>
				this.command(target),
			),
		]
	}

	private async command(target?: vscode.Uri | string): Promise<vscode.WebviewPanel | undefined> {
		// From the explorer the file comes chosen; from the palette it does not.
		if (target instanceof vscode.Uri) return this.open(target)
		const input =
			typeof target === "string"
				? target
				: await vscode.window.showInputBox({
						title: "Image to SVG",
						prompt: "Name or path of the image (e.g. icon.png)",
						placeHolder: "icon.png",
						ignoreFocusOut: true,
					})
		if (input === undefined) return undefined
		const image = await resolveImage(input)
		if (!image) {
			void vscode.window.showErrorMessage(
				`VDev: no image called "${input.trim()}" in the workspace.`,
			)
			return undefined
		}
		return this.open(image)
	}

	/** Opens the panel for an image already found. */
	async open(image: vscode.Uri): Promise<vscode.WebviewPanel | undefined> {
		const name = image.path.split("/").pop() ?? image.fsPath
		const mime = mimeTypes[extensionOf(name)]
		if (!mime) {
			void vscode.window.showErrorMessage(
				`VDev: ${name} is not an image the vectorizer opens (${extensions.join(", ")}).`,
			)
			return undefined
		}
		const extensionUri = this.context.extensionUri
		const panel = vscode.window.createWebviewPanel(
			"vdev.vectorize",
			`Image to SVG: ${name}`,
			vscode.ViewColumn.Active,
			{
				enableScripts: true,
				retainContextWhenHidden: true,
				localResourceRoots: [
					vscode.Uri.joinPath(extensionUri, "media"),
					vscode.Uri.joinPath(extensionUri, "dist"),
				],
			},
		)
		panel.webview.html = html(panel.webview, extensionUri, name)
		const send = (message: ToPanel) => void panel.webview.postMessage(message)
		panel.webview.onDidReceiveMessage(async (message: FromPanel) => {
			switch (message.type) {
				case "ready": {
					const bytes = await vscode.workspace.fs.readFile(image)
					send({
						type: "image",
						name,
						data: `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`,
						options: configuredOptions(),
					})
					return
				}
				case "traced":
					this.lastResult = { file: image.fsPath, ...message }
					return
				case "save": {
					const suggested = image.with({ path: image.path.replace(/\.[^./]+$/, ".svg") })
					const destination = await vscode.window.showSaveDialog({
						defaultUri: suggested,
						filters: { "SVG image": ["svg"] },
						title: "Save the SVG",
					})
					if (!destination) return
					await vscode.workspace.fs.writeFile(
						destination,
						new TextEncoder().encode(message.svg),
					)
					const relative = vscode.workspace.asRelativePath(destination)
					this.output.info(`Image to SVG: ${relative} saved.`)
					send({ type: "saved", path: relative })
					const answer = await vscode.window.showInformationMessage(
						`VDev: ${relative} saved.`,
						"Open",
					)
					if (answer === "Open") {
						await vscode.window.showTextDocument(destination)
					}
					return
				}
				case "copy":
					await vscode.env.clipboard.writeText(message.svg)
					void vscode.window.showInformationMessage("VDev: SVG copied.")
					return
				case "error":
					this.output.error(`Image to SVG: ${message.message}`)
					void vscode.window.showErrorMessage(`VDev: ${message.message}`)
					return
			}
		})
		return panel
	}

	dispose(): void {
		for (const subscription of this.subscriptions) subscription.dispose()
	}
}
