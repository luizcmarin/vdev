/** Colors written in V source, for the editor's color decorators and picker.
 * No `vscode` here.
 *
 * VDev only says where a color is and how to write another one; the swatch
 * and the picker are VS Code's. Only literals count: `gg.rgb(255, 0, 0)` is a
 * color, `gg.rgb(r, g, b)` is code.
 *
 * Forms, with `gg` or the older `gx` as the module:
 *
 *     gg.rgb(r, g, b)        gg.rgba(r, g, b, a)
 *     gg.hex(0xRRGGBB)       (the top byte is ignored: alpha is always 255)
 *     gg.Color{r: 1, g: 2, b: 3, a: 4}   (fields in any order; `a` defaults to 255)
 */

import { sanitize } from "./vSource"

export type ColorForm = "rgb" | "rgba" | "hex" | "struct"

export interface SourceColor {
	/** Offsets in the source, the end exclusive. */
	start: number
	end: number
	/** 0 to 255 each. */
	red: number
	green: number
	blue: number
	alpha: number
	form: ColorForm
	/** `gg` or `gx`, as written. */
	module: string
}

/** A V integer literal (`255`, `0xFF`, `0o377`, `0b1111_1111`), or undefined. */
export function parseVInteger(text: string): number | undefined {
	const clean = text.trim().replace(/_/g, "")
	let value: number
	if (/^0x[0-9a-f]+$/i.test(clean)) value = Number.parseInt(clean.slice(2), 16)
	else if (/^0o[0-7]+$/i.test(clean)) value = Number.parseInt(clean.slice(2), 8)
	else if (/^0b[01]+$/i.test(clean)) value = Number.parseInt(clean.slice(2), 2)
	else if (/^\d+$/.test(clean)) value = Number.parseInt(clean, 10)
	else return undefined
	return Number.isSafeInteger(value) ? value : undefined
}

const byte = (text: string | undefined): number | undefined => {
	if (text === undefined) return undefined
	const value = parseVInteger(text)
	return value !== undefined && value <= 255 ? value : undefined
}

/** The colors in `source`. Strings and comments are skipped. */
export function findColors(source: string): SourceColor[] {
	const code = sanitize(source)
	const colors: SourceColor[] = []
	const call = /\b(gg|gx)\.(rgba?|hex)\s*\(([^()]*)\)/g
	for (const match of code.matchAll(call)) {
		const module = match[1] as string
		const name = match[2] as string
		const args = (match[3] as string).split(",").map((arg) => arg.trim())
		const start = match.index
		const end = start + match[0].length
		if (name === "hex") {
			if (args.length !== 1) continue
			const value = parseVInteger(args[0] as string)
			if (value === undefined) continue
			colors.push({
				start,
				end,
				red: (value >> 16) & 0xff,
				green: (value >> 8) & 0xff,
				blue: value & 0xff,
				alpha: 255,
				form: "hex",
				module,
			})
			continue
		}
		const wanted = name === "rgb" ? 3 : 4
		if (args.length !== wanted) continue
		const [red, green, blue, alpha] = args.map(byte)
		if (red === undefined || green === undefined || blue === undefined) continue
		if (wanted === 4 && alpha === undefined) continue
		colors.push({
			start,
			end,
			red,
			green,
			blue,
			alpha: alpha ?? 255,
			form: name as ColorForm,
			module,
		})
	}
	const literal = /\b(gg|gx)\.Color\s*\{([^{}]*)\}/g
	for (const match of code.matchAll(literal)) {
		const fields: Record<string, number> = {}
		let valid = true
		const body = (match[2] as string).trim()
		if (!body) continue
		for (const part of body.split(/[,\n]/)) {
			const item = part.trim()
			if (!item) continue
			const field = /^([rgba])\s*:\s*(\S+)$/.exec(item)
			const value = byte(field?.[2])
			if (!field || value === undefined || (field[1] as string) in fields) {
				valid = false
				break
			}
			fields[field[1] as string] = value
		}
		if (!valid) continue
		colors.push({
			start: match.index,
			end: match.index + match[0].length,
			red: fields.r ?? 0,
			green: fields.g ?? 0,
			blue: fields.b ?? 0,
			alpha: fields.a ?? 255,
			form: "struct",
			module: match[1] as string,
		})
	}
	return colors.sort((a, b) => a.start - b.start)
}

export interface ColorValue {
	red: number
	green: number
	blue: number
	alpha: number
}

const hex2 = (value: number) => value.toString(16).toUpperCase().padStart(2, "0")

/** The ways to write `color`, the form it had first. `hex` cannot carry
 * alpha, so a translucent color is offered as `rgba` and `Color{}` only. */
export function colorTexts(
	color: ColorValue,
	form: ColorForm,
	module = "gg",
): { label: string; text: string }[] {
	const r = Math.round(color.red)
	const g = Math.round(color.green)
	const b = Math.round(color.blue)
	const a = Math.round(color.alpha)
	const opaque = a === 255
	const texts: Record<ColorForm, string | undefined> = {
		rgb: opaque ? `${module}.rgb(${r}, ${g}, ${b})` : undefined,
		rgba: `${module}.rgba(${r}, ${g}, ${b}, ${a})`,
		hex: opaque ? `${module}.hex(0x${hex2(r)}${hex2(g)}${hex2(b)})` : undefined,
		struct: `${module}.Color{r: ${r}, g: ${g}, b: ${b}${opaque ? "" : `, a: ${a}`}}`,
	}
	const order: ColorForm[] = [form, "rgb", "hex", "rgba", "struct"]
	const seen = new Set<string>()
	const result: { label: string; text: string }[] = []
	for (const candidate of order) {
		const text = texts[candidate]
		if (!text || seen.has(text)) continue
		seen.add(text)
		result.push({ label: text, text })
	}
	return result
}
