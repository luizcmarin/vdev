/** The vectorizer: from an RGBA bitmap to an SVG with a transparent
 * background. No `vscode` here; it runs in the webview.
 *
 * The path is always the same: split the art from the background, pick the
 * colors, trace each layer and stack them. Three things, learned on real art,
 * are built in:
 *
 * 1. The antialiasing fringe around every edge turns into a ghost color layer
 *    if each pixel picks its color alone: hence the neighbourhood vote, in
 *    which the background votes too.
 * 2. Where there is a gradient, neighbouring layers break into interlaced
 *    blobs and the background leaks through the holes: hence the solid
 *    silhouette drawn underneath.
 * 3. The color field must apply only in the band along an edge, not inside a
 *    textured shape, or it reopens the holes the vote just closed.
 *
 * Ported from Kobi Dev (same author). */

import { blur, dilate, dropBlobs, erode, mean } from "./image"
import { area, outlines, simplify, toPath } from "./trace"

export interface Bitmap {
	readonly width: number
	readonly height: number
	/** RGBA, four bytes per pixel: the canvas `ImageData` format. */
	readonly data: Uint8ClampedArray
}

export interface VectorizeOptions {
	/** 1 = one flat silhouette; more = one layer per palette color. */
	colors: number
	/** The silhouette color with one layer. Empty = the art's mean color. */
	color: string
	/** Least distance to the background, 0..1, for a pixel to count as art. */
	threshold: number
	/** Sigma of the blur applied to the field before tracing. */
	smoothing: number
	/** RDP epsilon in pixels: lower = more faithful, larger file. */
	detail: number
	/** Bézier curvature; 0 gives polygons. */
	tension: number
	/** Turn, in degrees, from which a corner is kept. */
	corner: number
	/** Blobs smaller than this (px²) do not become shapes. */
	minArea: number
	/** Window of the neighbourhood vote; 0 or 1 turns it off. */
	fringeCleanup: number
	/** Drops what touches the border: removes the frame of a square icon. */
	dropBorder: boolean
	/** No solid silhouette under the color layers. */
	noBase: boolean
	/** Background color as `#rrggbb`. Empty = sampled from the four corners. */
	background: string
}

export const defaultOptions: VectorizeOptions = {
	colors: 1,
	color: "",
	threshold: 0.28,
	smoothing: 0.5,
	detail: 0.5,
	tension: 0.35,
	corner: 38,
	minArea: 12,
	fringeCleanup: 3,
	dropBorder: false,
	noBase: false,
	background: "",
}

export interface VectorizeResult {
	readonly svg: string
	readonly layers: number
	readonly shapes: number
}

type Color = readonly [number, number, number]

function toHex(color: Color): string {
	return `#${color.map((c) => Math.round(c).toString(16).padStart(2, "0")).join("")}`
}

function fromHex(text: string): Color | undefined {
	const match = /^#?([0-9a-f]{6})$/i.exec(text.trim())
	if (!match?.[1]) return undefined
	const value = Number.parseInt(match[1], 16)
	return [(value >> 16) & 255, (value >> 8) & 255, value & 255]
}

/** The dominant color in the four corners: the default bet for "this is the
 * background". */
export function backgroundColor(bitmap: Bitmap): Color {
	const { width, height, data } = bitmap
	const side = Math.max(2, Math.floor(Math.min(width, height) / 25))
	const channels: number[][] = [[], [], []]
	for (const [x0, y0] of [
		[0, 0],
		[width - side, 0],
		[0, height - side],
		[width - side, height - side],
	] as const) {
		for (let y = y0; y < y0 + side; y++) {
			for (let x = x0; x < x0 + side; x++) {
				const i = (y * width + x) * 4
				for (let c = 0; c < 3; c++) channels[c]?.push(data[i + c] ?? 0)
			}
		}
	}
	return channels.map((list) => {
		list.sort((a, b) => a - b)
		return list[Math.floor(list.length / 2)] ?? 0
	}) as unknown as Color
}

/** How far each pixel is from the background, 0..1, continuous across edges. */
function distanceField(bitmap: Bitmap, background: Color): Float32Array {
	const { width, height, data } = bitmap
	const field = new Float32Array(width * height)
	const scale = 255 * Math.sqrt(3)
	let largest = 1e-6
	for (let i = 0, p = 0; p < field.length; p++, i += 4) {
		const dr = (data[i] ?? 0) - background[0]
		const dg = (data[i + 1] ?? 0) - background[1]
		const db = (data[i + 2] ?? 0) - background[2]
		const alpha = (data[i + 3] ?? 0) / 255
		const value = (Math.sqrt(dr * dr + dg * dg + db * db) / scale) * alpha
		field[p] = value
		if (value > largest) largest = value
	}
	// Normalizing by the image's real contrast lets the same threshold serve
	// black art on white and gold on dark blue.
	for (let p = 0; p < field.length; p++) field[p] = (field[p] ?? 0) / largest
	return field
}

/** Median-cut palette, computed **only over the art's pixels**: including the
 * background would spend half the entries on shades of white. */
function palette(sample: Color[], count: number): Color[] {
	let boxes: Color[][] = [sample]
	while (boxes.length < count) {
		let target = -1
		let widest = -1
		let axis = 0
		boxes.forEach((box, index) => {
			if (box.length < 2) return
			for (let c = 0; c < 3; c++) {
				let min = 255
				let max = 0
				for (const color of box) {
					const v = color[c] ?? 0
					min = Math.min(min, v)
					max = Math.max(max, v)
				}
				if (max - min > widest) {
					widest = max - min
					target = index
					axis = c
				}
			}
		})
		if (target < 0 || widest <= 0) break
		const box = boxes[target] ?? []
		box.sort((a, b) => (a[axis] ?? 0) - (b[axis] ?? 0))
		const half = Math.floor(box.length / 2)
		boxes = [
			...boxes.slice(0, target),
			box.slice(0, half),
			box.slice(half),
			...boxes.slice(target + 1),
		]
	}
	return boxes
		.filter((box) => box.length > 0)
		.map((box) => {
			const sum = [0, 0, 0]
			for (const color of box) {
				for (let c = 0; c < 3; c++) sum[c] = (sum[c] ?? 0) + (color[c] ?? 0)
			}
			return sum.map((s) => s / box.length) as unknown as Color
		})
}

/** Traces a continuous field and returns the joined `d` of its shapes.
 *
 * The field gets a one-pixel frame below the level before tracing: only
 * closed chains become shapes, and art that bleeds to the image border would
 * have an open outline and vanish from the SVG. */
function trace(
	field: Float32Array,
	width: number,
	height: number,
	level: number,
	options: VectorizeOptions,
): { d: string; shapes: number } {
	const smooth = blur(field, width, height, options.smoothing)
	const framedWidth = width + 2
	const framedHeight = height + 2
	const framed = new Float32Array(framedWidth * framedHeight).fill(level - 1)
	for (let y = 0; y < height; y++) {
		framed.set(smooth.subarray(y * width, (y + 1) * width), (y + 1) * framedWidth + 1)
	}
	const parts: string[] = []
	for (const curve of outlines(framed, framedWidth, framedHeight, level)) {
		for (let i = 0; i < curve.length; i++) curve[i] = (curve[i] ?? 0) - 1
		if (area(curve) < options.minArea) continue
		const simple = simplify(curve, options.detail)
		if (simple.length >= 6) parts.push(toPath(simple, options.tension, options.corner))
	}
	return { d: parts.join(""), shapes: parts.length }
}

export function vectorize(
	bitmap: Bitmap,
	partial: Partial<VectorizeOptions> = {},
): VectorizeResult {
	const options = { ...defaultOptions, ...partial }
	const { width, height, data } = bitmap
	const background = fromHex(options.background) ?? backgroundColor(bitmap)
	const dist = distanceField(bitmap, background)
	const raw = new Uint8Array(dist.length)
	for (let p = 0; p < dist.length; p++) raw[p] = (dist[p] ?? 0) > options.threshold ? 1 : 0
	const ink = dropBlobs(raw, width, height, options.minArea, options.dropBorder)
	const bodies: { color: string; d: string; shapes: number }[] = []

	/** The field of the whole silhouette, zero where the cleanup dropped it. */
	const silhouetteField = (): Float32Array => {
		const useful = dilate(ink, width, height, 2)
		const field = new Float32Array(dist.length)
		for (let p = 0; p < field.length; p++) field[p] = useful[p] === 1 ? (dist[p] ?? 0) : 0
		return field
	}

	if (options.colors <= 1) {
		let sumR = 0
		let sumG = 0
		let sumB = 0
		let total = 0
		for (let p = 0, i = 0; p < ink.length; p++, i += 4) {
			if (ink[p] === 1) {
				sumR += data[i] ?? 0
				sumG += data[i + 1] ?? 0
				sumB += data[i + 2] ?? 0
				total++
			}
		}
		const color =
			options.color ||
			(total > 0 ? toHex([sumR / total, sumG / total, sumB / total]) : "#000000")
		bodies.push({
			color,
			...trace(silhouetteField(), width, height, options.threshold, options),
		})
		return assemble(bodies, width, height)
	}

	// --- several colors ---------------------------------------------------

	const sample: Color[] = []
	const step = Math.max(1, Math.floor(ink.length / 200_000))
	for (let p = 0, i = 0; p < ink.length; p++, i += 4) {
		if (ink[p] === 1 && p % step === 0)
			sample.push([data[i] ?? 0, data[i + 1] ?? 0, data[i + 2] ?? 0])
	}
	if (sample.length === 0) return assemble(bodies, width, height)
	const colors = palette(sample, options.colors)
	const contenders: Color[] = [background, ...colors]

	// Smallest and second smallest color distance per pixel: with them, the
	// outline of each layer is where the distance to its color ties with the
	// best rival's, and two neighbouring layers meet at exactly the same zero,
	// with no gap. Only the two smallest distances and the winner are kept: the
	// whole matrix (pixels × colors) would pass a hundred megabytes on a large
	// image, and recomputing one color's distance when a layer needs it is cheap.
	const best = new Float32Array(dist.length)
	const second = new Float32Array(dist.length)
	const winner = new Int16Array(dist.length)
	const label = new Int16Array(dist.length).fill(-1)
	for (let p = 0, i = 0; p < dist.length; p++, i += 4) {
		let m1 = Number.POSITIVE_INFINITY
		let m2 = Number.POSITIVE_INFINITY
		let who = 0
		let bestPalette = -1
		let paletteDistance = Number.POSITIVE_INFINITY
		for (let c = 0; c < contenders.length; c++) {
			const target = contenders[c] ?? [0, 0, 0]
			const dr = (data[i] ?? 0) - target[0]
			const dg = (data[i + 1] ?? 0) - target[1]
			const db = (data[i + 2] ?? 0) - target[2]
			const d = Math.sqrt(dr * dr + dg * dg + db * db)
			if (d < m1) {
				m2 = m1
				m1 = d
				who = c
			} else if (d < m2) {
				m2 = d
			}
			// The background (index 0) competes for the outline but never gets a
			// label: it is not a layer.
			if (c > 0 && d < paletteDistance) {
				paletteDistance = d
				bestPalette = c - 1
			}
		}
		best[p] = m1
		second[p] = m2
		winner[p] = who
		label[p] = ink[p] === 1 ? bestPalette : -1
	}

	if (options.fringeCleanup > 1) {
		const outsideArt = new Float32Array(dist.length)
		for (let p = 0; p < dist.length; p++) outsideArt[p] = ink[p] === 1 ? 0 : 1
		// The background votes too: an antialiasing fringe surrounded by
		// background goes back to being background instead of a ghost layer.
		const bestVote = mean(outsideArt, width, height, options.fringeCleanup)
		const choice = new Int16Array(dist.length).fill(-1)
		for (let c = 0; c < colors.length; c++) {
			const ofColor = new Float32Array(dist.length)
			for (let p = 0; p < dist.length; p++) ofColor[p] = label[p] === c ? 1 : 0
			const vote = mean(ofColor, width, height, options.fringeCleanup)
			for (let p = 0; p < dist.length; p++) {
				if ((vote[p] ?? 0) > (bestVote[p] ?? 0)) {
					bestVote[p] = vote[p] ?? 0
					choice[p] = c
				}
			}
		}
		label.set(choice)
	}

	const layers = colors
		.map((color, index) => {
			const mask = new Uint8Array(dist.length)
			let total = 0
			for (let p = 0; p < dist.length; p++) {
				if (label[p] === index) {
					mask[p] = 1
					total++
				}
			}
			return { index, color, mask, total }
		})
		.filter((layer) => layer.total >= options.minArea)
		.sort((a, b) => b.total - a.total)

	// The base is the whole silhouette in the most present color: where there
	// is a gradient the layers break apart, and without it the background
	// would show between the blobs.
	if (layers.length > 0 && !options.noBase) {
		const traced = trace(silhouetteField(), width, height, options.threshold, options)
		bodies.push({ color: toHex(layers[0]?.color ?? [0, 0, 0]), ...traced })
	}

	for (const { index, color, mask } of layers) {
		const core = erode(mask, width, height, 1)
		const band = dilate(mask, width, height, 1)
		const field = new Float32Array(dist.length)
		for (let p = 0, i = 0; p < field.length; p++, i += 4) {
			if (core[p] === 1) {
				field[p] = 1
			} else if (band[p] === 1) {
				const dr = (data[i] ?? 0) - color[0]
				const dg = (data[i + 1] ?? 0) - color[1]
				const db = (data[i + 2] ?? 0) - color[2]
				const fromLayer = Math.sqrt(dr * dr + dg * dg + db * db)
				const rival = winner[p] === index + 1 ? (second[p] ?? 0) : (best[p] ?? 0)
				field[p] = Math.min(0.95, Math.max(-0.95, ((rival - fromLayer) * 6) / 255))
			} else {
				field[p] = -1
			}
		}
		const traced = trace(field, width, height, 0, options)
		if (traced.d) bodies.push({ color: toHex(color), ...traced })
	}

	return assemble(bodies, width, height)
}

function assemble(
	bodies: { color: string; d: string; shapes: number }[],
	width: number,
	height: number,
): VectorizeResult {
	const used = bodies.filter((body) => body.d.length > 0)
	const paths = used
		.map((body) => `  <path fill="${body.color}" fill-rule="evenodd" d="${body.d}"/>`)
		.join("\n")
	return {
		svg:
			`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" ` +
			`width="${width}" height="${height}">\n${paths}\n</svg>\n`,
		layers: used.length,
		shapes: used.reduce((total, body) => total + body.shapes, 0),
	}
}
