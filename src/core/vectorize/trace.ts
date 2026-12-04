/** From a pixel field to the `d` attribute of a `<path>`. No `vscode` here.
 *
 * The outline comes from marching squares over a **continuous** field, not a
 * binary mask: the antialiased edge of the bitmap already holds the real
 * sub-pixel position of the edge, and interpolating it is what makes a
 * straight stem come out straight instead of wavy. Thresholding first throws
 * exactly that away.
 *
 * The outline is then simplified (Ramer–Douglas–Peucker) and turned into
 * Béziers with corner detection: without it, smoothing would round the
 * corners of a letter along with its curves.
 *
 * Ported from Kobi Dev (same author). */

/** A closed outline: (x, y) pairs in pixel coordinates. */
export type Outline = number[]

// Each case joins two edges of the cell: T top, R right, B bottom, L left.
// The order keeps the inside always on the left of the walk.
const T = 0
const R = 1
const B = 2
const L = 3

const table: readonly (readonly number[])[] = [
	[], // 0
	[L, T], // 1
	[T, R], // 2
	[L, R], // 3
	[R, B], // 4
	[], // 5, ambiguous
	[T, B], // 6
	[L, B], // 7
	[B, L], // 8
	[B, T], // 9
	[], // 10, ambiguous
	[B, R], // 11
	[R, L], // 12
	[R, T], // 13
	[T, L], // 14
	[], // 15
]

// In cases 5 and 10 the two corners may be joined or apart; the value at the
// center of the cell decides.
const ambiguous: Record<number, readonly [readonly number[], readonly number[]]> = {
	// [apart, joined]
	5: [
		[L, T, R, B],
		[L, B, R, T],
	],
	10: [
		[T, R, B, L],
		[T, L, B, R],
	],
}

/** The closed isolines of the field at `level`.
 *
 * Each crossing is identified by the **grid edge**, an integer, not by
 * floating-point coordinates: two neighbouring cells share the same edge, so
 * stitching by integer identity closes the chains without comparing floats. */
export function outlines(
	field: Float32Array,
	width: number,
	height: number,
	level = 0.5,
): Outline[] {
	const next = new Map<number, number>()
	const edgeId = (y: number, x: number, side: number): number => {
		if (side === T) return (y * width + x) * 2
		if (side === B) return ((y + 1) * width + x) * 2
		if (side === L) return (y * width + x) * 2 + 1
		return (y * width + x + 1) * 2 + 1
	}
	const between = (a: number, b: number): number =>
		Math.abs(b - a) < 1e-12 ? 0.5 : (level - a) / (b - a)
	/** Where the isoline crosses the edge: the same point for both cells. */
	const edgePoint = (id: number): [number, number] => {
		const horizontal = id % 2 === 0
		const cell = (id - (horizontal ? 0 : 1)) / 2
		const x = cell % width
		const y = (cell - x) / width
		if (horizontal) {
			return [x + between(field[y * width + x] ?? 0, field[y * width + x + 1] ?? 0), y]
		}
		return [x, y + between(field[y * width + x] ?? 0, field[(y + 1) * width + x] ?? 0)]
	}
	for (let y = 0; y < height - 1; y++) {
		for (let x = 0; x < width - 1; x++) {
			const tl = field[y * width + x] ?? 0
			const tr = field[y * width + x + 1] ?? 0
			const br = field[(y + 1) * width + x + 1] ?? 0
			const bl = field[(y + 1) * width + x] ?? 0
			const caseIndex =
				(tl >= level ? 1 : 0) +
				(tr >= level ? 2 : 0) +
				(br >= level ? 4 : 0) +
				(bl >= level ? 8 : 0)
			if (caseIndex === 0 || caseIndex === 15) continue
			const choice = ambiguous[caseIndex]
			const pairs = choice
				? (tl + tr + br + bl) / 4 >= level
					? choice[1]
					: choice[0]
				: (table[caseIndex] ?? [])
			for (let k = 0; k < pairs.length; k += 2) {
				next.set(edgeId(y, x, pairs[k] ?? 0), edgeId(y, x, pairs[k + 1] ?? 0))
			}
		}
	}
	const curves: Outline[] = []
	const visited = new Set<number>()
	for (const start of next.keys()) {
		if (visited.has(start)) continue
		const points: number[] = []
		let current: number | undefined = start
		while (current !== undefined && !visited.has(current)) {
			visited.add(current)
			const [x, y] = edgePoint(current)
			points.push(x, y)
			current = next.get(current)
		}
		// Only outlines that came back to the start become fillable shapes.
		if (points.length >= 8 && current === start) curves.push(points)
	}
	return curves
}

/** The polygon's area (shoelace formula), to drop irrelevant blobs. */
export function area(outline: Outline): number {
	let sum = 0
	for (let i = 0; i < outline.length; i += 2) {
		const j = (i + 2) % outline.length
		sum += (outline[i] ?? 0) * (outline[j + 1] ?? 0) - (outline[j] ?? 0) * (outline[i + 1] ?? 0)
	}
	return Math.abs(sum) / 2
}

/** Ramer–Douglas–Peucker with its own stack.
 *
 * `eps` is the largest distance, in pixels, between the original outline and
 * the simplified one: the knob that trades fidelity for file size. */
export function simplify(outline: Outline, eps: number): Outline {
	const n = outline.length / 2
	if (n < 4 || eps <= 0) return outline
	const keep = new Uint8Array(n)
	keep[0] = 1
	keep[n - 1] = 1
	const stack: [number, number][] = [[0, n - 1]]
	while (stack.length > 0) {
		const [i, j] = stack.pop() ?? [0, 0]
		if (j <= i + 1) continue
		const ax = outline[i * 2] ?? 0
		const ay = outline[i * 2 + 1] ?? 0
		const dx = (outline[j * 2] ?? 0) - ax
		const dy = (outline[j * 2 + 1] ?? 0) - ay
		const norm = Math.hypot(dx, dy)
		let worst = 0
		let index = i
		for (let k = i + 1; k < j; k++) {
			const px = (outline[k * 2] ?? 0) - ax
			const py = (outline[k * 2 + 1] ?? 0) - ay
			const distance = norm < 1e-9 ? Math.hypot(px, py) : Math.abs(dx * py - dy * px) / norm
			if (distance > worst) {
				worst = distance
				index = k
			}
		}
		if (worst > eps) {
			keep[index] = 1
			stack.push([i, index], [index, j])
		}
	}
	const out: number[] = []
	for (let k = 0; k < n; k++) {
		if (keep[k] === 1) out.push(outline[k * 2] ?? 0, outline[k * 2 + 1] ?? 0)
	}
	return out
}

/** Vertices where the curve turns more than `degrees`: the corner is kept. */
function corners(outline: Outline, degrees: number): Uint8Array {
	const n = outline.length / 2
	const marked = new Uint8Array(n)
	for (let i = 0; i < n; i++) {
		const a = (i - 1 + n) % n
		const p = (i + 1) % n
		const ax = (outline[i * 2] ?? 0) - (outline[a * 2] ?? 0)
		const ay = (outline[i * 2 + 1] ?? 0) - (outline[a * 2 + 1] ?? 0)
		const bx = (outline[p * 2] ?? 0) - (outline[i * 2] ?? 0)
		const by = (outline[p * 2 + 1] ?? 0) - (outline[i * 2 + 1] ?? 0)
		const scale = Math.hypot(ax, ay) * Math.hypot(bx, by)
		const cosine = scale < 1e-9 ? 1 : (ax * bx + ay * by) / scale
		marked[i] = (Math.acos(Math.min(1, Math.max(-1, cosine))) * 180) / Math.PI > degrees ? 1 : 0
	}
	return marked
}

/** Turns the outline into `M ... C ... Z`.
 *
 * Tangents come from Catmull-Rom (the mean direction of the neighbours),
 * except at corners, where the tangent follows the segment itself: that keeps
 * the corner of a "P" sharp while its belly stays curved. */
export function toPath(outline: Outline, tension: number, corner: number, decimals = 2): string {
	const n = outline.length / 2
	if (n < 3) return ""
	const x = (i: number) => outline[(((i % n) + n) % n) * 2] ?? 0
	const y = (i: number) => outline[(((i % n) + n) % n) * 2 + 1] ?? 0
	const num = (v: number) => Number(v.toFixed(decimals)).toString()
	const point = (px: number, py: number) => `${num(px)},${num(py)}`
	if (tension <= 0) {
		const parts: string[] = []
		for (let i = 0; i < n; i++) parts.push(point(x(i), y(i)))
		return `M${parts.join("L")}Z`
	}
	const marked = corners(outline, corner)
	const parts = [`M${point(x(0), y(0))}`]
	for (let i = 0; i < n; i++) {
		const j = (i + 1) % n
		const atCorner1 = marked[i] === 1
		const atCorner2 = marked[j] === 1
		const t1x = atCorner1 ? x(i + 1) - x(i) : x(i + 1) - x(i - 1)
		const t1y = atCorner1 ? y(i + 1) - y(i) : y(i + 1) - y(i - 1)
		const t2x = atCorner2 ? x(i + 1) - x(i) : x(i + 2) - x(i)
		const t2y = atCorner2 ? y(i + 1) - y(i) : y(i + 2) - y(i)
		parts.push(
			`C${point(x(i) + (t1x * tension) / 3, y(i) + (t1y * tension) / 3)} ` +
				`${point(x(i + 1) - (t2x * tension) / 3, y(i + 1) - (t2y * tension) / 3)} ` +
				`${point(x(i + 1), y(i + 1))}`,
		)
	}
	return `${parts.join("")}Z`
}
