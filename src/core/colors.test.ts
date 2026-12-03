import * as assert from "node:assert/strict"
import { describe, it } from "node:test"
import { colorTexts, findColors, parseVInteger } from "./colors"

describe("parseVInteger", () => {
	it("reads every V integer literal", () => {
		assert.equal(parseVInteger("255"), 255)
		assert.equal(parseVInteger("0xFF"), 255)
		assert.equal(parseVInteger("0o377"), 255)
		assert.equal(parseVInteger("0b1111_1111"), 255)
		assert.equal(parseVInteger("1_000"), 1000)
		assert.equal(parseVInteger("x"), undefined)
		assert.equal(parseVInteger("1.5"), undefined)
	})
})

describe("findColors", () => {
	it("finds rgb, rgba, hex and Color literals, in order", () => {
		const source = [
			"a := gg.rgb(255, 0, 0)",
			"b := gx.rgba(0, 0x80, 0, 128)",
			"c := gg.hex(0x336699)",
			"d := gg.Color{r: 1, g: 2, b: 3}",
			"e := gg.Color{",
			"\tg: 255",
			"\ta: 10",
			"}",
		].join("\n")
		const colors = findColors(source)
		assert.deepEqual(
			colors.map(({ red, green, blue, alpha, form, module }) => [
				red,
				green,
				blue,
				alpha,
				form,
				module,
			]),
			[
				[255, 0, 0, 255, "rgb", "gg"],
				[0, 128, 0, 128, "rgba", "gx"],
				[0x33, 0x66, 0x99, 255, "hex", "gg"],
				[1, 2, 3, 255, "struct", "gg"],
				[0, 255, 0, 10, "struct", "gg"],
			],
		)
		const first = colors[0]
		assert.equal(source.slice(first?.start, first?.end), "gg.rgb(255, 0, 0)")
	})

	it("ignores code, strings, comments and values out of range", () => {
		const source = [
			"a := gg.rgb(r, g, b)",
			"b := gg.rgb(256, 0, 0)",
			"s := 'gg.rgb(1, 2, 3)'",
			"// gg.rgb(1, 2, 3)",
			"c := gg.Color{}",
			"d := gg.Color{r: x}",
			"e := gg.rgba(1, 2, 3)",
		].join("\n")
		assert.deepEqual(findColors(source), [])
	})
})

describe("colorTexts", () => {
	it("offers the original form first, and only forms that keep the alpha", () => {
		const red = { red: 255, green: 0, blue: 0, alpha: 255 }
		assert.deepEqual(
			colorTexts(red, "hex").map((item) => item.text),
			[
				"gg.hex(0xFF0000)",
				"gg.rgb(255, 0, 0)",
				"gg.rgba(255, 0, 0, 255)",
				"gg.Color{r: 255, g: 0, b: 0}",
			],
		)
		const glass = { red: 10, green: 20, blue: 30, alpha: 128 }
		assert.deepEqual(
			colorTexts(glass, "rgb", "gx").map((item) => item.text),
			["gx.rgba(10, 20, 30, 128)", "gx.Color{r: 10, g: 20, b: 30, a: 128}"],
		)
	})
})
