import * as assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import { describe, it } from "node:test"
import {
	actionIcon,
	actionKey,
	builtinActions,
	initialTab,
	lastAction,
	panelTabs,
	projectActions,
	userActions,
	visibleActions,
} from "./tabs"

describe("panelTabs", () => {
	it("shows Actions and Environment in any V project", () => {
		assert.deepEqual(
			panelTabs({ vRepository: false }).map((tab) => tab.id),
			["actions", "environment"],
		)
	})

	it("adds V Repo inside a checkout of the compiler", () => {
		assert.deepEqual(
			panelTabs({ vRepository: true }).map((tab) => tab.id),
			["actions", "environment", "vrepo"],
		)
	})
})

describe("initialTab", () => {
	const tabs = panelTabs({ vRepository: false })

	it("reopens the remembered tab", () => {
		assert.equal(initialTab(tabs, "environment"), "environment")
	})

	it("falls back to the first tab when the remembered one is gone", () => {
		assert.equal(initialTab(tabs, "vrepo"), "actions")
		assert.equal(initialTab(tabs, "tools"), "actions")
		assert.equal(initialTab(tabs, undefined), "actions")
	})
})

describe("builtinActions", () => {
	it("has unique ids, each running a VDev command", () => {
		const ids = builtinActions.map((action) => action.id)
		assert.equal(new Set(ids).size, ids.length)
		assert.ok(builtinActions.every((action) => action.command?.startsWith("vdev.")))
	})

	it("puts every button but V Repo's in Actions, Run first", () => {
		assert.deepEqual(
			projectActions.slice(0, 9).map((action) => action.label),
			["Run", "Debug", "Build", "Test", "Watch", "Check", "Vet", "Format", "Duplicates"],
		)
		assert.ok(projectActions.some((action) => action.id === "rebuildV"))
		assert.ok(builtinActions.every((action) => action.tab !== "environment"))
	})

	it("gives every button an icon that ships in media/icons", () => {
		const user = userActions([
			{ label: "Serve", run: "v run ." },
			{ label: "Site", open: "https://vlang.io" },
			{ label: "Notes", file: "NOTES.md" },
		]).actions
		const icons = [...builtinActions, ...user].map(actionIcon)
		assert.deepEqual(icons.slice(-3), ["bolt", "external-link", "file"])
		for (const icon of icons) {
			const file = path.resolve("media", "icons", `${icon}.svg`)
			assert.ok(fs.existsSync(file), `media/icons/${icon}.svg`)
		}
		const own = builtinActions.map(actionIcon)
		assert.ok(!own.includes("file"), "a built-in button without its own icon")
	})

	it("marks only an action that still exists", () => {
		assert.equal(lastAction(projectActions, "test"), "test")
		assert.equal(lastAction(projectActions, "gone"), undefined)
	})
})

describe("userActions", () => {
	it("reads run, open and file buttons, Actions by default", () => {
		const { actions, problems } = userActions([
			{ label: "Serve", run: "v run . --port 8080" },
			{ tab: "Tools", label: "Docs", open: "https://docs.vlang.io" },
			{ tab: "tools", label: "Notes", file: "NOTES.md", tooltip: "My notes" },
		])
		assert.deepEqual(problems, [])
		assert.deepEqual(
			actions.map((action) => [action.id, action.tab, action.section, action.label]),
			[
				["user:0", "actions", "Yours", "Serve"],
				["user:1", "actions", "Yours", "Docs"],
				["user:2", "actions", "Yours", "Notes"],
			],
		)
		assert.equal(actions[0]?.run, "v run . --port 8080")
		assert.equal(actions[0]?.tooltip, "v run . --port 8080")
		assert.equal(actions[2]?.tooltip, "My notes")
	})

	it("skips and reports entries it cannot use", () => {
		const { actions, problems } = userActions([
			"Serve",
			{ run: "v run ." },
			{ label: "Both", run: "a", open: "b" },
			{ label: "Nothing" },
			{ label: "Where", tab: "Elsewhere", run: "x" },
		])
		assert.equal(actions.length, 0)
		assert.equal(problems.length, 5)
		assert.match(problems[2] as string, /exactly one of run, open or file/)
		assert.match(problems[4] as string, /unknown tab "Elsewhere"/)
	})

	it("reads nothing from a setting that is not a list", () => {
		assert.deepEqual(userActions({ label: "x" }), { actions: [], problems: [] })
	})
})

describe("visibleActions", () => {
	const ids = (list: { id: string }[]) => list.map((action) => action.id)

	it("adds yours after the built-in ones, never replacing them", () => {
		const { actions } = userActions([{ label: "Run", run: "v run ." }])
		const visible = visibleActions(actions, [])
		assert.ok(ids(visible).includes("run"))
		assert.equal(ids(visible).at(-1), "user:0")
	})

	it("hides by Tab: Label, in any case, old tab names too", () => {
		const visible = visibleActions([], ["Project: Watch", "tools: v doctor", "Actions: Vet"])
		assert.ok(!ids(visible).includes("watch"))
		assert.ok(!ids(visible).includes("doctorReport"))
		assert.ok(!ids(visible).includes("vet"))
		assert.ok(ids(visible).includes("run"))
	})

	it("shows Update V only when its setting is on", () => {
		assert.ok(!ids(visibleActions([], [])).includes("updateV"))
		const on = visibleActions([], [], (setting) => setting === "tools.allowVUp")
		assert.ok(ids(on).includes("updateV"))
	})

	it("names buttons by tab and label", () => {
		assert.equal(actionKey({ tab: "actions", label: "Rebuild V" }), "Actions: Rebuild V")
	})
})
