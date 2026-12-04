// The tabs of the side panel. No `vscode` here.

export type TabId = "actions" | "environment" | "vrepo"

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
		{ id: "actions", label: "Actions", empty: "Open a V project to run, build and test it." },
		{ id: "environment", label: "Environment", empty: "Open a folder to check the toolchain." },
	]
	if (context.vRepository) {
		tabs.push({
			id: "vrepo",
			label: "V Repo",
			empty: "Open the checkout of vlang/v to rebuild and test the compiler.",
		})
	}
	return tabs
}

/** The tab to open: the remembered one if it still exists, else the first. */
export function initialTab(tabs: readonly Tab[], remembered: string | undefined): TabId {
	return tabs.find((tab) => tab.id === remembered)?.id ?? tabs[0]?.id ?? "actions"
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

const tabLabels: Record<TabId, string> = {
	actions: "Actions",
	environment: "Environment",
	vrepo: "V Repo",
}

/** Older tab names, still read in `vdev.actions` and `vdev.hiddenActions`. */
const legacyTabs: Record<string, TabId> = { project: "actions", tools: "actions" }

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
		tab: "actions",
		section: "Commands",
		label: label as string,
		command: command as string,
		tooltip: tooltip as string,
	})),
	{
		id: "duplicates",
		tab: "actions",
		section: "Analyze",
		label: "Duplicates",
		command: "vdev.duplicates",
		tooltip:
			"Functions that look alike across the project, grouped, in a report. Only suggestions: no file changes",
	},
	{
		id: "rebuildV",
		tab: "actions",
		section: "Toolchain",
		label: "Rebuild V",
		command: "vdev.rebuildV",
		tooltip: "v self: rebuild the compiler from the V checkout it lives in",
	},
	{
		id: "updateV",
		tab: "actions",
		section: "Toolchain",
		label: "Update V",
		command: "vdev.updateV",
		tooltip: "v up: pull the latest V from vlang/v and rebuild it",
		when: "tools.allowVUp",
	},
	{
		id: "doctorReport",
		tab: "actions",
		section: "Toolchain",
		label: "V Doctor",
		command: "vdev.doctorReport",
		tooltip: "v doctor: the full report, to paste in an issue",
	},
	{
		id: "installModule",
		tab: "actions",
		section: "Modules",
		label: "Install...",
		command: "vdev.modules.install",
		tooltip: "v install: a module by name or git URL",
	},
	{
		id: "searchModules",
		tab: "actions",
		section: "Modules",
		label: "Search...",
		command: "vdev.modules.search",
		tooltip: "v search: modules on vpm.vlang.io",
	},
	{
		id: "outdatedModules",
		tab: "actions",
		section: "Modules",
		label: "Outdated",
		command: "vdev.modules.outdated",
		tooltip: "v outdated: installed modules with updates",
	},
	{
		id: "upgradeModules",
		tab: "actions",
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
		tab: "actions",
		section,
		label,
		command,
		tooltip,
	})),
	{
		id: "vectorize",
		tab: "actions",
		section: "Convert",
		label: "Image to SVG...",
		command: "vdev.vectorize",
		tooltip: "Trace a PNG, JPEG, WebP or GIF into an SVG with a transparent background",
		when: "vectorize.enabled",
	},
	...(
		[
			[
				"Compiler",
				"repoSelf",
				"Rebuild",
				"vdev.vrepo.self",
				"v self: rebuild this checkout's compiler with itself",
			],
			[
				"Compiler",
				"repoTestSelf",
				"Test Compiler",
				"vdev.vrepo.testSelf",
				"v test-self: the tests of the compiler and the V library",
			],
			[
				"Compiler",
				"repoTestAll",
				"Full Suite",
				"vdev.vrepo.testAll",
				"v test-all: the long list of checks CI runs for V itself",
			],
			[
				"Compiler",
				"repoBuildTools",
				"Build Tools",
				"vdev.vrepo.buildTools",
				"v build-tools: compile every tool in cmd/tools",
			],
			[
				"Compiler",
				"repoBuildExamples",
				"Build Examples",
				"vdev.vrepo.buildExamples",
				"v build-examples: compile every program in examples/",
			],
			[
				"Checks",
				"repoCleanCode",
				"Clean Code",
				"vdev.vrepo.cleanCode",
				"v test-cleancode: vet and fmt checks over the files CI checks",
			],
			[
				"Checks",
				"repoTestFmt",
				"Format Check",
				"vdev.vrepo.testFmt",
				"v test-fmt: every .v file of the checkout is formatted",
			],
			[
				"Checks",
				"repoCheckMd",
				"Markdown Check",
				"vdev.vrepo.checkMd",
				"v check-md: the active .md file, or the whole checkout; errors go to Problems",
			],
			[
				"Checks",
				"repoVetVlib",
				"Vet vlib",
				"vdev.vrepo.vetVlib",
				"v vet vlib: hints over the V library, in Problems",
			],
			[
				"Checks",
				"repoMissingDocs",
				"Missing Docs",
				"vdev.vrepo.missingDocs",
				"v missdoc: pub functions without a doc comment, in the active file's folder (or vlib), in Problems",
			],
			[
				"Git",
				"repoFetch",
				"Fetch Upstream",
				"vdev.vrepo.fetchUpstream",
				"git fetch from vlang/v. Nothing is merged or pushed",
			],
			[
				"Git",
				"repoHook",
				"Fmt Hook",
				"vdev.vrepo.fmtHook",
				"v git-fmt-hook: install, update or remove the pre-commit hook that formats .v files",
			],
			[
				"Git",
				"repoBisect",
				"Bisect...",
				"vdev.vrepo.bisect",
				"Find the commit that broke a check: oldv builds the V of each commit, the panel halves the range",
			],
		] as const
	).map(([section, id, label, command, tooltip]): PanelAction => ({
		id,
		tab: "vrepo",
		section,
		label,
		command,
		tooltip,
	})),
]

/** The icon of each built-in button: a file of `media/icons/` (Tabler
 * Icons, filled), without `.svg`. */
const builtinIcons: Record<string, string> = {
	run: "player-play",
	debug: "bug",
	build: "assembly",
	test: "flask",
	watch: "eye",
	check: "circle-check",
	vet: "zoom-check",
	fmt: "writing",
	duplicates: "copy",
	rebuildV: "settings",
	updateV: "arrow-up-circle",
	doctorReport: "medical-cross",
	installModule: "download",
	searchModules: "search",
	outdatedModules: "clock",
	upgradeModules: "arrow-big-up-lines",
	newProject: "square-rounded-plus",
	initProject: "folder",
	scratch: "pencil",
	moduleDocs: "book",
	vlibDocs: "library",
	where: "map-pin",
	repl: "keyboard",
	generatedC: "file-code",
	profile: "gauge",
	timings: "hourglass",
	compare: "scale",
	jsonToStruct: "transform",
	bin2v: "file-digit",
	translateC: "replace",
	reduce: "filter",
	bugReport: "message-report",
	playground: "send",
	skills: "sparkles",
	vectorize: "photo",
	repoSelf: "automatic-gearbox",
	repoTestSelf: "test-pipe-2",
	repoTestAll: "flask-2",
	repoBuildTools: "stack-2",
	repoBuildExamples: "layout-grid",
	repoCleanCode: "shield-check",
	repoTestFmt: "square-check",
	repoCheckMd: "file-text",
	repoVetVlib: "zoom-scan",
	repoMissingDocs: "file-unknown",
	repoFetch: "circle-arrow-down",
	repoHook: "link",
	repoBisect: "binary-tree",
}

/** The icon of a button: its own for a built-in one; for one of yours, by
 * what it does (run, open a URL, open a file). */
export function actionIcon(action: PanelAction): string {
	const own = builtinIcons[action.id]
	if (own) return own
	if (action.run) return "bolt"
	if (action.open) return "external-link"
	return "file"
}

/** The Actions tab's buttons, in order. */
export const projectActions: readonly PanelAction[] = builtinActions.filter(
	(action) => action.tab === "actions",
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
		const tabName = (text("tab") ?? "Actions").toLowerCase()
		const tab =
			legacyTabs[tabName] ??
			(Object.keys(tabLabels) as TabId[]).find(
				(id) =>
					id !== "environment" &&
					(id === tabName || tabLabels[id].toLowerCase() === tabName),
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
	const hide = new Set(hidden.map((key) => hiddenKey(key)))
	return [...builtinActions, ...user].filter(
		(action) =>
			!hide.has(hiddenKey(actionKey(action))) && (!action.when || enabled(action.when)),
	)
}

/** A `Tab: Label` key, lower case, with an older tab name read as today's. */
function hiddenKey(key: string): string {
	const text = key.trim().toLowerCase()
	const colon = text.indexOf(":")
	if (colon < 0) return text
	const tab = text.slice(0, colon).trim()
	const label = text.slice(colon + 1).trim()
	const id = legacyTabs[tab]
	return `${id ? tabLabels[id].toLowerCase() : tab}: ${label}`
}

/** The action to mark as last used: the remembered one if it still exists. */
export function lastAction(
	actions: readonly PanelAction[],
	remembered: string | undefined,
): string | undefined {
	return actions.find((action) => action.id === remembered)?.id
}
