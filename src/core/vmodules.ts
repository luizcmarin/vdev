/** The modules around a V project: the ones it is made of, the ones VPM
 * installed, and where each dependency of `v.mod` was found. No `vscode` here.
 *
 * Everything is read from disk. `v list` answers the same question as
 * `installedModules`, but takes seconds; a folder listing takes milliseconds.
 */

import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import { skippedDirectories } from "./projectFiles"
import { moduleName } from "./vSource"
import { type Dependency, parseDependency, parseVMod } from "./vmod"

/** Where VPM installs modules: the first folder of `VMODULES`, else `~/.vmodules`. */
export function vmodulesPath(
	env: Record<string, string | undefined> = process.env,
	home = os.homedir(),
	delimiter = path.delimiter,
): string {
	const first = (env.VMODULES ?? "").split(delimiter).find((part) => part.trim() !== "")
	return first ? first.trim() : path.join(home, ".vmodules")
}

export interface InstalledModule {
	/** How it is imported, e.g. `markdown` or `spytheman.vtray`. */
	importPath: string
	dir: string
	version: string
	description: string
}

function entries(dir: string): fs.Dirent[] {
	try {
		return fs.readdirSync(dir, { withFileTypes: true })
	} catch {
		return []
	}
}

function readFile(file: string): string | undefined {
	try {
		return fs.readFileSync(file, "utf8")
	} catch {
		return undefined
	}
}

const isSource = (name: string) => name.endsWith(".v") || name.endsWith(".vsh")

/** The modules in a VPM folder. A folder with a `v.mod` or `.v` files is a
 * module; one without them is an author's folder, with modules inside. */
export function installedModules(root: string): InstalledModule[] {
	const found: InstalledModule[] = []
	const visit = (dir: string, prefix: string, depth: number) => {
		for (const entry of entries(dir)) {
			if (!entry.isDirectory() || entry.name.startsWith(".")) continue
			const full = path.join(dir, entry.name)
			const importPath = prefix ? `${prefix}.${entry.name}` : entry.name
			const inside = entries(full)
			const manifest = inside.some((item) => item.name === "v.mod")
			if (manifest || inside.some((item) => item.isFile() && isSource(item.name))) {
				const vmod = manifest
					? parseVMod(readFile(path.join(full, "v.mod")) ?? "")
					: undefined
				found.push({
					importPath,
					dir: full,
					version: vmod?.version ?? "",
					description: vmod?.description ?? "",
				})
			} else if (depth > 1) {
				visit(full, importPath, depth - 1)
			}
		}
	}
	visit(root, "", 2)
	return found.sort((a, b) => a.importPath.localeCompare(b.importPath))
}

export interface ResolvedDependency extends Dependency {
	/** The folder it was found in; undefined when it is not installed. */
	dir?: string
	/** The version its own `v.mod` declares. */
	installedVersion?: string
}

/** Where each dependency is installed: first the project's own `modules`
 * folder (where `v install --local` puts them), then the VPM folder. */
export function resolveDependencies(
	specs: readonly string[],
	projectRoot: string,
	vmodules: string,
	exists: (dir: string) => boolean = (dir) => fs.existsSync(dir),
	read: (file: string) => string | undefined = readFile,
): ResolvedDependency[] {
	return specs.map((spec) => {
		const dependency = parseDependency(spec)
		for (const base of [path.join(projectRoot, "modules"), vmodules]) {
			for (const parts of dependency.folders) {
				const dir = path.join(base, ...parts)
				if (!exists(dir)) continue
				const vmod = parseVMod(read(path.join(dir, "v.mod")) ?? "")
				return vmod?.version
					? { ...dependency, dir, installedVersion: vmod.version }
					: { ...dependency, dir }
			}
		}
		return dependency
	})
}

export interface LocalModule {
	/** `main`, or the import path from the project root, e.g. `ui.widgets`. */
	name: string
	dir: string
	/** Relative to the project root, with `/`; empty for the root itself. */
	relative: string
	/** The `.v` and `.vsh` files, sorted. */
	files: string[]
}

/** The modules a project is made of: every folder with V files, `depth`
 * levels down. VPM's own `modules` folder and build folders are left out. */
export function localModules(root: string, depth = 4, limit = 500): LocalModule[] {
	const found: LocalModule[] = []
	const visit = (dir: string, relative: string, level: number) => {
		if (found.length >= limit) return
		const list = entries(dir)
		const files = list
			.filter((entry) => entry.isFile() && isSource(entry.name))
			.map((entry) => path.join(dir, entry.name))
			.sort()
		if (files.length > 0) {
			const main = files.find((file) => !file.endsWith("_test.v")) ?? files[0]
			const declared = moduleName(readFile(main as string) ?? "")
			const name =
				declared === "main" || relative === "" ? declared : relative.split("/").join(".")
			found.push({ name, dir, relative, files })
		}
		if (level <= 0) return
		for (const entry of list) {
			if (!entry.isDirectory() || entry.name.startsWith(".")) continue
			if (
				skippedDirectories.has(entry.name) ||
				(relative === "" && entry.name === "modules")
			) {
				continue
			}
			visit(
				path.join(dir, entry.name),
				relative ? `${relative}/${entry.name}` : entry.name,
				level - 1,
			)
		}
	}
	visit(root, "", depth)
	return found
}

/** A folder of the project in the Project view: the module it holds, if
 * any, and the folders under it that hold modules. */
export interface ModuleFolder {
	/** As shown: the folder's name, or a chain like `examples/web` when the
	 * folders between hold nothing of their own. */
	label: string
	/** Relative to the project root, with `/`. */
	relative: string
	module?: LocalModule
	children: ModuleFolder[]
}

/** The project's modules as the folders they live in, from the root down,
 * so many `main` programs (one per example) read by where they are. The
 * root's own module is not a folder: the caller shows it on its own. Folders
 * are sorted by name; a folder with no V files and a single subfolder is
 * merged with it (`a/b`). */
export function moduleFolders(modules: readonly LocalModule[]): ModuleFolder[] {
	const root: ModuleFolder = { label: "", relative: "", children: [] }
	for (const module of modules) {
		if (!module.relative) continue
		let node = root
		for (const part of module.relative.split("/")) {
			const relative = node.relative ? `${node.relative}/${part}` : part
			let child = node.children.find((candidate) => candidate.relative === relative)
			if (!child) {
				child = { label: part, relative, children: [] }
				node.children.push(child)
			}
			node = child
		}
		node.module = module
	}
	const tidy = (folder: ModuleFolder): ModuleFolder => {
		let current = folder
		while (!current.module && current.children.length === 1) {
			const only = current.children[0] as ModuleFolder
			current = { ...only, label: `${current.label}/${only.label}` }
		}
		current.children = current.children
			.map(tidy)
			.sort((a, b) => a.label.localeCompare(b.label, "en", { sensitivity: "base" }))
		return current
	}
	return tidy(root).children
}
