# Changelog

## 1.0.0

The first release on the Visual Studio Marketplace.

- Language features work when Windows gives the temporary folder by its short
  name (`C:\Users\JOHNSM~1\...`, common with long user names): before,
  diagnostics, hover and the rest never matched.
- The Doctor's advice for rebuilding V names `makev.bat` (V renamed
  `make.bat`).
- When V is a `.bat`/`.cmd` wrapper, arguments with `%`, `!`, `&`, `^` or a
  trailing backslash reach V unchanged: before, `cmd.exe` expanded `%VAR%`
  and a trailing `\` ate the closing quote.
- The mirrors for unsaved buffers live in a folder with an unguessable name
  (`mkdtemp`), so another user of a shared `/tmp` cannot take it first.
- JSON to V escapes `\` and `$` in the `@[json: '...']` name; the Doctor's
  Markdown report escapes `\` in its cells.
- CI runs with a read-only `GITHUB_TOKEN`.
- The vectorizer shows the traced SVG as an image (an SVG there runs no
  script) and accepts only an inline image from the editor; its panel and the
  VDev panel ignore messages from any other origin.
- Files are read and written through one handle: a scratch file or a test
  file that appears meanwhile is never overwritten, and the declarations cache
  never pairs one version's time with another's text.

## 0.0.11

- About VDev: Veasel, the V mascot, runs along a track, stops to sniff,
  sometimes dozes, and hops with a line of its own when clicked. It stands
  still when the system asks for reduced motion.
- VDev Light is softer: blue-grey backgrounds instead of white, and firmer
  borders.

## 0.0.10

- **About VDev** (the `i` above the panel): the versions of VDev, V and VS
  Code, what VDev covers, and links to the help, the changelog and the
  source. The panel's title shows the VDev version.
- A **Dark** / **Light** button in the status bar switches between VDev Dark
  and VDev Light.
- New colors for both themes, after V's documentation: navy and steel blue
  with a peach accent; orange keywords, gold functions, green strings.
- Duplicates: the links of the report open the file at the line (the
  Markdown preview opens no `file:` links).
- Modules: the list is titled "Installed with VPM", shows each module's
  description, and **Why** is now **Used by**.
- The help was revised, with a section on the official V extension.

## 0.0.9

- The panel's tabs are now **Actions** (the build profile and every button,
  the modules included) and **Environment** (the Doctor and the paths and
  versions). `vdev.actions` and `vdev.hiddenActions` still read the old
  names `Project` and `Tools`.
- Duplicates: "Start with these" links each function and its group, and
  "Files that copy each other" links both files.
- Routes: each route shows where its handler is, `file:line`, cut in the
  middle when long; long paths are cut the same way.
- Project view: the `v.mod` item shows the version as `v0.1.0`, or
  "no version in v.mod".

## 0.0.8

- **Duplicates** in the Project tab (and **VDev: Find Duplicate Functions**):
  the functions of the project that look alike, grouped as identical,
  literal, variant or similar, plus homonyms, in a Markdown report with
  links to each place, what would move as it is, and the files that copy
  each other. It only proposes. Decisions live in `.vdev/duplicates.json`.
- The Project view groups the modules by folder from the project root, so
  many `main` programs read by where they are.
- Every panel button has an icon (Tabler Icons, filled).
- Faster sanitizing of V source (about four times), which every language
  feature uses.

## 0.0.7

Phase 6: the extras, each off until its setting is on, and the themes.

- `vdev.markdown.check`: Markdown checked as you type, the way `v check-md`
  checks vlang/v: line length in bytes (100 for prose, 120 in code, 160 in
  tables, 250 for links), `[text](#anchor)` links with no target or two, the
  words after ` ```v `, and ` ```v ` examples that `v fmt` would change
  (on open and save), with a quick fix and a command that formats them all.
  `.vcheckignore` is respected. Compared with `v check-md` on real files of
  vlang/v: the same problems, line for line.
- `vdev.vectorize.enabled`: **Image to SVG**, in the Tools tab, the Command
  Palette and the Explorer: traces a PNG, JPEG, WebP or GIF into an SVG with
  a transparent background, one silhouette or one layer per color, with live
  controls. Ported from Kobi Dev; the same SVG, byte for byte.
- **VDev Dark** and **VDev Light** themes, with colors for V's compile-time
  code, attributes, C interop, module names and `?`/`!`.
- The grammar scopes `$if`, `$for`, `$embed_file`, `@FN`... as
  `keyword.control.comptime.v` and `variable.language.comptime.v`; today's
  `@[attribute]` syntax; `C.` and `JS.` as `entity.name.namespace.c.v`; and
  `#flag`/`#include` as `meta.preprocessor.v` (they were `markup.bold.v`).

## 0.0.6

Phase 5: the V Repo tab, inside a checkout of `vlang/v` or a fork.

- Everything runs with the checkout's own compiler, each in its own terminal:
  Rebuild (`v self`), Test Compiler (`v test-self`), Full Suite
  (`v test-all`), Build Tools, Build Examples, Clean Code
  (`v test-cleancode`), Format Check (`v test-fmt`), Markdown Check
  (`v check-md`), Vet vlib and Missing Docs (`v missdoc`).
- New problem matchers put `check-md`, `v vet` and `v missdoc` findings in
  Problems: `$vdev-md`, `$vdev-vet`, `$vdev-vet-notice`, `$vdev-missdoc`.
- Fetch Upstream (`git fetch` from vlang/v, never a push) and how far the
  checkout is behind and ahead of `upstream/master`.
- Fmt Hook: install, update or remove `v git-fmt-hook`, with its state.
- **Bisect**: finds the commit that broke a check. `oldv` builds the V of
  each commit in its own folder, so the checkout is never touched; both ends
  are checked first, and commits that cannot be built are stepped around.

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
