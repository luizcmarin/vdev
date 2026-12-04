/** V structs for a JSON sample, ready for `json2.decode`. No `vscode` here.
 *
 * Each object becomes a struct named after its key; field names become
 * snake_case, and `@[json: 'original']` keeps the JSON name when it differs.
 * Types come from the values: a key missing or `null` in some objects of an
 * array becomes an option (`?T`); numbers are `int` unless one has a fraction
 * (or does not fit in 32 bits, then `i64`); mixed arrays fall back to
 * `json2.Any`.
 */

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }

interface Field {
	json: string
	name: string
	type: string
	optional: boolean
}

interface Struct {
	name: string
	fields: Field[]
}

const vKeywords = new Set([
	"as",
	"asm",
	"assert",
	"atomic",
	"break",
	"const",
	"continue",
	"defer",
	"else",
	"enum",
	"false",
	"fn",
	"for",
	"go",
	"goto",
	"if",
	"import",
	"in",
	"interface",
	"is",
	"isreftype",
	"lock",
	"match",
	"module",
	"mut",
	"nil",
	"none",
	"or",
	"pub",
	"return",
	"rlock",
	"select",
	"shared",
	"sizeof",
	"spawn",
	"static",
	"struct",
	"true",
	"type",
	"typeof",
	"union",
	"unsafe",
	"volatile",
	"__global",
	"__offsetof",
])

/** `userName`, `user-name`, `User Name` → `user_name`. */
export function snakeCase(name: string): string {
	let result = name
		.replace(/([a-z0-9])([A-Z])/g, "$1_$2")
		.replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
		.replace(/[^A-Za-z0-9]+/g, "_")
		.replace(/^_+|_+$/g, "")
		.toLowerCase()
	if (!result) result = "field"
	if (/^\d/.test(result)) result = `f_${result}`
	if (vKeywords.has(result)) result = `${result}_`
	return result
}

/** `user_name`, `user-name` → `UserName`. */
export function pascalCase(name: string): string {
	const words = snakeCase(name).split("_").filter(Boolean)
	const result = words.map((word) => (word[0] as string).toUpperCase() + word.slice(1)).join("")
	return /^[A-Z]/.test(result) ? result : `T${result}`
}

function singular(name: string): string {
	if (/ies$/i.test(name)) return name.replace(/ies$/i, "y")
	if (/(?:ss|us)$/i.test(name)) return name
	if (/s$/i.test(name) && name.length > 1) return name.slice(0, -1)
	return `${name}_item`
}

class Builder {
	readonly structs: Struct[] = []

	private uniqueName(base: string): string {
		let name = base
		for (let n = 2; this.structs.some((struct) => struct.name === name); n++)
			name = `${base}${n}`
		return name
	}

	/** The V type of a set of values seen at one place (all items of an
	 * array, or one key in all objects of an array). */
	typeOf(values: readonly Json[], nameHint: string): { type: string; optional: boolean } {
		const present = values.filter((value) => value !== null)
		const optional = present.length < values.length
		if (present.length === 0) {
			return { type: "json2.Any", optional: false }
		}
		const kinds = new Set(
			present.map((value) => (Array.isArray(value) ? "array" : typeof value)),
		)
		if (kinds.size > 1) {
			return { type: "json2.Any", optional: false }
		}
		const kind = [...kinds][0]
		if (kind === "string") return { type: "string", optional }
		if (kind === "boolean") return { type: "bool", optional }
		if (kind === "number") {
			const numbers = present as number[]
			if (numbers.some((value) => !Number.isInteger(value))) return { type: "f64", optional }
			const wide = numbers.some((value) => value > 2_147_483_647 || value < -2_147_483_648)
			return { type: wide ? "i64" : "int", optional }
		}
		if (kind === "array") {
			const items = (present as Json[][]).flat()
			if (items.length === 0) {
				return { type: "[]json2.Any", optional }
			}
			const item = this.typeOf(items, singular(nameHint))
			return {
				type: `[]${item.optional && item.type !== "json2.Any" ? `?${item.type}` : item.type}`,
				optional,
			}
		}
		const struct = this.struct(present as { [key: string]: Json }[], nameHint)
		return { type: struct, optional }
	}

	/** A struct for objects seen at one place; returns its name. */
	struct(objects: readonly { [key: string]: Json }[], nameHint: string): string {
		const name = this.uniqueName(pascalCase(nameHint))
		const struct: Struct = { name, fields: [] }
		this.structs.push(struct)
		const keys: string[] = []
		for (const object of objects)
			for (const key of Object.keys(object)) if (!keys.includes(key)) keys.push(key)
		const used = new Set<string>()
		for (const key of keys) {
			const values = objects.map((object) => (key in object ? (object[key] as Json) : null))
			const { type, optional } = this.typeOf(values, key)
			let fieldName = snakeCase(key)
			while (used.has(fieldName)) fieldName = `${fieldName}_`
			used.add(fieldName)
			struct.fields.push({ json: key, name: fieldName, type, optional })
		}
		return name
	}
}

/** The V code for `json`, a JSON text. The top struct is `rootName`. Throws
 * `SyntaxError` for text that is not JSON, and an error for a top value that
 * is not an object or an array of objects. */
export function jsonToV(json: string, rootName = "Root"): string {
	const data = JSON.parse(json) as Json
	const builder = new Builder()
	let root: string
	if (Array.isArray(data)) {
		const item = builder.typeOf(data, rootName)
		if (builder.structs.length === 0 || item.type !== builder.structs[0]?.name) {
			throw new Error("The JSON is an array of plain values: there is no struct to make.")
		}
		root = `[]${item.type}`
	} else if (data !== null && typeof data === "object") {
		root = builder.struct([data], rootName)
	} else {
		throw new Error("The JSON is a single value: there is no struct to make.")
	}
	const blocks = builder.structs.map((struct) => {
		// Names are aligned as `v fmt` aligns them; the editor side runs
		// `v fmt` on the result too, which settles the attributes.
		const width = Math.max(0, ...struct.fields.map((field) => field.name.length))
		const lines = struct.fields.map((field) => {
			const type = `${field.optional ? "?" : ""}${field.type}`
			const attribute =
				field.json !== field.name
					? ` @[json: '${field.json.replace(/[\\'$]/g, "\\$&")}']`
					: ""
			return `\t${field.name.padEnd(width)} ${type}${attribute}`
		})
		return `struct ${struct.name} {\n${lines.join("\n")}\n}`
	})
	const decode = `// data := json2.decode[${root}](text)!`
	return `import json2\n\n${blocks.join("\n\n")}\n\n${decode}\n`
}
