import * as assert from "node:assert/strict"
import { describe, it } from "node:test"
import {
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
	it("shows Project and Tools in any V project", () => {
		assert.deepEqual(
			panelTabs({ vRepository: false }).map((tab) => tab.id),
			["project", "tools"],
		)
	})

	it("adds V Repo inside a checkout of the compiler", () => {
		assert.deepEqual(
			panelTabs({ vRepository: true }).map((tab) => tab.id),
			["project", "tools", "vrepo"],
		)
	})
})

describe("initialTab", () => {
	const tabs = panelTabs({ vRepository: false })

	it("reopens the remembered tab", () => {
		assert.equal(initialTab(tabs, "tools"), "tools")
	})

	it("falls back to the first tab when the remembered one is gone", () => {
		assert.equal(initialTab(tabs, "vrepo"), "project")
		assert.equal(initialTab(tabs, undefined), "project")
	})
})

describe("builtinActions", () => {
	it("has unique ids, each running a VDev command", () => {
		const ids = builtinActions.map((action) => action.id)
		assert.equal(new Set(ids).size, ids.length)
		assert.ok(builtinActions.every((action) => action.command?.startsWith("vdev.")))
	})

	it("keeps the Project buttons in their order", () => {
		assert.deepEqual(
			projectActions.map((action) => action.label),
			["Run", "Debug", "Build", "Test", "Watch", "Check", "Vet", "Format"],
		)
	})

	it("marks only an action that still exists", () => {
		assert.equal(lastAction(projectActions, "test"), "test")
		assert.equal(lastAction(projectActions, "gone"), undefined)
	})
})

describe("userActions", () => {
	it("reads run, open and file buttons, Project by default", () => {
		const { actions, problems } = userActions([
			{ label: "Serve", run: "v run . --port 8080" },
			{ tab: "Tools", label: "Docs", open: "https://docs.vlang.io" },
			{ tab: "tools", label: "Notes", file: "NOTES.md", tooltip: "My notes" },
		])
		assert.deepEqual(problems, [])
		assert.deepEqual(
			actions.map((action) => [action.id, action.tab, action.section, action.label]),
			[
				["user:0", "project", "Yours", "Serve"],
				["user:1", "tools", "Yours", "Docs"],
				["user:2", "tools", "Yours", "Notes"],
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

	it("hides by Tab: Label, in any case", () => {
		const visible = visibleActions([], ["Project: Watch", "tools: v doctor"])
		assert.ok(!ids(visible).includes("watch"))
		assert.ok(!ids(visible).includes("doctorReport"))
		assert.ok(ids(visible).includes("run"))
	})

	it("shows Update V only when its setting is on", () => {
		assert.ok(!ids(visibleActions([], [])).includes("updateV"))
		const on = visibleActions([], [], (setting) => setting === "tools.allowVUp")
		assert.ok(ids(on).includes("updateV"))
	})

	it("names buttons by tab and label", () => {
		assert.equal(actionKey({ tab: "tools", label: "Rebuild V" }), "Tools: Rebuild V")
	})
})
