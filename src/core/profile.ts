/** Reading what `v -profile file.txt run x.v` writes, and finding the V
 * function behind each C name. No `vscode` here.
 *
 * One line per function, as `vlib/v/gen/c/profile.v` prints it:
 *
 *     392809   219.296ms   14.490ms   558ns main__fib
 *
 * calls, total time (callees included), own time, time per call, C name.
 */

export interface ProfileEntry {
	calls: number
	/** Milliseconds, callees included. */
	totalMs: number
	/** Milliseconds in the function itself. */
	ownMs: number
	/** Nanoseconds per call. */
	perCallNs: number
	/** As C names it: `main__fib`, `builtin__map__set`, `main__User__greet`. */
	cName: string
	/** As V names it: `main.fib`, `map.set`, `User.greet`. */
	vName: string
	/** The name to look the function up by: `fib`, `set`, `greet`. */
	symbol: string
	module: string
	receiver?: string
}

/** `main__User__greet` → module `main`, receiver `User`, function `greet`.
 * V joins module, type and function with `__`; functions of `main` may have
 * no module prefix at all. */
export function demangle(
	cName: string,
): Pick<ProfileEntry, "vName" | "symbol" | "module" | "receiver"> {
	const parts = cName.split("__").filter(Boolean)
	if (parts.length === 1) {
		return { vName: cName, symbol: cName, module: "main" }
	}
	const symbol = parts[parts.length - 1] as string
	const module = parts.length >= 2 ? (parts[0] as string) : "main"
	if (parts.length >= 3) {
		const receiver = parts.slice(1, -1).join(".")
		const prefix = module === "main" || module === "builtin" ? "" : `${module}.`
		return { vName: `${prefix}${receiver}.${symbol}`, symbol, module, receiver }
	}
	// Two parts: either `module__fn` or, for main, `Type__method`.
	if (/^[A-Z]/.test(parts[0] as string)) {
		return {
			vName: `${parts[0]}.${symbol}`,
			symbol,
			module: "main",
			receiver: parts[0] as string,
		}
	}
	const prefix = module === "main" || module === "builtin" ? "" : `${module}.`
	return { vName: `${prefix}${symbol}`, symbol, module }
}

const number = (text: string) => Number.parseFloat(text)

/** The entries of a profile, hottest (by own time) first. Lines that are not
 * entries are skipped. */
export function parseProfile(text: string): ProfileEntry[] {
	const entries: ProfileEntry[] = []
	for (const line of text.split(/\r?\n/)) {
		const match = /^\s*(\d+)\s+([\d.]+)ms\s+([\d.]+)ms\s+([\d.]+)ns\s+(\S+)\s*$/.exec(line)
		if (!match) continue
		const cName = match[5] as string
		entries.push({
			calls: Number(match[1]),
			totalMs: number(match[2] as string),
			ownMs: number(match[3] as string),
			perCallNs: number(match[4] as string),
			cName,
			...demangle(cName),
		})
	}
	return entries.sort((a, b) => b.ownMs - a.ownMs || b.totalMs - a.totalMs)
}

/** The modules of the V library and runtime: their functions are less
 * interesting than the program's own, so the table can hide them. */
export function isLibraryEntry(
	entry: Pick<ProfileEntry, "module">,
	ownModules: ReadonlySet<string>,
): boolean {
	return !ownModules.has(entry.module)
}
