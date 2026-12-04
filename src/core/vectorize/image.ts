/** Grid operations of the vectorizer: blur, morphology, vote and labelling.
 * No `vscode` here.
 *
 * Everything works on flat width × height arrays, with no copy beyond what is
 * needed: the tracing runs inside the webview, on the thread that draws the
 * preview, and a 1400×800 image is already over a million cells per pass.
 *
 * The filters are separable (one horizontal pass, one vertical) because the
 * cost per pixel drops from O(r²) to O(r), which still matters with a small r
 * when the same operation runs once per color layer.
 *
 * Ported from Kobi Dev (same author). */

/** Clamps a coordinate to the grid. */
function clamp(value: number, limit: number): number {
	return value < 0 ? 0 : value >= limit ? limit - 1 : value
}

/** Separable Gaussian blur. A sigma ≤ 0 returns an untouched copy. */
export function blur(
	field: Float32Array,
	width: number,
	height: number,
	sigma: number,
): Float32Array {
	if (sigma <= 0) return Float32Array.from(field)
	const radius = Math.max(1, Math.ceil(sigma * 3))
	const kernel = new Float32Array(radius * 2 + 1)
	let sum = 0
	for (let i = -radius; i <= radius; i++) {
		const weight = Math.exp(-(i * i) / (2 * sigma * sigma))
		kernel[i + radius] = weight
		sum += weight
	}
	for (let i = 0; i < kernel.length; i++) kernel[i] = (kernel[i] ?? 0) / sum
	const middle = new Float32Array(field.length)
	const out = new Float32Array(field.length)
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			let acc = 0
			for (let i = -radius; i <= radius; i++) {
				acc += (field[y * width + clamp(x + i, width)] ?? 0) * (kernel[i + radius] ?? 0)
			}
			middle[y * width + x] = acc
		}
	}
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			let acc = 0
			for (let i = -radius; i <= radius; i++) {
				acc += (middle[clamp(y + i, height) * width + x] ?? 0) * (kernel[i + radius] ?? 0)
			}
			out[y * width + x] = acc
		}
	}
	return out
}

/** Mean over a square window: the neighbourhood vote of the color layers.
 *
 * A running sum instead of a convolution: the cost per pixel does not depend
 * on the window, which can reach 5 or 7 here. */
export function mean(
	field: Float32Array,
	width: number,
	height: number,
	size: number,
): Float32Array {
	if (size <= 1) return Float32Array.from(field)
	const radius = Math.floor(size / 2)
	const span = radius * 2 + 1
	const middle = new Float32Array(field.length)
	const out = new Float32Array(field.length)
	for (let y = 0; y < height; y++) {
		let sum = 0
		for (let i = -radius; i <= radius; i++) sum += field[y * width + clamp(i, width)] ?? 0
		for (let x = 0; x < width; x++) {
			middle[y * width + x] = sum / span
			sum -= field[y * width + clamp(x - radius, width)] ?? 0
			sum += field[y * width + clamp(x + radius + 1, width)] ?? 0
		}
	}
	for (let x = 0; x < width; x++) {
		let sum = 0
		for (let i = -radius; i <= radius; i++) sum += middle[clamp(i, height) * width + x] ?? 0
		for (let y = 0; y < height; y++) {
			out[y * width + x] = sum / span
			sum -= middle[clamp(y - radius, height) * width + x] ?? 0
			sum += middle[clamp(y + radius + 1, height) * width + x] ?? 0
		}
	}
	return out
}

/** Dilates (max) or erodes (min) the mask, cross-shaped, `times` times. */
function morphology(
	mask: Uint8Array,
	width: number,
	height: number,
	times: number,
	grow: boolean,
): Uint8Array {
	let current = Uint8Array.from(mask)
	for (let step = 0; step < times; step++) {
		const next = new Uint8Array(current.length)
		for (let y = 0; y < height; y++) {
			for (let x = 0; x < width; x++) {
				const i = y * width + x
				const neighbours = [
					current[i],
					current[y * width + clamp(x - 1, width)],
					current[y * width + clamp(x + 1, width)],
					current[clamp(y - 1, height) * width + x],
					current[clamp(y + 1, height) * width + x],
				]
				next[i] = grow
					? neighbours.some((v) => v === 1)
						? 1
						: 0
					: neighbours.every((v) => v === 1)
						? 1
						: 0
			}
		}
		current = next
	}
	return current
}

export function dilate(mask: Uint8Array, width: number, height: number, times = 1): Uint8Array {
	return morphology(mask, width, height, times, true)
}

export function erode(mask: Uint8Array, width: number, height: number, times = 1): Uint8Array {
	return morphology(mask, width, height, times, false)
}

/** Drops the blobs smaller than `minArea` and, when asked, the ones touching
 * the image border: that is how the frame of a square icon goes away without
 * taking the drawing inside with it.
 *
 * The flood fill is iterative (own stack, 4-connected). Recursion would blow
 * the JS stack on a large blob, which is the common case here. */
export function dropBlobs(
	mask: Uint8Array,
	width: number,
	height: number,
	minArea: number,
	dropBorder: boolean,
): Uint8Array {
	const out = new Uint8Array(mask.length)
	const visited = new Uint8Array(mask.length)
	const stack = new Int32Array(mask.length)
	const blob = new Int32Array(mask.length)
	for (let start = 0; start < mask.length; start++) {
		if (mask[start] !== 1 || visited[start] === 1) continue
		let top = 0
		let total = 0
		let touchesBorder = false
		stack[top++] = start
		visited[start] = 1
		while (top > 0) {
			const i = stack[--top] ?? 0
			const x = i % width
			const y = (i - x) / width
			blob[total++] = i
			if (x === 0 || y === 0 || x === width - 1 || y === height - 1) touchesBorder = true
			const neighbours = [
				x > 0 ? i - 1 : -1,
				x < width - 1 ? i + 1 : -1,
				y > 0 ? i - width : -1,
				y < height - 1 ? i + width : -1,
			]
			for (const v of neighbours) {
				if (v >= 0 && mask[v] === 1 && visited[v] === 0) {
					visited[v] = 1
					stack[top++] = v
				}
			}
		}
		if (total >= minArea && !(dropBorder && touchesBorder)) {
			for (let k = 0; k < total; k++) out[blob[k] ?? 0] = 1
		}
	}
	return out
}
