/** The vectorizer panel, on the webview side.
 *
 * The only place where the image exists as pixels: the editor's canvas
 * decodes PNG, JPEG, WebP and whatever else Chromium opens, and hands back
 * the `ImageData` the tracing reads. The extension never sees a pixel, only
 * file bytes and the finished SVG.
 *
 * Tracing is synchronous and takes seconds on a large image, so each run
 * waits a frame after showing "Tracing...": without that pause the browser
 * would paint the notice only after the work, and the panel would look stuck.
 *
 * Ported from Kobi Dev (same author). */

import type { FromPanel, ToPanel } from "../src/tools/vectorizeProtocol"
import { defaultOptions, vectorize, type VectorizeOptions } from "../src/core/vectorize/vectorize"

interface VsCodeApi {
	postMessage(message: FromPanel): void
}

declare function acquireVsCodeApi(): VsCodeApi

/** Above this the tracing is too slow for an interactive panel. */
const maxPixels = 2_200_000

const vscode = acquireVsCodeApi()

const element = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T

const original = element<HTMLImageElement>("original")
const vectorTarget = element<HTMLDivElement>("vector")
const status = element<HTMLParagraphElement>("status")
const summary = element<HTMLSpanElement>("summary")
const dimensions = element<HTMLSpanElement>("dimensions")
const save = element<HTMLButtonElement>("save")
const copy = element<HTMLButtonElement>("copy")
const colorRow = element<HTMLLabelElement>("colorRow")
const colorInput = element<HTMLInputElement>("color")
const autoColor = element<HTMLButtonElement>("autoColor")

const controls = {
	colors: element<HTMLInputElement>("colors"),
	threshold: element<HTMLInputElement>("threshold"),
	detail: element<HTMLInputElement>("detail"),
	minArea: element<HTMLInputElement>("minArea"),
	dropBorder: element<HTMLInputElement>("dropBorder"),
	noBase: element<HTMLInputElement>("noBase"),
} as const

let pixels: ImageData | undefined
let options: VectorizeOptions = { ...defaultOptions }
let currentSvg = ""
let scheduled: number | undefined

/** Messages come only from the editor that owns this webview. */
function fromEditor(event: MessageEvent): boolean {
	return event.origin === window.origin || event.origin.startsWith("vscode-webview://")
}

/** Shows the SVG as an image: an SVG in an `<img>` runs no script. */
function showSvg(svg: string): void {
	const image = document.createElement("img")
	image.alt = "Vectorized image"
	image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
	vectorTarget.replaceChildren(image)
}

function say(text: string, error = false): void {
	status.textContent = text
	status.classList.toggle("error", error)
}

function bytes(count: number): string {
	if (count < 1024) return `${count} B`
	if (count < 1024 * 1024) return `${(count / 1024).toFixed(1)} KB`
	return `${(count / 1024 / 1024).toFixed(1)} MB`
}

/** Reads the controls back into the options. */
function collect(): VectorizeOptions {
	return {
		...options,
		colors: Number(controls.colors.value),
		threshold: Number(controls.threshold.value),
		detail: Number(controls.detail.value),
		minArea: Number(controls.minArea.value),
		dropBorder: controls.dropBorder.checked,
		noBase: controls.noBase.checked,
	}
}

function showValues(current: VectorizeOptions): void {
	element<HTMLOutputElement>("v-colors").textContent =
		current.colors <= 1 ? "flat silhouette" : String(current.colors)
	element<HTMLOutputElement>("v-threshold").textContent = current.threshold.toFixed(3)
	element<HTMLOutputElement>("v-detail").textContent =
		current.detail === 0 ? "maximum" : current.detail.toFixed(1)
	element<HTMLOutputElement>("v-minArea").textContent = `${current.minArea} px²`
	// The color applies only to a single layer; above that the palette rules.
	colorRow.hidden = current.colors > 1
}

/** Draws the image on a canvas and returns its pixels, scaled down if large. */
function extract(image: HTMLImageElement): ImageData {
	const total = image.naturalWidth * image.naturalHeight
	const scale = total > maxPixels ? Math.sqrt(maxPixels / total) : 1
	const width = Math.max(1, Math.round(image.naturalWidth * scale))
	const height = Math.max(1, Math.round(image.naturalHeight * scale))
	const canvas = document.createElement("canvas")
	canvas.width = width
	canvas.height = height
	const context = canvas.getContext("2d", { willReadFrequently: true })
	if (!context) throw new Error("the editor gave no 2D context to read the image")
	context.drawImage(image, 0, 0, width, height)
	const data = context.getImageData(0, 0, width, height)
	dimensions.textContent =
		scale < 1
			? `${image.naturalWidth}×${image.naturalHeight} → ${width}×${height} (scaled down for tracing)`
			: `${width}×${height}`
	return data
}

function run(): void {
	if (!pixels) return
	options = collect()
	showValues(options)
	say("Tracing...")
	// One frame of slack so the notice shows before the heavy work.
	requestAnimationFrame(() => {
		setTimeout(() => {
			if (!pixels) return
			const start = performance.now()
			try {
				const result = vectorize(
					{ width: pixels.width, height: pixels.height, data: pixels.data },
					options,
				)
				currentSvg = result.svg
				showSvg(result.svg)
				summary.textContent =
					`${result.layers} layer(s) · ${result.shapes} shape(s) · ` +
					bytes(new TextEncoder().encode(result.svg).length)
				save.disabled = false
				copy.disabled = false
				say(`Done in ${Math.round(performance.now() - start)} ms.`)
				vscode.postMessage({
					type: "traced",
					layers: result.layers,
					shapes: result.shapes,
					width: pixels.width,
					height: pixels.height,
				})
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error)
				say(`Failed: ${message}`, true)
				vscode.postMessage({ type: "error", message })
			}
		}, 0)
	})
}

/** Folds the moves of one slider drag into a single run. */
function schedule(): void {
	if (scheduled !== undefined) clearTimeout(scheduled)
	options = collect()
	showValues(options)
	scheduled = window.setTimeout(run, 220)
}

for (const control of Object.values(controls)) control.addEventListener("input", schedule)

colorInput.addEventListener("input", () => {
	options = { ...collect(), color: colorInput.value }
	schedule()
})

autoColor.addEventListener("click", () => {
	options = { ...collect(), color: "" }
	run()
})

save.addEventListener("click", () => {
	if (currentSvg) vscode.postMessage({ type: "save", svg: currentSvg })
})

copy.addEventListener("click", () => {
	if (currentSvg) vscode.postMessage({ type: "copy", svg: currentSvg })
})

window.addEventListener("message", (event: MessageEvent<ToPanel>) => {
	if (!fromEditor(event)) return
	const message = event.data
	if (message.type === "saved") {
		say(`Saved to ${message.path}.`)
		return
	}
	if (message.type === "error") {
		say(message.message, true)
		return
	}
	// The image arrives inline, as the extension read it from disk.
	if (!/^data:image\/[\w.+-]+;base64,[A-Za-z0-9+/=]*$/.test(message.data)) {
		say(`Could not open ${message.name} as an image.`, true)
		return
	}
	options = { ...defaultOptions, ...message.options }
	controls.colors.value = String(options.colors)
	controls.threshold.value = String(options.threshold)
	controls.detail.value = String(options.detail)
	controls.minArea.value = String(options.minArea)
	controls.dropBorder.checked = options.dropBorder
	controls.noBase.checked = options.noBase
	showValues(options)
	original.addEventListener(
		"load",
		() => {
			try {
				pixels = extract(original)
				run()
			} catch (error) {
				const text = error instanceof Error ? error.message : String(error)
				say(`Could not read the pixels: ${text}`, true)
				vscode.postMessage({ type: "error", message: text })
			}
		},
		{ once: true },
	)
	original.addEventListener(
		"error",
		() => say(`Could not open ${message.name} as an image.`, true),
		{
			once: true,
		},
	)
	original.src = message.data
})

say("Loading the image...")
vscode.postMessage({ type: "ready" })
