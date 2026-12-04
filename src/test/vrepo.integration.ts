import * as assert from "node:assert/strict"
import * as path from "node:path"
import * as vscode from "vscode"
import type { VDevApi } from "../extension"
import { taskEnded } from "../run/vtasks"

/** The V Repo tab in a real VS Code opened on a checkout of vlang/v, driven
 * by `npm run test:vrepo`. Only read-only commands run. */

function step(name: string): void {
	console.log(`  ✔ ${name}`)
}

async function waitFor<T>(get: () => T | undefined, label: string, timeout = 60_000): Promise<T> {
	const deadline = Date.now() + timeout
	while (Date.now() < deadline) {
		const value = get()
		if (value !== undefined) return value
		await new Promise((resolve) => setTimeout(resolve, 250))
	}
	throw new Error(`Timed out waiting for ${label}`)
}

export async function run(): Promise<void> {
	const extension = vscode.extensions.getExtension<VDevApi>("luizcmarin.v-dev")
	assert.ok(extension, "VDev is installed")
	const api = await extension.activate()
	const root = process.env.TEST_WORKSPACE as string

	const repo = api.repo
	assert.equal(repo.folder?.uri.fsPath.toLowerCase(), root.toLowerCase())
	await repo.refresh()
	assert.ok(repo.hook, "the fmt hook state is read")
	step(`sees the checkout (fmt hook: ${repo.hook})`)
	if (repo.upstream) {
		step(`finds ${repo.upstream.remote}: ${repo.upstream.text ?? "not fetched yet"}`)
	} else {
		step("no remote for vlang/v in this checkout")
	}

	const ids = api.panel.actions().map((action) => action.id)
	for (const id of ["repoSelf", "repoTestSelf", "repoCheckMd", "repoMissingDocs", "repoBisect"]) {
		assert.ok(ids.includes(id), `the V Repo tab has ${id}`)
	}
	await vscode.commands.executeCommand("vdev.panel.focus")
	await api.panel.showTab("vrepo")
	step("shows the V Repo tab and its buttons")

	// Missing Docs: the active file's folder; the findings go to Problems.
	const osFile = vscode.Uri.file(path.join(root, "vlib", "os", "os.v"))
	await vscode.window.showTextDocument(osFile)
	const missdoc = await repo.check("missingDocs")
	assert.ok(missdoc, "missdoc started")
	assert.equal(missdoc.task.name, "v missdoc vlib/os")
	assert.equal(await taskEnded(missdoc), 0)
	const missing = await waitFor(() => {
		const found = vscode.languages
			.getDiagnostics()
			.flatMap(([uri, list]) => list.map((diagnostic) => ({ uri, diagnostic })))
			.filter(({ diagnostic }) => diagnostic.source === "missdoc")
		return found.length ? found : undefined
	}, "missdoc findings in Problems")
	assert.ok(
		missing.every(({ uri }) =>
			uri.fsPath.toLowerCase().startsWith(path.join(root, "vlib", "os").toLowerCase()),
		),
	)
	assert.match(missing[0]?.diagnostic.message ?? "", /fn /)
	step(`Missing Docs puts ${missing.length} functions of vlib/os in Problems`)

	// Markdown Check on the active .md file.
	const md = vscode.Uri.file(path.join(root, "vlib", "bitfield", "README.md"))
	await vscode.window.showTextDocument(md)
	const checkMd = await repo.check("checkMd")
	assert.ok(checkMd)
	assert.equal(checkMd.task.name, "v check-md vlib/bitfield/README.md")
	assert.equal(await taskEnded(checkMd), 0)
	step("Markdown Check runs on the active .md file")
}
