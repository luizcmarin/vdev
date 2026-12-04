/** A copy of a V project in which unsaved editor buffers are the files.
 *
 * The compiler reads its sources from disk, while completion is asked for in a
 * buffer that has not been saved, so the questions are asked in a mirror of the
 * project: each directory on the way from the project root to a changed buffer
 * is a real directory holding links to (or copies of) the project's files, with
 * the buffers written in place of their files; every other directory is one
 * link back to the project. A program with a dozen modules therefore mirrors
 * as a handful of entries, and nothing in the project itself is ever written.
 *
 * Directory links are junctions on Windows, which need no privilege, and
 * symlinks elsewhere. The one rule that matters for safety: the mirror is
 * removed entry by entry, unlinking a link without ever entering it, so a
 * removal can never reach the project a link points at (`removeTree`).
 *
 * No vscode import: tested against real temporary directories.
 */

import { createHash } from "crypto"
import * as fs from "fs"
import * as path from "path"
import { tempDir } from "./tempDir"

const windows = process.platform === "win32"

/** Paths compare case-insensitively on Windows, with either separator. */
export function samePath(a: string, b: string): boolean {
	const norm = (p: string) => {
		const resolved = path.resolve(p).replace(/[\\/]+$/, "")
		return windows ? resolved.toLowerCase() : resolved
	}
	return norm(a) === norm(b)
}

/** Whether `child` is `parent` or lies inside it. */
export function isInside(child: string, parent: string): boolean {
	const relative = path.relative(parent, child)
	return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative))
}

/** The nearest directory at or above `dir` holding a `v.mod`, else `dir`. */
export function projectRoot(dir: string, exists: (p: string) => boolean = fs.existsSync): string {
	let current = path.resolve(dir)
	for (;;) {
		if (exists(path.join(current, "v.mod"))) return current
		const parent = path.dirname(current)
		if (parent === current) return path.resolve(dir)
		current = parent
	}
}

/** Remove a file, a link or a directory tree without following any link.
 *
 * A link (a junction included: Node reports one as a symbolic link) is
 * unlinked; a directory is emptied entry by entry and then removed. This is the
 * only way the mirror is ever deleted, because `rm -r` semantics through a
 * junction would delete the project it points at.
 */
export function removeTree(target: string): void {
	let stat: fs.Stats
	try {
		stat = fs.lstatSync(target)
	} catch {
		return
	}
	if (stat.isSymbolicLink()) {
		try {
			fs.unlinkSync(target)
		} catch {
			// A directory junction on some Windows builds only goes with rmdir,
			// which removes the link itself, never its target.
			fs.rmdirSync(target)
		}
		return
	}
	if (stat.isDirectory()) {
		for (const entry of fs.readdirSync(target)) removeTree(path.join(target, entry))
		fs.rmdirSync(target)
		return
	}
	fs.unlinkSync(target)
}

/** How a question is put to the compiler: where it runs, and how its paths map. */
export interface OverlayView {
	/** The directory the compiler runs in: in the mirror, or the real one. */
	cwd: string
	/** Whether this view is a mirror rather than the project itself. */
	mirrored: boolean
	/** A path the compiler printed (absolute, or relative to `cwd`), as a real path. */
	toReal(printed: string): string
	/** A real path, as the compiler in `cwd` should be given it. */
	toCompiler(realPath: string): string
}

/** Files larger than this are linked or skipped, never copied. */
const maxCopyBytes = 4 * 1024 * 1024

interface Held {
	mtimeMs: number
	size: number
}

/** The mirrors of the projects this session asked about, one per project root. */
export class CompilerOverlay {
	/** What each mirrored file was made from: a buffer's text, or a disk stamp. */
	private readonly written = new Map<string, string | Held>()

	constructor(readonly base: string = sessionBase()) {}

	/** The view for asking about `realDir` while `buffers` differ from disk.
	 *
	 * Buffers outside `realRoot` cannot change this program and are ignored;
	 * with none left, the view is the project itself and nothing is mirrored.
	 */
	view(realRoot: string, realDir: string, buffers: ReadonlyMap<string, string>): OverlayView {
		const relevant = new Map<string, string>()
		for (const [file, text] of buffers) {
			if (isInside(file, realRoot)) relevant.set(path.resolve(file), text)
		}
		if (relevant.size === 0) return identityView(realDir)

		const mirrorRoot = path.join(this.base, rootKey(realRoot))
		// The directories on the way to a buffer or to the asked directory are
		// mirrored; anything else stays one link back to the project.
		const chain = new Set<string>()
		const addChain = (dir: string) => {
			let current = path.resolve(dir)
			while (isInside(current, realRoot)) {
				chain.add(key(current))
				if (samePath(current, realRoot)) break
				current = path.dirname(current)
			}
		}
		addChain(realDir)
		for (const file of relevant.keys()) addChain(path.dirname(file))
		this.mirror(path.resolve(realRoot), mirrorRoot, chain, relevant)

		const toMirror = (real: string) => path.join(mirrorRoot, path.relative(realRoot, real))
		const cwd = toMirror(path.resolve(realDir))
		return {
			cwd,
			mirrored: true,
			toReal(printed) {
				const absolute = path.resolve(cwd, printed)
				return isInside(absolute, mirrorRoot)
					? path.join(realRoot, path.relative(mirrorRoot, absolute))
					: absolute
			},
			toCompiler(realPath) {
				return relativeForCompiler(cwd, toMirror(path.resolve(realPath)))
			},
		}
	}

	private mirror(
		real: string,
		mirrored: string,
		chain: ReadonlySet<string>,
		buffers: ReadonlyMap<string, string>,
	): void {
		ensureRealDirectory(mirrored)
		const entries = new Set<string>()
		for (const entry of fs.readdirSync(real, { withFileTypes: true })) {
			const source = path.join(real, entry.name)
			const target = path.join(mirrored, entry.name)
			// Never descend into a mirror inside the project (a temp dir under it).
			if (isInside(source, this.base)) continue
			entries.add(entry.name)
			let isDirectory = entry.isDirectory()
			if (entry.isSymbolicLink()) {
				try {
					isDirectory = fs.statSync(source).isDirectory()
				} catch {
					continue
				}
			}
			if (isDirectory) {
				if (chain.has(key(source))) this.mirror(source, target, chain, buffers)
				else this.link(source, target)
			} else {
				const buffer = buffers.get(path.resolve(source))
				if (buffer !== undefined) this.writeText(target, buffer)
				else this.hold(source, target)
			}
		}
		// Unsaved files that are not on disk yet.
		for (const [file, text] of buffers) {
			if (samePath(path.dirname(file), real) && !entries.has(path.basename(file))) {
				entries.add(path.basename(file))
				this.writeText(path.join(mirrored, path.basename(file)), text)
			}
		}
		// Whatever the project no longer has goes from the mirror too.
		for (const name of fs.readdirSync(mirrored)) {
			if (!entries.has(name)) {
				const stale = path.join(mirrored, name)
				removeTree(stale)
				this.written.delete(stale)
			}
		}
	}

	private link(source: string, target: string): void {
		if (this.written.get(target) === `link:${source}`) {
			try {
				if (fs.lstatSync(target).isSymbolicLink()) return
			} catch {
				// Gone: recreated below.
			}
		}
		removeTree(target)
		fs.symlinkSync(source, target, "junction")
		this.written.set(target, `link:${source}`)
	}

	private writeText(target: string, text: string): void {
		if (this.written.get(target) === `text:${text}`) return
		removeTree(target)
		const tempTarget = `${target}.tmp-${process.pid}-${Date.now()}-${Math.random()
			.toString(16)
			.slice(2)}`
		let fd: number | undefined
		try {
			fd = fs.openSync(tempTarget, "wx", 0o600)
			fs.writeFileSync(fd, text)
			fs.closeSync(fd)
			fd = undefined
			fs.renameSync(tempTarget, target)
		} catch (error) {
			if (fd !== undefined) {
				try {
					fs.closeSync(fd)
				} catch {
					// Ignore close failures during cleanup.
				}
			}
			removeTree(tempTarget)
			throw error
		}
		this.written.set(target, `text:${text}`)
	}

	/** Mirror a file that has no buffer: a hard link where the volume allows,
	 * else a copy; refreshed when the file's stamp changes, since an editor that
	 * saves by replacing the file leaves an old hard link behind. */
	private hold(source: string, target: string): void {
		let stat: fs.Stats
		try {
			stat = fs.statSync(source)
		} catch {
			return
		}
		const held = this.written.get(target)
		if (
			typeof held === "object" &&
			held.mtimeMs === stat.mtimeMs &&
			held.size === stat.size &&
			fs.existsSync(target)
		) {
			return
		}
		removeTree(target)
		try {
			fs.linkSync(source, target)
		} catch {
			if (stat.size > maxCopyBytes) return
			fs.copyFileSync(source, target)
		}
		this.written.set(target, { mtimeMs: stat.mtimeMs, size: stat.size })
	}

	/** Remove every mirror this session made. */
	dispose(): void {
		removeTree(this.base)
		this.written.clear()
	}

	/** Remove mirrors other sessions left behind more than `maxAgeMs` ago. */
	static pruneStale(
		parent: string = path.join(tempDir(), "vdev-overlay"),
		maxAgeMs = 86_400_000,
	): void {
		let entries: string[]
		try {
			entries = fs.readdirSync(parent)
		} catch {
			return
		}
		const now = Date.now()
		for (const entry of entries) {
			const dir = path.join(parent, entry)
			try {
				// A mirror is named after the extension host that made it
				// (`<pid>-<random>`): once that process is gone, nothing can still
				// be using it.
				const owner = Number(entry.split("-")[0])
				if (owner === process.pid) continue
				const orphaned = Number.isInteger(owner) && owner > 0 && !processAlive(owner)
				if (orphaned || now - fs.lstatSync(dir).mtimeMs > maxAgeMs) {
					removeTree(dir)
				}
			} catch {
				// Another window may be removing it at the same time.
			}
		}
	}
}

/** A fresh folder for this session's mirrors, made by `mkdtemp` (private to
 * this user) so its name cannot be guessed, and taken first, by another user
 * of a shared `/tmp`. The parent stays shared: every user's sessions use it. */
function sessionBase(): string {
	const parent = path.join(tempDir(), "vdev-overlay")
	fs.mkdirSync(parent, { recursive: true })
	return fs.mkdtempSync(path.join(parent, `${process.pid}-`))
}

/** Whether a process exists. `EPERM` means it does, owned by someone else. */
export function processAlive(pid: number): boolean {
	try {
		process.kill(pid, 0)
		return true
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "EPERM"
	}
}

function key(p: string): string {
	const resolved = path.resolve(p)
	return windows ? resolved.toLowerCase() : resolved
}

function rootKey(root: string): string {
	return createHash("sha1").update(key(root)).digest("hex").slice(0, 12)
}

function ensureRealDirectory(dir: string): void {
	try {
		const stat = fs.lstatSync(dir)
		if (stat.isDirectory() && !stat.isSymbolicLink()) return
		removeTree(dir)
	} catch {
		// Missing: created below.
	}
	fs.mkdirSync(dir, { recursive: true })
}

/** A path relative to `cwd` with forward slashes, as `-line-info` takes it. */
export function relativeForCompiler(cwd: string, file: string): string {
	const relative = path.relative(cwd, file)
	return (relative || path.basename(file)).replace(/\\/g, "/")
}

function identityView(realDir: string): OverlayView {
	const cwd = path.resolve(realDir)
	return {
		cwd,
		mirrored: false,
		toReal: (printed) => path.resolve(cwd, printed),
		toCompiler: (realPath) => relativeForCompiler(cwd, path.resolve(realPath)),
	}
}
