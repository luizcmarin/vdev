# Changelog

## 0.0.5

Phase 4: the Tools tab and the Routes view.

- The Doctor has a **GDB** check: no GDB, one too old, or one that came with
  another program (Inkscape, GIMP...) is a warning, with how to install a GDB
  of its own (MSYS2, WinLibs). VDev finds MSYS2's GDB off `PATH` and prefers
  it, in the Doctor and in the debugger; a notification says it once a
  session, until "Don't Show Again".
- Colors: `gg.rgb`, `gg.rgba`, `gg.hex` and `gg.Color{}` with VS Code's
  swatches and picker.
- Hover over `$embed_file` and `$tmpl`: the file's kind, size and lines.
- C interop: missing `#include`/`#flag` paths (the ones V pins down) are
  warnings; Go to Definition on `C.name` opens its header.
- `v.mod`: problems as you type, docs on fields and dependencies, completion,
  and **Install** for a missing dependency.
- The **Routes** view for veb apps, with Open in Simple Browser; veb snippets;
  colors for V's HTML template directives.
- Tools tab: New Project (`v new`, plus a `gg` template), Init Here, Scratch
  File, Module Docs, Library Docs (offline HTML), Find Symbol (`v where`),
  REPL with Send to V REPL, Generated C, Profile (a table of the hot
  functions), Compile Timings, Compare (`v repeat`), JSON to Struct
  (`json2`), Embed Files (`v bin2v`), C to V (c2v), Reduce, Bug Report,
  Playground, Agent Skills.
- `v mcp serve` registered as an MCP server for VS Code's agents.

## 0.0.4

Phase 3: the side panel, the Doctor, modules, and the Project and TODOs views.

- The Doctor, at the top of the Tools tab: the V compiler, the C compilers
  (TCC, cc, gcc, clang, MSVC; LLVM-MinGW recognized), debug builds on
  Windows, GDB/lldb-dap and git, each probed by running it, each failure
  with advice; paths and `v env`; copy as Markdown; `v doctor` in a
  terminal. The status bar item opens it and shows a warning sign when a
  check failed.
- Rebuild V (`v self`), and Update V (`v up`) behind `vdev.tools.allowVUp`.
- Modules: the installed VPM modules with Update, Why and Remove; Install,
  Search, Outdated and Upgrade All. All of V's tools run as tasks (and can be
  written in `tasks.json` with `"type": "vdev"`).
- Your own panel buttons (`vdev.actions`: run, open or file), each in a
  terminal of its own; `vdev.hiddenActions` hides built-in ones.
- The Project view: `v.mod`, the project's modules and files, and the
  dependencies, installed or not, with VPM commands on each.
- The TODOs view: TODO, FIXME, HACK, NOTE and XXX as the first word of a V
  comment, never in strings; updated on save; a badge with the count.

## 0.0.3

Phase 2: run, test and debug.

- Run, Build, Test, Watch, Check, Vet and Format as VS Code tasks: one
  terminal per command, errors in Problems (`$vdev` problem matcher), and a
  `vdev` task type for `tasks.json`.
- Run and Debug lenses above `fn main()` and at the top of `.vsh` scripts.
- Build profiles (Default, Debug, Release and your own in `vdev.profiles`):
  `-g`, `-prod`, `-cc`, `-os`, `-gc`, `-autofree`, `-d`.
- The Project tab of the side panel: the profile and one button per command;
  the last one used is marked.
- V tests in the Testing view: run, debug and coverage (through `v cover
--lcov`); failed assertions as diffs; panics and build errors explained.
- Debugging through GDB 14+ (DAP mode) or lldb-dap, with no C/C++ extension:
  `-g` builds (clang or gcc on Windows), pretty printers for V strings,
  arrays and maps, panics that stop in the debugger.
- Toggle Test File; Generate Tests for This File.

## 0.0.2

Phase 1: the language, answered by the V compiler (no language server).

- Diagnostics on open, save and while typing, through a temporary mirror of
  the project; unused code faded, deprecated calls struck through.
- Hover with doc comments; the identifiers around the first hover are asked
  about in the background, so the next hovers nearby are instant.
- Go to definition and type definition, call hierarchy, references and
  rename verified by the compiler, signature help, inlay hints.
- Completion: members from the compiler, names in scope, modules after
  `import`, file names in strings that name a file.
- Quick fixes to add or remove an import; Organize Imports; Fill struct fields.
- `v fmt` as the formatter; outline, workspace symbols, folding, number hover.
- Syntax highlighting and snippets for `.v`, `.vsh` and `v.mod`.

## 0.0.1

Phase 0: the shell.

- Activity bar icon and side panel with Project, Tools and V Repo tabs.
- Status bar item with the V version, found by running `v version`.
- Warning when the official V extension is enabled too.
- Help in its own tab.
