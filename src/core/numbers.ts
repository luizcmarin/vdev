/** What an integer literal is worth, in the other bases. No `vscode` here. */

export interface NumberLiteral {
	/** The literal as written, and where it is on its line (UTF-16). */
	text: string
	start: number
	end: number
	value: bigint
}

const literal = /\b(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|\d[\d_]*)\b/g

/** The integer literal under `character`, if any. Floats (`1.5`, `1e3`) and
 * digits inside identifiers are not integers. */
export function numberAt(line: string, character: number): NumberLiteral | undefined {
	literal.lastIndex = 0
	let match: RegExpExecArray | null
	while ((match = literal.exec(line))) {
		const start = match.index
		const end = start + match[0].length
		if (start > character) break
		if (character > end) continue
		const before = line[start - 1] ?? ""
		const after = line.slice(end, end + 2)
		if (/[\w.]/.test(before) || /^(?:\.\d|[eE.])/.test(after)) return undefined
		const digits = match[0].replace(/_/g, "")
		if (/^0[xXbBoO]$/.test(digits)) return undefined
		const value = /^0\d/.test(digits) ? BigInt(digits.replace(/^0+(?=\d)/, "")) : BigInt(digits)
		return { text: match[0], start, end, value }
	}
	return undefined
}

/** `1111_0000`: binary digits in groups of four. */
function grouped(digits: string, size: number): string {
	const out: string[] = []
	for (let end = digits.length; end > 0; end -= size) {
		out.unshift(digits.slice(Math.max(0, end - size), end))
	}
	return out.join("_")
}

/** The value in decimal, hexadecimal, octal and binary, as markdown lines,
 * the base it was written in left out. */
export function describeNumber(number: NumberLiteral): string {
	const prefix = number.text.slice(0, 2).toLowerCase()
	const rows: [string, string][] = [
		["Decimal", number.value.toString(10)],
		["Hex", `0x${number.value.toString(16).toUpperCase()}`],
		["Octal", `0o${number.value.toString(8)}`],
		["Binary", `0b${grouped(number.value.toString(2), 4)}`],
	]
	const written =
		prefix === "0x" ? "Hex" : prefix === "0o" ? "Octal" : prefix === "0b" ? "Binary" : "Decimal"
	return rows
		.filter(([base]) => base !== written)
		.map(([base, value]) => `${base}: \`${value}\``)
		.join("  \n")
}
