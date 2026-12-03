import * as assert from "node:assert/strict"
import { describe, it } from "node:test"
import { type DoctorFacts, doctorReport, isMingwClang, parseVEnv, versionIn } from "./doctor"

const vFound = {
	found: true as const,
	executable: "C:\\v\\v.exe",
	version: "0.5.2",
	commit: "8ef6ef3",
}

const clangMingw = {
	path: "C:\\llvm\\bin\\clang.exe",
	banner: "clang version 23.1.6 (https://github.com/llvm/llvm-project.git 5b10d2d)",
	version: "23.1.6",
	output: "Target: x86_64-w64-windows-gnu\nThread model: posix",
}

function facts(overrides: Partial<DoctorFacts> = {}): DoctorFacts {
	return {
		platform: "win32",
		arch: "x64",
		v: vFound,
		env: { VROOT: "C:\\v", VMODULES: "C:\\Users\\me\\.vmodules" },
		tools: {
			git: { path: "git", banner: "git version 2.56.1.windows.2", version: "2.56.1" },
			tcc: {
				path: "C:\\v\\thirdparty\\tcc\\tcc.exe",
				banner: "tcc version 0.9.28rc",
				version: "0.9.28rc",
			},
			clang: clangMingw,
			gcc: { ...clangMingw, path: "C:\\llvm\\bin\\gcc.exe" },
			gdb: {
				path: "C:\\msys64\\ucrt64\\bin\\gdb.exe",
				banner: "GNU gdb (GDB) 16.3",
				version: "16.3",
			},
			lldbDap: {
				path: "lldb-dap",
				banner: "lldb-dap: LLVM (http://llvm.org/):",
				version: "23.1.6",
			},
		},
		...overrides,
	}
}

const byLabel = (report: ReturnType<typeof doctorReport>, label: string) =>
	report.checks.find((check) => check.label === label)

describe("parseVEnv", () => {
	it('reads KEY="value" lines with escaped backslashes', () => {
		const env = parseVEnv('VEXE="C:\\\\v\\\\v.exe"\r\nVOS="windows"\nVFLAGS=""\nnoise\n')
		assert.deepEqual(env, { VEXE: "C:\\v\\v.exe", VOS: "windows", VFLAGS: "" })
	})
})

describe("versionIn and isMingwClang", () => {
	it("finds the version of each tool's banner", () => {
		assert.equal(versionIn("git version 2.56.1.windows.2"), "2.56.1")
		assert.equal(versionIn("tcc version 0.9.28rc 2026-07-14_HEAD"), "0.9.28rc")
		assert.equal(versionIn("GNU gdb (GDB) 16.3"), "16.3")
		assert.equal(versionIn("gcc (Ubuntu 13.2.0-23ubuntu4) 13.2.0"), "13.2.0")
		assert.equal(versionIn("lldb-dap: LLVM (http://llvm.org/):"), undefined)
	})

	it("tells LLVM-MinGW from other clangs", () => {
		assert.ok(isMingwClang(clangMingw.output))
		assert.ok(!isMingwClang("Target: x86_64-pc-linux-gnu"))
	})
})

describe("doctorReport", () => {
	it("passes a complete Windows machine", () => {
		const report = doctorReport(facts())
		assert.equal(report.status, "ok")
		assert.equal(report.verdict, "Ready: 6 checks passed.")
		assert.equal(
			byLabel(report, "C compiler")?.detail,
			"tcc 0.9.28rc; gcc (clang), LLVM-MinGW 23.1.6; clang, LLVM-MinGW 23.1.6",
		)
		assert.equal(byLabel(report, "Debugger")?.detail, "GDB 16.3; lldb-dap 23.1.6")
		assert.ok(report.facts.some((fact) => fact.label === "Modules (VMODULES)"))
	})

	it("is an error without V, with its advice", () => {
		const report = doctorReport(
			facts({ v: { found: false, problem: "No `v` on PATH.", advice: "Install V." } }),
		)
		assert.equal(report.status, "error")
		assert.equal(byLabel(report, "V compiler")?.advice, "Install V.")
		assert.match(report.verdict, /^1 error in 6 checks\.$/)
	})

	it("is an error without any C compiler", () => {
		const report = doctorReport(facts({ platform: "linux", tools: {} }))
		const check = byLabel(report, "C compiler")
		assert.equal(check?.status, "error")
		assert.match(check?.advice ?? "", /package manager/)
		// No Windows-only check on Linux.
		assert.equal(byLabel(report, "Debug builds"), undefined)
	})

	it("warns on Windows when only TCC can build: nothing to debug with", () => {
		const report = doctorReport(
			facts({
				tools: {
					...facts().tools,
					clang: undefined,
					gcc: undefined,
				} as DoctorFacts["tools"],
			}),
		)
		assert.equal(byLabel(report, "C compiler")?.status, "ok")
		assert.equal(byLabel(report, "Debug builds")?.status, "warning")
		assert.equal(report.status, "warning")
	})

	it("warns when GDB is too old for DAP and there is no lldb-dap", () => {
		const report = doctorReport(
			facts({
				tools: {
					...facts().tools,
					gdb: { path: "gdb", banner: "GNU gdb (GDB) 12.1", version: "12.1" },
					lldbDap: undefined,
				} as DoctorFacts["tools"],
			}),
		)
		const check = byLabel(report, "Debugger")
		assert.equal(check?.status, "warning")
		assert.match(check?.detail ?? "", /GDB 12\.1 has no DAP mode/)
	})

	it("warns without git", () => {
		const report = doctorReport(
			facts({ tools: { ...facts().tools, git: undefined } as DoctorFacts["tools"] }),
		)
		assert.equal(byLabel(report, "Git")?.status, "warning")
		assert.equal(report.verdict, "1 warning in 6 checks.")
	})
	it("warns about a GDB that came with another program, with a dedicated install", () => {
		const report = doctorReport(
			facts({
				tools: {
					...facts().tools,
					gdb: {
						path: "C:\\Program Files\\Inkscape\\bin\\gdb.exe",
						banner: "GNU gdb (GDB) 16.3",
						version: "16.3",
					},
				} as DoctorFacts["tools"],
			}),
		)
		const check = byLabel(report, "GDB")
		assert.equal(check?.status, "warning")
		assert.match(check?.detail ?? "", /came with Inkscape/)
		assert.match(check?.advice ?? "", /mingw-w64-ucrt-x86_64-gdb/)
		// Debugging itself still works.
		assert.equal(byLabel(report, "Debugger")?.status, "ok")
	})

	it("warns without GDB even when lldb-dap debugs", () => {
		const report = doctorReport(
			facts({ tools: { ...facts().tools, gdb: undefined } as DoctorFacts["tools"] }),
		)
		assert.equal(byLabel(report, "Debugger")?.status, "ok")
		assert.match(byLabel(report, "GDB")?.detail ?? "", /lldb-dap only/)
	})

	it("leaves GDB alone on macOS, where LLDB is the debugger", () => {
		const report = doctorReport(
			facts({
				platform: "darwin",
				tools: { ...facts().tools, gdb: undefined } as DoctorFacts["tools"],
			}),
		)
		assert.equal(byLabel(report, "GDB"), undefined)
	})
})
