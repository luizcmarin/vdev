import * as assert from "node:assert/strict"
import * as path from "node:path"
import { describe, it } from "node:test"
import {
	adapterCommand,
	adapterLaunch,
	adapterOrder,
	debugBuildArgs,
	debugCompiler,
	debugOutputPath,
	gdbBorrowedFrom,
	locateGdb,
	parseGdbMajor,
} from "./debugSetup"

describe("debugCompiler", () => {
	const onPath = (names: string[]) => (name: string) =>
		names.includes(name) ? `/bin/${name}` : undefined

	it("takes a named compiler as it is", () => {
		assert.deepEqual(debugCompiler("tcc", "win32", onPath([])), { cc: "tcc" })
	})

	it("keeps V's default outside Windows", () => {
		assert.deepEqual(debugCompiler("auto", "linux", onPath([])), {})
		assert.deepEqual(debugCompiler(undefined, "darwin", onPath(["clang"])), {})
	})

	it("prefers clang, then gcc, on Windows", () => {
		assert.deepEqual(debugCompiler("auto", "win32", onPath(["gcc", "clang"])), { cc: "clang" })
		assert.deepEqual(debugCompiler("", "win32", onPath(["gcc"])), { cc: "gcc" })
		assert.deepEqual(debugCompiler("auto", "win32", onPath([])), { missing: true })
	})
})

describe("adapterOrder", () => {
	it("follows the setting, else LLDB first on macOS only", () => {
		assert.deepEqual(adapterOrder("lldb", "linux"), ["lldb"])
		assert.deepEqual(adapterOrder("auto", "linux"), ["gdb", "lldb"])
		assert.deepEqual(adapterOrder("auto", "win32"), ["gdb", "lldb"])
		assert.deepEqual(adapterOrder(undefined, "darwin"), ["lldb", "gdb"])
	})
})

describe("parseGdbMajor", () => {
	it("reads the version of GDB builds", () => {
		assert.equal(parseGdbMajor("GNU gdb (GDB) 16.3\nCopyright"), 16)
		assert.equal(parseGdbMajor("GNU gdb (Ubuntu 12.1-0ubuntu1~22.04) 12.1\n"), 12)
		assert.equal(parseGdbMajor("lldb version 18"), undefined)
	})
})

describe("debugBuildArgs", () => {
	it("builds with -g, the compiler, the flags and the test filter", () => {
		assert.deepEqual(
			debugBuildArgs(
				{ program: "/p/a_test.v", buildArgs: ["-d", "trace"], runOnly: ["test_a"] },
				"/tmp/a",
				"clang",
				{ defines: ["x"], extraArgs: ["-enable-globals"] },
			),
			[
				"-g",
				"-d",
				"panics_break_into_debugger",
				"-cc",
				"clang",
				"-d",
				"x",
				"-enable-globals",
				"-d",
				"trace",
				"-run-only",
				"test_a",
				"-o",
				"/tmp/a",
				"/p/a_test.v",
			],
		)
	})
})

describe("debugOutputPath", () => {
	it("gives a new .exe each time on Windows", () => {
		const first = debugOutputPath("C:\\p\\main.v", "win32", "C:\\tmp")
		const second = debugOutputPath("C:\\p\\main.v", "win32", "C:\\tmp")
		assert.notEqual(first, second)
		assert.match(path.win32.basename(first), /^main-\d+-\d+\.exe$/)
		assert.match(
			path.posix.basename(debugOutputPath("/p/my tool.vsh", "linux", "/tmp")),
			/^my_tool-\d+-\d+$/,
		)
	})
})

describe("adapterCommand", () => {
	it("starts GDB in DAP mode with the printers, and lldb-dap as it is", () => {
		assert.deepEqual(adapterCommand("gdb", "gdb", "C:\\x y\\v_printers.py"), {
			command: "gdb",
			args: ["-q", "-i=dap", "-iex", "source C:\\x y\\v_printers.py"],
		})
		assert.deepEqual(adapterCommand("lldb", "lldb-dap", "f.py"), {
			command: "lldb-dap",
			args: [],
		})
	})
})

describe("adapterLaunch", () => {
	const request = {
		program: "main.v",
		args: ["a"],
		env: { A: "1", GONE: null },
		stopOnEntry: true,
	}

	it("speaks GDB's launch arguments", () => {
		assert.deepEqual(adapterLaunch("gdb", request, "/tmp/m", "/p", "/x/p.py"), {
			program: "/tmp/m",
			args: ["a"],
			cwd: "/p",
			env: { A: "1" },
			stopAtBeginningOfMainSubprogram: true,
		})
	})

	it("speaks lldb-dap's, loading the formatters first", () => {
		assert.deepEqual(adapterLaunch("lldb", request, "/tmp/m", "/p", "C:\\x\\f.py"), {
			program: "/tmp/m",
			args: ["a"],
			cwd: "/p",
			env: ["A=1"],
			stopOnEntry: true,
			initCommands: ['command script import "C:/x/f.py"'],
		})
	})
})

describe("locateGdb", () => {
	const inkscape = "C:\\Program Files\\Inkscape\\bin\\gdb.exe"
	const msys = "C:\\msys64\\ucrt64\\bin\\gdb.exe"
	it("tells a borrowed GDB from a tool of its own", () => {
		assert.equal(gdbBorrowedFrom(inkscape), "Inkscape")
		assert.equal(gdbBorrowedFrom("/usr/lib/gimp-2.10/bin/gdb"), "GIMP")
		assert.equal(gdbBorrowedFrom(msys), undefined)
		assert.equal(gdbBorrowedFrom("/usr/bin/gdb"), undefined)
		// Only folders count, not the file name.
		assert.equal(gdbBorrowedFrom("C:\\tools\\inkscape"), undefined)
	})
	it("prefers the setting, then PATH, then MSYS2, then the borrowed one", () => {
		const env = { SystemDrive: "C:" }
		const none = () => false
		assert.equal(
			locateGdb("D:\\g.exe", "win32", () => inkscape, none, env),
			"D:\\g.exe",
		)
		const own = "C:\\w\\gdb.exe"
		assert.equal(
			locateGdb(undefined, "win32", () => own, none, env),
			own,
		)
		assert.equal(
			locateGdb(
				undefined,
				"win32",
				() => inkscape,
				(file) => file === msys,
				env,
			),
			msys,
		)
		assert.equal(
			locateGdb(undefined, "win32", () => inkscape, none, env),
			inkscape,
		)
		assert.equal(
			locateGdb(
				undefined,
				"linux",
				() => undefined,
				() => true,
				env,
			),
			undefined,
		)
	})
})
