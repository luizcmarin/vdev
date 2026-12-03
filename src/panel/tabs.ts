// The tabs of the side panel. No `vscode` here.

export type TabId = "project" | "tools" | "vrepo"

export interface Tab {
	id: TabId
	label: string
	/** Shown while the tab has no actions. */
	empty: string
}

export interface PanelContext {
	/** A workspace folder is a checkout of vlang/v itself. */
	vRepository: boolean
}

/** The tabs to show, in order. The V Repo tab exists only inside a V checkout. */
export function panelTabs(context: PanelContext): Tab[] {
	const tabs: Tab[] = [
		{ id: "project", label: "Project", empty: "Open a V project to run, build and test it." },
		{ id: "tools", label: "Tools", empty: "Open a folder to use the tools." },
	]
	if (context.vRepository) {
		tabs.push({
			id: "vrepo",
			label: "V Repo",
			empty: "Compiler builds and the test suites arrive here.",
		})
	}
	return tabs
}

/** The tab to open: the remembered one if it still exists, else the first. */
export function initialTab(tabs: readonly Tab[], remembered: string | undefined): TabId {
	return tabs.find((tab) => tab.id === remembered)?.id ?? tabs[0]?.id ?? "project"
}

/** A button of the panel. A built-in one runs a VS Code command; one of
 * yours (`vdev.actions`) runs a shell command, opens a URL or opens a file. */
export interface PanelAction {
	id: string
	tab: TabId
	/** The group of buttons it sits in, e.g. `Toolchain`. */
	section: string
	label: string
	tooltip: string
	/** A VS Code command (built-in buttons). */
	command?: string
	/** A shell command, run in a terminal of its own at the workspace root. */
	run?: string
	/** A URL, opened in the browser. */
	open?: string
	/** A file, relative to the workspace root, opened in the editor. */
	file?: string
	/** Shown only when this setting (under `vdev.`) is on. */
	when?: string
}

const tabLabels: Record<TabId, string> = { project: "Project", tools: "Tools", vrepo: "V Repo" }

/** How `vdev.hiddenActions` names a button: `Tab: Label`. */
export function actionKey(action: Pick<PanelAction, "tab" | "label">): string {
	return `${tabLabels[action.tab]}: ${action.label}`
}

/** The built-in buttons. Run, Build, Test and Watch use the build profile
 * chosen above them; each button runs in its own terminal. */
export const builtinActions: readonly PanelAction[] = [
	...[
		["run", "Run", "vdev.run", "v run: the program of the active file, or the project"],
		[
			"debug",
			"Debug",
			"vdev.debugMain",
			"Build with -g and debug the program of the active file",
		],
		["build", "Build", "vdev.build", "v: build the program of the active file, or the project"],
		["test", "Test", "vdev.test", "v test .: every _test.v of the project"],
		["watch", "Watch", "vdev.watch", "v watch run: run again on every save"],
		["check", "Check", "vdev.check", "v -check .: report errors without building"],
		["vet", "Vet", "vdev.vet", "v vet .: style and correctness hints"],
		["fmt", "Format", "vdev.format", "v fmt -w .: format every file of the project"],
	].map(([id, label, command, tooltip]): PanelAction => ({
		id: id as string,
		tab: "project",
		section: "Commands",
		label: label as string,
		command: command as string,
		tooltip: tooltip as string,
	})),
	{
		id: "rebuildV",
		tab: "tools",
		section: "Toolchain",
		label: "Rebuild V",
		command: "vdev.rebuildV",
		tooltip: "v self: rebuild the compiler from the V checkout it lives in",
	},
	{
		id: "updateV",
		tab: "tools",
		section: "Toolchain",
		label: "Update V",
		command: "vdev.updateV",
		tooltip: "v up: pull the latest V from vlang/v and rebuild it",
		when: "tools.allowVUp",
	},
	{
		id: "doctorReport",
		tab: "tools",
		section: "Toolchain",
		label: "V Doctor",
		command: "vdev.doctorReport",
		tooltip: "v doctor: the full report, to paste in an issue",
	},
	{
		id: "installModule",
		tab: "tools",
		section: "Modules",
		label: "Install...",
		command: "vdev.modules.install",
		tooltip: "v install: a module by name or git URL",
	},
	{
		id: "searchModules",
		tab: "tools",
		section: "Modules",
		label: "Search...",
		command: "vdev.modules.search",
		tooltip: "v search: modules on vpm.vlang.io",
	},
	{
		id: "outdatedModules",
		tab: "tools",
		section: "Modules",
		label: "Outdated",
		command: "vdev.modules.outdated",
		tooltip: "v outdated: installed modules with updates",
	},
	{
		id: "upgradeModules",
		tab: "tools",
		section: "Modules",
		label: "Upgrade All",
		command: "vdev.modules.upgrade",
		tooltip: "v upgrade: update every outdated module",
	},
	...(
		[
			[
				"Create",
				"newProject",
				"New Project...",
				"vdev.newProject",
				"v new: a program, library, web app or gg window in a new folder",
			],
			[
				"Create",
				"initProject",
				"Init Here...",
				"vdev.initProject",
				"v init: make this folder a V project (v.mod, main.v, git)",
			],
			[
				"Create",
				"scratch",
				"Scratch File",
				"vdev.scratch",
				"A V file outside the project, kept between sessions, to try things",
			],
			[
				"Explore",
				"moduleDocs",
				"Module Docs",
				"vdev.docs.module",
				"v doc: the docs of the active file's module, or of any module, in the Markdown preview",
			],
			[
				"Explore",
				"vlibDocs",
				"Library Docs",
				"vdev.docs.vlib",
				"v doc vlib: the whole V library as HTML, offline, in the browser",
			],
			[
				"Explore",
				"where",
				"Find Symbol...",
				"vdev.where",
				"v where: where a function, method, struct... is declared, here or in the V library",
			],
			[
				"Explore",
				"repl",
				"REPL",
				"vdev.repl.open",
				"v repl in a terminal; Send to V REPL sends the selection",
			],
			[
				"Explore",
				"generatedC",
				"Generated C",
				"vdev.viewGeneratedC",
				"The C that V makes of the active program, at the function under the cursor",
			],
			[
				"Measure",
				"profile",
				"Profile",
				"vdev.profile",
				"v -profile run: then the table of the functions that took the time",
			],
			[
				"Measure",
				"timings",
				"Compile Timings",
				"vdev.compileTimings",
				"v -show-timings: how long each stage of the compiler takes",
			],
			[
				"Measure",
				"compare",
				"Compare...",
				"vdev.compareCommands",
				"v repeat: run two commands several times and compare their times",
			],
			[
				"Convert",
				"jsonToStruct",
				"JSON to Struct",
				"vdev.jsonToStruct",
				"V structs for the JSON selected, open or copied, ready for json2.decode",
			],
			[
				"Convert",
				"bin2v",
				"Embed Files...",
				"vdev.bin2v",
				"v bin2v: files as a V module of byte arrays",
			],
			[
				"Convert",
				"translateC",
				"C to V...",
				"vdev.translateC",
				"v translate: a C file to V, with c2v",
			],
			[
				"Report",
				"reduce",
				"Reduce...",
				"vdev.reduce",
				"v reduce: the smallest program that still gives the same compiler error",
			],
			[
				"Report",
				"bugReport",
				"Bug Report",
				"vdev.bugReport",
				"v bug: V's report for vlang/v with the active file; it asks before opening the browser",
			],
			[
				"Report",
				"playground",
				"Playground",
				"vdev.sharePlayground",
				"Open play.vlang.io with the active file or the selection",
			],
			[
				"Agents",
				"skills",
				"Agent Skills...",
				"vdev.agentSkills",
				"v skills: add the skills V bundles for coding agents to this project",
			],
		] as const
	).map(([section, id, label, command, tooltip]): PanelAction => ({
		id,
		tab: "tools",
		section,
		label,
		command,
		tooltip,
	})),
]

/** The Project tab's buttons, in order. */
export const projectActions: readonly PanelAction[] = builtinActions.filter(
	(action) => action.tab === "project",
)

/** Reads `vdev.actions`. Entries that are not usable are skipped and reported. */
export function userActions(configured: unknown): { actions: PanelAction[]; problems: string[] } {
	const actions: PanelAction[] = []
	const problems: string[] = []
	for (const [index, raw] of (Array.isArray(configured) ? configured : []).entries()) {
		const where = `vdev.actions[${index}]`
		if (typeof raw !== "object" || raw === null) {
			problems.push(`${where} is not an object.`)
			continue
		}
		const entry = raw as Record<string, unknown>
		const text = (key: string) =>
			typeof entry[key] === "string" && (entry[key] as string).trim()
				? (entry[key] as string).trim()
				: undefined
		const label = text("label")
		if (!label) {
			problems.push(`${where} has no label.`)
			continue
		}
		const tabName = (text("tab") ?? "Project").toLowerCase()
		const tab = (Object.keys(tabLabels) as TabId[]).find(
			(id) => id === tabName || tabLabels[id].toLowerCase() === tabName,
		)
		if (!tab) {
			problems.push(`${where}: unknown tab "${text("tab")}".`)
			continue
		}
		const run = text("run")
		const open = text("open")
		const file = text("file")
		const targets = [run, open, file].filter(Boolean).length
		if (targets !== 1) {
			problems.push(`${where} ("${label}") needs exactly one of run, open or file.`)
			continue
		}
		const action: PanelAction = {
			id: `user:${index}`,
			tab,
			section: "Yours",
			label,
			tooltip: text("tooltip") ?? run ?? open ?? file ?? label,
		}
		if (run) action.run = run
		if (open) action.open = open
		if (file) action.file = file
		actions.push(action)
	}
	return { actions, problems }
}

/** The buttons to show: the built-in ones, then yours (`vdev.actions` adds,
 * it never replaces), less the hidden ones (`vdev.hiddenActions`, by
 * `Tab: Label`) and the ones whose setting is off. */
export function visibleActions(
	user: readonly PanelAction[],
	hidden: readonly string[],
	enabled: (setting: string) => boolean = () => false,
): PanelAction[] {
	const hide = new Set(hidden.map((key) => key.trim().toLowerCase()))
	return [...builtinActions, ...user].filter(
		(action) =>
			!hide.has(actionKey(action).toLowerCase()) && (!action.when || enabled(action.when)),
	)
}

/** The action to mark as last used: the remembered one if it still exists. */
export function lastAction(
	actions: readonly PanelAction[],
	remembered: string | undefined,
): string | undefined {
	return actions.find((action) => action.id === remembered)?.id
}
