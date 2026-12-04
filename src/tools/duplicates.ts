import * as fs from "node:fs"
import * as path from "node:path"
import * as vscode from "vscode"
import {
	type Decision,
	duplicatesReport,
	extractFunctions,
	findDuplicates,
	parseDecisions,
	skippedFile,
	type VFunction,
} from "../core/duplicates"
import { listVFiles } from "../core/projectFiles"

/** Where a project keeps what its reader decided, relative to its root. */
const decisionsFile = ".vdev/duplicates.json"

/** A link from the report, in `dir`, to a line of `file`. The Markdown preview
 * opens only relative links in the editor (`#L12` goes to the line): a
 * `file:` URI goes to the system, which opens nothing. Another drive has no
 * relative path, so it gets the URI. */
function reportLink(dir: string, file: string, line: number): string {
	const relative = path.relative(dir, file)
	const target = path.isAbsolute(relative)
		? vscode.Uri.file(file).toString()
		: encodeURI(relative.split(path.sep).join("/")).replace(/#/g, "%23")
	return `${target}#L${line}`
}

const pause = () => new Promise<void>((resolve) => setImmediate(resolve))

/** Duplicates: the alike functions of the project, in a Markdown report. */
export function registerDuplicates(context: vscode.ExtensionContext): vscode.Disposable {
	return vscode.commands.registerCommand("vdev.duplicates", () => duplicates(context))
}

async function duplicates(context: vscode.ExtensionContext): Promise<string | undefined> {
	const active = vscode.window.activeTextEditor?.document.uri
	const folder =
		(active && vscode.workspace.getWorkspaceFolder(active)) ??
		vscode.workspace.workspaceFolders?.[0]
	if (!folder) {
		void vscode.window.showInformationMessage("Open a V project to look for duplicates.")
		return undefined
	}
	const root = folder.uri.fsPath
	return vscode.window.withProgress(
		{
			location: vscode.ProgressLocation.Notification,
			title: "Duplicates",
			cancellable: true,
		},
		async (progress, token) => {
			const started = Date.now()
			const dir = path.join(context.globalStorageUri.fsPath, "duplicates")
			progress.report({ message: "reading the functions..." })
			const files = listVFiles(root, 50_000)
			const functions: VFunction[] = []
			let read = 0
			for (const [index, file] of files.entries()) {
				if (token.isCancellationRequested) return undefined
				let source: string
				try {
					source = await fs.promises.readFile(file, "utf8")
				} catch {
					continue
				}
				const relative = path.relative(root, file).split(path.sep).join("/")
				if (skippedFile(relative, source)) continue
				read += 1
				functions.push(...extractFunctions(file, source))
				if (index % 50 === 49) await pause()
			}
			progress.report({ message: `comparing ${functions.length} functions...` })
			let result: Awaited<ReturnType<typeof findDuplicates>>
			try {
				result = await findDuplicates(functions, {
					pause: async () => {
						await pause()
						if (token.isCancellationRequested) throw new vscode.CancellationError()
					},
				})
			} catch (error) {
				if (error instanceof vscode.CancellationError) return undefined
				throw error
			}

			let decisions: Decision[] = []
			let problems: string[] = []
			const decisionsPath = path.join(root, ...decisionsFile.split("/"))
			if (fs.existsSync(decisionsPath)) {
				;({ decisions, problems } = parseDecisions(fs.readFileSync(decisionsPath, "utf8")))
			}
			const report = duplicatesReport(result, {
				root,
				files: read,
				seconds: (Date.now() - started) / 1000,
				decisions,
				decisionsFile,
				decisionProblems: problems,
				link: (file, line) => reportLink(dir, file, line),
			})
			fs.mkdirSync(dir, { recursive: true })
			const output = path.join(dir, `${folder.name.replace(/[^\w.-]/g, "_")}.md`)
			fs.writeFileSync(output, report)
			fs.writeFileSync(
				output.replace(/\.md$/, ".json"),
				JSON.stringify(
					result.groups.map((group) => ({
						id: group.id,
						kind: group.kind,
						lines: group.lines,
						structure: group.structure,
						names: group.names,
						movable: group.movable,
						places: group.members.map((fn) => ({
							file: path.relative(root, fn.file).split(path.sep).join("/"),
							line: fn.line + 1,
							name: fn.name,
							lines: fn.lines,
						})),
					})),
					null,
					"\t",
				),
			)
			await vscode.commands.executeCommand("markdown.showPreview", vscode.Uri.file(output))
			return output
		},
	)
}
