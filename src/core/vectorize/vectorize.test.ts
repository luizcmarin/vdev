// The vectorizer on synthetic bitmaps. The checks are geometric (how many
// shapes, where they fall): what breaks in practice is not a malformed SVG but
// an outline born in the wrong place, a hole that vanishes, or the edge fringe
// becoming a color layer that is not in the drawing.

import * as assert from "node:assert/strict"
import { describe, it } from "node:test"
import { type Bitmap, backgroundColor, vectorize } from "./vectorize"

type RGB = readonly [number, number, number]

/** An opaque RGBA bitmap, painted by a function of (x, y). */
function paint(
	width: number,
	height: number,
	ink: (x: number, y: number) => RGB | undefined,
	background: RGB = [255, 255, 255],
): Bitmap {
	const data = new Uint8ClampedArray(width * height * 4)
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const i = (y * width + x) * 4
			const color = ink(x, y) ?? background
			data[i] = color[0]
			data[i + 1] = color[1]
			data[i + 2] = color[2]
			data[i + 3] = 255
		}
	}
	return { width, height, data }
}

/** The extremes of the coordinates in a `d`: the box the shape covers. */
function box(d: string): { x0: number; y0: number; x1: number; y1: number } {
	const pairs = [...d.matchAll(/(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g)]
	const xs = pairs.map((pair) => Number(pair[1]))
	const ys = pairs.map((pair) => Number(pair[2]))
	return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) }
}

function paths(svg: string): string[] {
	return [...svg.matchAll(/ d="([^"]+)"/g)].map((match) => match[1] ?? "")
}

const close = (actual: number, expected: number) =>
	assert.ok(Math.abs(actual - expected) < 0.05, `${actual} is not close to ${expected}`)

const black: RGB = [0, 0, 0]
const red: RGB = [220, 40, 40]

describe("vectorize", () => {
	it("finds the background in the corners, not in what fills the image", () => {
		const bitmap = paint(40, 40, (x, y) =>
			x > 3 && x < 36 && y > 3 && y < 36 ? black : undefined,
		)
		assert.deepEqual([...backgroundColor(bitmap)], [255, 255, 255])
	})

	it("turns a square into one shape in the right place", () => {
		const bitmap = paint(60, 60, (x, y) =>
			x >= 20 && x < 40 && y >= 15 && y < 45 ? black : undefined,
		)
		// A threshold of 0.5 puts the outline halfway between the last
		// background pixel and the first art pixel: the geometric edge, at 19.5.
		// `detail: 0` turns RDP off, so this checks the tracing alone.
		const { svg, layers } = vectorize(bitmap, {
			colors: 1,
			smoothing: 0,
			tension: 0,
			threshold: 0.5,
			detail: 0,
		})
		const shapes = paths(svg)
		assert.equal(layers, 1)
		assert.equal(shapes.length, 1)
		assert.ok(svg.includes('viewBox="0 0 60 60"'))
		assert.ok(!svg.includes("<rect"))
		const limits = box(shapes[0] ?? "")
		close(limits.x0, 19.5)
		close(limits.x1, 39.5)
		close(limits.y0, 14.5)
		close(limits.y1, 44.5)
	})

	it("keeps the hole of a ring as its own outline", () => {
		const ring = (x: number, y: number) => {
			const outer = x >= 10 && x < 50 && y >= 10 && y < 50
			const hole = x >= 22 && x < 38 && y >= 22 && y < 38
			return outer && !hole ? black : undefined
		}
		const { svg } = vectorize(paint(60, 60, ring), { colors: 1, smoothing: 0, tension: 0 })
		assert.equal((paths(svg)[0] ?? "").match(/Z/g)?.length, 2)
		assert.ok(svg.includes('fill-rule="evenodd"'))
	})

	it("drops blobs smaller than the minimum area", () => {
		const dirty = (x: number, y: number) => {
			const block = x >= 20 && x < 40 && y >= 20 && y < 40
			const speck = x === 5 && y === 5
			return block || speck ? black : undefined
		}
		const { svg } = vectorize(paint(60, 60, dirty), {
			colors: 1,
			smoothing: 0,
			tension: 0,
			minArea: 12,
		})
		assert.equal(paths(svg).length, 1)
		assert.ok(box(paths(svg)[0] ?? "").x0 > 10)
	})

	it("dropBorder drops what touches the border and keeps the middle", () => {
		// The band touches the top without covering the corners: whatever
		// covers the four corners is read as the background itself.
		const banded = (x: number, y: number) => {
			const band = y < 4 && x >= 10 && x < 50
			const middle = x >= 25 && x < 35 && y >= 25 && y < 35
			return band || middle ? black : undefined
		}
		const bitmap = paint(60, 60, banded)
		const whole = vectorize(bitmap, { colors: 1, smoothing: 0, tension: 0 })
		const inner = vectorize(bitmap, { colors: 1, smoothing: 0, tension: 0, dropBorder: true })
		assert.equal(paths(whole.svg)[0]?.match(/Z/g)?.length, 2)
		assert.equal(paths(inner.svg)[0]?.match(/Z/g)?.length, 1)
		assert.ok(box(paths(inner.svg)[0] ?? "").y0 > 20)
	})

	it("turns two colors into two layers over the base silhouette", () => {
		const flag = (x: number, y: number) => {
			if (x < 10 || x >= 50 || y < 10 || y >= 50) return undefined
			return y < 30 ? red : black
		}
		const { svg, layers } = vectorize(paint(60, 60, flag), {
			colors: 2,
			smoothing: 0,
			tension: 0,
			minArea: 20,
		})
		assert.equal(layers, 3)
		assert.match(svg, /fill="#d[cd]282[89]"/)
		assert.match(svg, /fill="#0[01]0[01]0[01]"/)
	})

	it("leaves the art transparent where the original was background", () => {
		const bitmap = paint(40, 40, (x, y) =>
			x >= 10 && x < 30 && y >= 10 && y < 30 ? black : undefined,
		)
		const { svg } = vectorize(bitmap, { colors: 4, smoothing: 0, tension: 0 })
		assert.ok(!svg.includes('fill="#ffffff"'))
	})
})
