/** The routes of a veb (or vweb) app, read from the source the way veb reads
 * them (`vlib/veb/parse.v`). No `vscode` here.
 *
 *  - A route is a method that returns `veb.Result` (or `!veb.Result`).
 *  - Without attributes it answers GET at `/<method name>`; `index` also
 *    answers `/`.
 *  - `@['/path'; post; put]` sets the path and the methods; `@[get]` only the
 *    method; `host: 'x'` limits it to a host.
 *  - A controller's routes sit under the prefix it was registered with:
 *    `app.register_controller[Admin, Context]('/admin', mut admin)`.
 */

import { sanitize } from "./vSource"

export interface VebRoute {
	/** GET, POST... */
	methods: string[]
	path: string
	host?: string
	/** The method that handles it, and the type it belongs to. */
	handler: string
	receiver: string
	file: string
	/** Zero-based position of the handler's name. */
	line: number
	character: number
}

const httpMethods = new Set([
	"GET",
	"POST",
	"PUT",
	"PATCH",
	"DELETE",
	"HEAD",
	"OPTIONS",
	"TRACE",
	"CONNECT",
])

/** True when the source imports veb or vweb. */
export function usesVeb(source: string): boolean {
	return /^\s*import\s+(?:veb|vweb|x\.vweb)\b/m.test(source)
}

/** The strings of the attributes written on the lines just above `line`:
 * `@['/x'; post]` gives `/x` and `post`. The older `['/x']` form counts too. */
function attributesAbove(lines: readonly string[], line: number): string[] {
	const attributes: string[] = []
	for (let index = line - 1; index >= 0; index--) {
		const text = (lines[index] as string).trim()
		if (text === "" || text.startsWith("//")) continue
		const match = /^@?\[(.*)\]$/.exec(text)
		if (!match) break
		const parts = (match[1] as string)
			.split(";")
			.map((part) => part.trim())
			.filter(Boolean)
			.map((part) => part.replace(/^'(.*)'$|^"(.*)"$/, (_all, a, b) => a ?? b))
		attributes.unshift(...parts)
	}
	return attributes
}

/** Methods, path and host from a handler's attributes, as veb's
 * `parse_attrs` does. Attributes that are not about routing are ignored. */
export function routeFromAttributes(
	name: string,
	attributes: readonly string[],
): { methods: string[]; path: string; host?: string } {
	const methods: string[] = []
	let path = ""
	let host: string | undefined
	for (const attribute of attributes) {
		const upper = attribute.toUpperCase()
		if (httpMethods.has(upper)) {
			if (!methods.includes(upper)) methods.push(upper)
		} else if (attribute.startsWith("/")) {
			path ||= attribute
		} else if (attribute.startsWith("host:")) {
			host = attribute
				.slice(5)
				.trim()
				.replace(/^['"]|['"]$/g, "")
				.toLowerCase()
		}
	}
	return {
		methods: methods.length > 0 ? methods : ["GET"],
		// veb answers `/index` and `/` for `index`; `/` is the one people open.
		path: path || (name === "index" ? "/" : `/${name}`),
		...(host ? { host } : {}),
	}
}

/** The handlers of `source`, with the paths their own attributes give
 * (controller prefixes are added by `withPrefixes`). */
export function findRoutes(source: string, file: string): VebRoute[] {
	const code = sanitize(source)
	const lines = source.split("\n")
	const codeLines = code.split("\n")
	const routes: VebRoute[] = []
	const handler =
		/^\s*(?:pub\s+)?fn\s+\(\s*(?:mut\s+)?\w+\s+&?(\w+)\s*\)\s+(\w+)\s*\([^)]*\)\s*[!?]?\s*(?:veb|vweb|x\.vweb)\.Result\b/
	for (const [index, text] of codeLines.entries()) {
		const match = handler.exec(text)
		if (!match) continue
		const receiver = match[1] as string
		const name = match[2] as string
		const route = routeFromAttributes(name, attributesAbove(lines, index))
		routes.push({
			...route,
			handler: name,
			receiver,
			file,
			line: index,
			character: text.indexOf(name, text.indexOf(")") + 1),
		})
	}
	return routes
}

/** `register_controller[Admin, Context]('/admin', ...)`: the prefix of each
 * controller type. */
export function controllerPrefixes(source: string): Map<string, string> {
	const prefixes = new Map<string, string>()
	const pattern =
		/\.register_(?:host_)?controller\s*\[\s*(\w+)\s*,[^\]]*\]\s*\(\s*(?:'[^']*'\s*,\s*)?'([^']*)'/g
	for (const match of source.matchAll(pattern)) {
		prefixes.set(match[1] as string, match[2] as string)
	}
	return prefixes
}

/** Routes with their controller's prefix, sorted by path then method. */
export function withPrefixes(
	routes: readonly VebRoute[],
	prefixes: ReadonlyMap<string, string>,
): VebRoute[] {
	return routes
		.map((route) => {
			const prefix = prefixes.get(route.receiver)
			if (!prefix || prefix === "/") return route
			const base = prefix.replace(/\/+$/, "")
			return { ...route, path: route.path === "/" ? `${base}/` : `${base}${route.path}` }
		})
		.sort(
			(a, b) =>
				a.path.localeCompare(b.path) || a.methods.join().localeCompare(b.methods.join()),
		)
}

/** The port the app listens on: `veb.run[App, Context](mut app, 8080)`,
 * `veb.run_at[...](mut app, port: 8080)`, or a `const port = 8080` they name. */
export function serverPort(source: string): number | undefined {
	const code = sanitize(source)
	const constants = new Map<string, number>()
	for (const match of code.matchAll(/\b(\w+)\s*(?::=|=)\s*(\d{2,5})\b/g)) {
		constants.set(match[1] as string, Number(match[2]))
	}
	const value = (text: string | undefined) => {
		if (!text) return undefined
		const number = /^\d+$/.test(text) ? Number(text) : constants.get(text)
		return number !== undefined && number > 0 && number < 65536 ? number : undefined
	}
	const run =
		/\b(?:veb|vweb)\.run\s*(?:\[[^\]]*\])?\s*\(\s*(?:mut\s+)?[\w.&]+\s*,\s*(\w+)\s*\)/.exec(
			code,
		)
	if (run) return value(run[1])
	const runAt = /\b(?:veb|vweb)\.run_(?:at|new)\s*(?:\[[^\]]*\])?\s*\(([^)]*)\)/.exec(code)
	if (runAt) return value(/\bport\s*:\s*(\w+)/.exec(runAt[1] as string)?.[1])
	return undefined
}

/** The URL to open a route at, or undefined when it needs parameters
 * (`/:id`, `/:path...`) or is not a GET. */
export function routeUrl(
	base: string,
	route: Pick<VebRoute, "path" | "methods">,
): string | undefined {
	if (!route.methods.includes("GET") || route.path.includes(":")) return undefined
	return `${base.replace(/\/+$/, "")}${route.path}`
}

/** A long text cut in the middle, so its start and its end both show:
 * `src/handlers/…/users.v`. Short texts come back as they are. */
export function middleEllipsis(text: string, max = 40): string {
	if (text.length <= max) return text
	const keep = max - 1
	const head = Math.ceil(keep / 2)
	return `${text.slice(0, head)}…${text.slice(text.length - (keep - head))}`
}
