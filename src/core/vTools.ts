/** The command lines of the Tools tab, and the reading of what some of those
 * tools print. No `vscode` here: every `v ...` the panel runs is built here,
 * as `vCommands.ts` does for Run, Build and Test. */

import * as path from "node:path"

export type ProjectTemplate = "bin" | "lib" | "web" | "gg"

/** `v new` makes the folder; `gg` is a `bin` whose `main.v` VDev replaces. */
export function newProjectArgs(
	name: string,
	template: ProjectTemplate,
	agentsMd = false,
): string[] {
	return [
		"new",
		template === "gg" ? "--bin" : `--${template}`,
		...(agentsMd ? ["--agents-md"] : []),
		name,
	]
}

/** `v init` sets up the folder it runs in. */
export function initProjectArgs(template: ProjectTemplate, agentsMd = false): string[] {
	return [
		"init",
		template === "gg" ? "--bin" : `--${template}`,
		...(agentsMd ? ["--agents-md"] : []),
	]
}

/** A window that draws, for the `gg` template. */
export const ggMain = `module main

import gg

struct App {
mut:
	ctx &gg.Context = unsafe { nil }
}

fn frame(mut app App) {
	app.ctx.begin()
	app.ctx.draw_rect_filled(40, 40, 120, 80, gg.rgb(0x53, 0x6b, 0x8a))
	app.ctx.draw_text(40, 140, 'Hello from gg', gg.TextCfg{
		color: gg.rgb(0x20, 0x20, 0x20)
		size:  20
	})
	app.ctx.end()
}

fn main() {
	mut app := &App{}
	app.ctx = gg.new_context(
		width:        400
		height:       240
		window_title: 'gg'
		bg_color:     gg.rgb(0xf4, 0xf4, 0xf4)
		frame_fn:     frame
		user_data:    app
	)
	app.ctx.run()
}
`

/** A project name `v new` accepts: it becomes a folder and a module name. */
export function projectNameProblem(name: string): string | undefined {
	if (!name.trim()) return "Type a name."
	if (!/^[A-Za-z_][\w]*$/.test(name.trim())) {
		return "Use letters, digits and underscores, starting with a letter: it becomes the module name."
	}
	return undefined
}

/** `v doc` of a module (a folder, a file or an import name), as Markdown on
 * stdout. `-o` would take a folder, and `-readme` works only for HTML. */
export function docArgs(target: string): string[] {
	return ["doc", "-f", "md", "-comments", "-o", "stdout", target]
}

/** The V library's documentation as HTML pages into `outputDir`. */
export function vlibDocsArgs(outputDir: string): string[] {
	return ["doc", "-m", "-f", "html", "-o", outputDir, "vlib"]
}

export const whereKinds = [
	"fn",
	"method",
	"struct",
	"interface",
	"enum",
	"const",
	"var",
	"regexp",
] as const
export type WhereKind = (typeof whereKinds)[number]

/** `v where fn pow -mod math`. */
export function whereArgs(kind: WhereKind, name: string, module?: string): string[] {
	return ["where", kind, name, ...(module ? ["-mod", module] : [])]
}

export interface WhereHit {
	file: string
	/** Zero-based. */
	line: number
	text: string
}

/** `C:\\x\\a.v:11: fn fib(n int) int` lines; relative files are read from `cwd`. */
export function parseWhere(output: string, cwd: string): WhereHit[] {
	const hits: WhereHit[] = []
	for (const raw of output.split(/\r?\n/)) {
		const match = /^(.+?\.(?:v|vsh|vv)):(\d+):\s?(.*)$/.exec(raw.trim())
		if (!match) continue
		hits.push({
			file: path.resolve(cwd, match[1] as string),
			line: Math.max(0, Number(match[2]) - 1),
			text: (match[3] as string).trim(),
		})
	}
	return hits
}

/** Build to C only: `-o x.c` stops before the C compiler. */
export function generatedCArgs(target: string, output: string): string[] {
	return ["-o", output, target]
}

/** The names C may give a V function. Functions of `main` keep their bare
 * name (`fib`), methods are `Type__method`; other modules prefix both with
 * `module__`. Older compilers wrote `main__` too, so it is tried. */
export function cNameCandidates(module: string, name: string, receiver?: string): string[] {
	// `fn main` becomes the C entry point itself: `wmain` on Windows.
	if (module === "main" && name === "main" && !receiver) return ["main__main", "wmain", "main"]
	const bare = receiver ? [`${receiver}__${name}`, `${receiver}_${name}`] : [name]
	if (module === "main") return [...bare, ...bare.map((candidate) => `main__${candidate}`)]
	return bare.map((candidate) => `${module.replace(/\./g, "__")}__${candidate}`)
}

/** The line where generated C defines one of `names` (not a prototype). */
export function findCDefinition(cText: string, names: readonly string[]): number | undefined {
	const lines = cText.split("\n")
	for (const name of names) {
		const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
		const definition = new RegExp(`^[A-Za-z_][\\w\\s\\*]*\\b${escaped}\\(.*\\)\\s*\\{\\s*$`)
		const index = lines.findIndex((line) => definition.test(line.replace(/\r$/, "")))
		if (index >= 0) return index
	}
	return undefined
}

/** `-profile` then run: the profile is written when the program exits. */
export function profileArgs(
	target: string,
	output: string,
	programArgs: readonly string[] = [],
): string[] {
	return ["-profile", output, "run", target, ...programArgs]
}

/** Build with the time of each compiler stage, into a throwaway executable. */
export function timingsArgs(target: string, output: string): string[] {
	return ["-show-timings", "-o", output, target]
}

/** `v repeat`: run each command `runs` times and compare them. */
export function repeatArgs(commands: readonly string[], runs = 10): string[] {
	return ["repeat", "-r", String(runs), ...commands]
}

/** `v reduce file.v -m 'message'`: the smallest program with the same error. */
export function reduceArgs(file: string, message?: string): string[] {
	return ["reduce", file, ...(message ? ["-m", message] : []), "-w"]
}

/** `v bug file.v`: V's own bug report. It asks what you expected, then opens
 * the prefilled issue in the browser; nothing is sent without you. */
export function bugArgs(file: string): string[] {
	return ["bug", file]
}

/** `v bin2v`: files as a V module of byte arrays. */
export function bin2vArgs(files: readonly string[], module: string, output: string): string[] {
	return ["bin2v", "-m", module, "-w", output, ...files]
}

/** `v translate file.c` (c2v; V downloads and builds c2v the first time). */
export function translateArgs(file: string): string[] {
	return ["translate", file]
}

/** The playground with `code` in it. The code travels in the URL and the
 * playground decodes it in the browser: VDev sends nothing to its server. */
export function playgroundUrl(code: string): string {
	const base64 = Buffer.from(code, "utf8").toString("base64")
	return `https://play.vlang.io/?base64=${encodeURIComponent(base64)}`
}

/** `v skills list` output: the catalog, and which skills are installed here. */
export interface SkillEntry {
	name: string
	description: string
	installed: boolean
}

/** Reads `v skills list`: a skill's name at the start of a line, then
 * indented lines with its description, its files and `status: ...`. */
export function parseSkills(output: string): SkillEntry[] {
	const skills: SkillEntry[] = []
	let current: SkillEntry | undefined
	for (const raw of output.split(/\r?\n/)) {
		if (!raw.trim()) continue
		if (!/^\s/.test(raw)) {
			const name = /^([a-z][\w-]*)\s*$/.exec(raw)?.[1]
			current = name ? { name, description: "", installed: false } : undefined
			if (current) skills.push(current)
			continue
		}
		if (!current) continue
		const text = raw.trim()
		const status = /^status:\s*(.*)$/.exec(text)
		if (status) current.installed = !/\bnot\b/.test(status[1] as string)
		else if (!current.description) current.description = text
	}
	return skills
}
