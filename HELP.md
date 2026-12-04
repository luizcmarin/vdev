# VDev Help

VDev turns VS Code into a V development environment: editing help from the
V compiler, running, testing and debugging, and a side panel with the tools
of a V project. Click **About VDev** (the `i` above the panel) for the
version in use.

## Language features

Everything here is answered by the V compiler itself (`v -check`), with no
language server. Unsaved changes count: VDev checks a temporary copy of the
project with your edits in it, never your files.

| Feature                   | How to use it                                                    |
| ------------------------- | ---------------------------------------------------------------- |
| Errors and warnings       | Problems view, on open, save and while you type                  |
| Hover                     | Point at a name: its type or signature, and its doc comment      |
| Number hover              | Point at `0xFF`, `0b1010` or `255`: the value in the other bases |
| Go to Definition          | F12, or Ctrl+click                                               |
| Go to Type Definition     | From the context menu: the struct of a variable                  |
| Call Hierarchy            | Shift+Alt+H: who calls a function, and what it calls             |
| Find All References       | Shift+F12; each mention is confirmed by the compiler             |
| Rename                    | F2; a local stays inside its function                            |
| Signature help            | Inside the parentheses of a call                                 |
| Completion                | Members after `.` from the compiler; names in scope; modules     |
| File names in strings     | In `$embed_file('`, `#include "`, `os.read_file('`, `'./`...     |
| Inlay hints               | Types of `:=` variables; see the settings below                  |
| Quick fixes               | Add a missing `import`, remove an unused one                     |
| Organize Imports          | Shift+Alt+O: sorted, unused ones removed                         |
| Fill struct fields        | Cursor inside `Point{}`, then the light bulb (Ctrl+.)            |
| Format Document           | Shift+Alt+F runs `v fmt`; a file that does not parse is kept     |
| Outline, breadcrumbs      | The Outline view and the bar above the editor                    |
| Go to Symbol in Workspace | Ctrl+T                                                           |
| Folding                   | Blocks, imports, comments and `// region` ... `// endregion`     |

Deprecated functions are struck through where they are called, and unused
variables and imports are faded.

### Colors, embedded files and C

- **Colors.** `gg.rgb(...)`, `gg.rgba(...)`, `gg.hex(0x...)` and
  `gg.Color{r: ..., g: ..., b: ...}` (or `gx.`) written with numbers get a
  swatch; click it for VS Code's color picker, which writes the color back
  in the same form (`rgba` or `Color{}` when it is translucent).
- **Embedded files.** Point at `$embed_file('...')` or `$tmpl('...')`:
  the file's kind (read from its first bytes: PNG, JPEG, SVG, font, text...),
  its size and, for text, its lines. A missing file says so.
- **C interop.** A `#include` or `#flag` that names a path V pins down
  (`@VMODROOT`, `@VEXEROOT`, `@DIR`, or absolute) is a warning when the
  path does not exist. A relative `#include "x.h"` is left alone: the C
  compiler finds it along its `-I` folders. **Go to Definition** on
  `C.name` opens the header that declares it, among the headers the
  module's files include. Turn the warning off with
  `vdev.cInterop.checkPaths`.

### v.mod

The `v.mod` file is checked as you type, with the rules of V's own reader:
`Module {`, values that are strings or arrays of strings, a version VPM
understands (`0.1.0`), each field once. A field V does not know is only a
hint, not an error: V keeps it. A dependency that is not
installed is a warning with **Install** as its quick fix. Point at a field
to see what it means, or at a dependency to see where it is installed. Field
names complete at the start of a line, and installed modules complete inside
`dependencies: ['`.

### Web apps (veb)

When a V file imports `veb` (or `vweb`), the **Routes** view lists its
routes as veb reads them: `@['/path'; post]` sets the path and the
methods, a handler without attributes answers GET at `/<name>`, `index`
answers `/`, and a controller's routes carry the prefix it was registered
with. Next to each route you see its handler and its `file:line`. Click a
route to open its handler; the globe opens a GET route without parameters in
VS Code's Simple Browser (start the app first). The address is
`http://localhost:` plus the port the code passes to `veb.run`, else 8080;
set `vdev.routes.baseUrl` for another.

Snippets: `vebapp` (a whole app), `vebroute`, `vebparam`, `vebjson`,
`vebhtml` (`$veb.html()`) and `vebmiddleware`. HTML templates that use
V's directives (`@if`, `@for`, `@end`, `@include`, `@{value}`) get
colors for them; other HTML files are left as they are.

### When a feature answers slowly

Each answer runs the compiler on your program, about 0.3 s for a small one.
After the first hover in a file, VDev prepares the names around it in the
background, so the next hovers nearby are instant. The `V` item in the status
bar spins while the compiler runs; details go to the **VDev** output channel.

## Run, build and test

Every way to run V ends in the same command line, run as a VS Code task: each
command gets its own terminal, named after it, which is reused when you run
the command again, and the compiler's errors land in the Problems view.

| Where                  | What                                                                      |
| ---------------------- | ------------------------------------------------------------------------- |
| Above `fn main()`      | **Run** and **Debug** lenses (also at the top of a `.vsh` script)         |
| Side panel, Project    | Run, Debug, Build, Test, Watch, Check, Vet, Format, and the build profile |
| Command palette        | **VDev: Run**, **Build**, **Test Project**, **Watch**, **Check**, ...     |
| Terminal > Run Task... | The same commands, under **V**, to bind to keys or put in `tasks.json`    |

Run, Build and Watch take the program of the active file: the file alone, or
its folder when other `module main` files go with it (as `v run .` would).
Test, Check, Vet and Format take the whole project.

| Command | Runs                                                          |
| ------- | ------------------------------------------------------------- |
| Run     | `v [profile] run <program>`                                   |
| Build   | `v [profile] <program>`                                       |
| Test    | `v [profile] test .`                                          |
| Watch   | `v watch --clear [profile] run <program>`: runs again on save |
| Check   | `v -check .`: errors without building                         |
| Vet     | `v vet .`                                                     |
| Format  | `v fmt -w .`: every file of the project                       |

### Build profiles

A profile is a set of compiler options for Run, Build, Test and Watch. Pick
one in the panel or with **VDev: Select Build Profile**; the choice is kept
per workspace. Built in: **Default** (V's defaults), **Debug** (`-g`) and
**Release** (`-prod`). Add your own in `vdev.profiles`:

```json
"vdev.profiles": [
	{ "name": "Windows", "os": "windows" },
	{ "name": "No GC", "gc": "none", "defines": ["trace_alloc"] },
	{ "name": "Clang release", "prod": true, "cc": "clang" }
]
```

Fields: `debug`, `prod`, `cc`, `os`, `gc`, `autofree`, `defines` (each one
`-d`) and `args` (any other option). A profile named like a built-in
replaces it.

### Tasks in tasks.json

```json
{
	"type": "vdev",
	"command": "run",
	"target": "cmd/tool",
	"profile": "Release",
	"args": ["--verbose"],
	"problemMatcher": ["$vdev"],
	"label": "Run the tool"
}
```

`command` is one of `run`, `build`, `test`, `watch`, `check`, `vet`, `fmt`.
VS Code takes the problem matcher of a `tasks.json` task from the file, so
add `"problemMatcher": ["$vdev"]` (and `"$vdev-notice"` for notices) to see
its errors in Problems.

## Tests

V tests show up in VS Code's **Testing** view: every `test_*` function of
every `_test.v` file, with run buttons in the editor gutter.

- **Run** runs `v -stats test <file>`, with `-run-only` when you run some
  functions only. A failed `assert a == b` opens a diff of both sides at the
  failing line.
- A test that panics is marked as an error with the panic message; the tests
  after it in the same file did not run and are marked as skipped.
- A file that does not build marks its tests as errors, with the compiler's
  message.
- **Debug** builds the test file with `-g` and debugs the chosen functions.
- **Run with Coverage** runs with `-coverage` and shows the result in VS
  Code's coverage view: lines and functions of your files (not the test files
  themselves).

**VDev: Toggle Test File** goes between `x.v` and `x_test.v`.
**VDev: Generate Tests for This File** adds a `test_<name>` stub for each
function and method that has none yet, creating `x_test.v` when needed.

## Debugging

VDev builds the program with `-g` and debugs it with GDB (14 or newer, which
speaks the Debug Adapter Protocol through `gdb -i=dap`) or LLVM's `lldb-dap`.
No C/C++ extension is needed. Breakpoints, stepping and the call stack are in
your `.v` files.

- F5 without a `launch.json` debugs the program of the active V file; the
  **Debug** lens and the panel do the same.
- V strings, arrays and maps are shown as values (`"hello"`, `len=3 cap=3`
  with the elements, `len=2` with `["bob"] = 42`). V's generated C does not
  record the type of array elements, so they are shown by size: strings,
  integers, and structs as groups of 8-byte words.
- A panic stops in the debugger at the panic, with the stack that led to it
  (`-d panics_break_into_debugger`).
- **Windows**: TCC and MSVC write no debug information GDB or LLDB can read,
  so debug builds use `clang`, else `gcc`, from `PATH`. LLVM-MinGW
  (`winget install MartinStorsjo.LLVM-MinGW.UCRT`) brings both clang and
  `lldb-dap`.

A `launch.json` entry:

```json
{
	"type": "v",
	"request": "launch",
	"name": "Debug the tool",
	"program": "${workspaceFolder}/cmd/tool",
	"args": ["--verbose"],
	"cwd": "${workspaceFolder}",
	"env": { "VDEBUG": "1" },
	"buildArgs": ["-d", "trace"],
	"stopOnEntry": false
}
```

`program` is a `.v` file, a `.vsh` script, a folder, or a `_test.v` file
(then `runOnly` picks test functions).

## The side panel

Click the V icon in the activity bar. It has four parts: the **Panel**
(tabs of buttons), the **Project** view, the **TODOs** view and, in a veb
app, the **Routes** view. Each can be collapsed, resized or dragged
elsewhere, like any VS Code view. The panel's title shows the VDev version;
the `i` and `?` buttons next to it open **About VDev** and this help.

| Tab         | Shows                                                                  |
| ----------- | ---------------------------------------------------------------------- |
| Actions     | The build profile and every button: Run, Build, Test, ..., the modules |
| Environment | The Doctor and the paths and versions of the toolchain                 |
| V Repo      | Only inside a checkout of `vlang/v`: rebuild and test the compiler     |

The panel remembers the last tab you used in each workspace and highlights
the last button you pressed. Each button runs in its own terminal, named
after it: two buttons can run side by side, and pressing a button again
reuses its terminal once the previous run has finished.

### The Doctor

The Environment tab tells you whether this machine is ready for V. VDev
runs each tool to read its version, instead of trusting the settings.

| Check        | Passes when                                                               |
| ------------ | ------------------------------------------------------------------------- |
| V compiler   | `v version` answers                                                       |
| C compiler   | TCC (the one V ships), cc, gcc, clang or MSVC answers                     |
| Debug builds | Windows only: clang or gcc is on `PATH` (TCC and MSVC cannot be debugged) |
| Debugger     | GDB 14 or newer, or lldb-dap                                              |
| GDB          | Not on macOS: a GDB 14 or newer of its own (see below)                    |
| Git          | `git --version` answers (VPM installs modules with git)                   |

A failed check comes with advice. **Paths and versions** lists where each
tool is and what `v env` says (`VROOT`, `VMODULES`, `VTMP`...). **Copy**
puts the report on the clipboard as Markdown, ready for an issue; **V
Doctor** runs `v doctor` for V's own, longer report. **Refresh** probes
again; so does **VDev: Refresh Toolchain** and changing
`vdev.executablePath`.

The `V 0.5.2` item in the status bar opens the Doctor, and shows a warning
sign when a check failed.

#### A GDB of its own

Debugging works with lldb-dap alone, but VDev's GDB printers and the
richest debugging come with GDB. The **GDB** check warns when there is no
GDB, when it is too old, or when the GDB found came with another program
(Inkscape, GIMP...): that one works, but the program's next update can
change or remove it. VDev also shows this once per session as a
notification, with **Don't Show Again**.

On Windows, install one for V:

1. MSYS2: `winget install MSYS2.MSYS2`, then, in the **MSYS2 UCRT64**
   shell, `pacman -S mingw-w64-ucrt-x86_64-gdb`. VDev finds it in
   `C:\msys64\ucrt64\bin` (also `clang64` and `mingw64`) without it
   being on `PATH`, and prefers it to a borrowed GDB.
2. Or WinLibs: `winget install BrechtSanders.WinLibs.POSIX.UCRT`, which also
   puts its gcc on `PATH`.
3. Or set `vdev.debug.gdbPath`.

On Linux, install your distribution's `gdb` package.

### The toolchain

**Rebuild V** runs `v self`: it rebuilds the compiler from its own folder
(your fork, for example), and VDev picks up the new version when it
finishes. **Update V** (`v up`, which pulls the latest vlang/v first) is hidden
unless you turn on `vdev.tools.allowVUp`, and asks before it runs.

### Modules

VPM is V's package manager. `v install <name>` downloads a module into a
shared folder (`VMODULES`, else `~/.vmodules`), and from then on every V
project on this machine can `import` it.

Under **Installed with VPM**, the Actions tab lists these modules: the name,
the version and, below it, the module's description. Each row has:

- **Update**: `v update <name>`, the module's latest version.
- **Used by**: `v why <name>`, which project or module requires it. Useful
  before removing a module you do not remember installing.
- **Remove**: `v remove <name>`, which deletes its folder (it asks first).

The folder is shown under the list. Above it:

| Button      | Runs                                                 |
| ----------- | ---------------------------------------------------- |
| Install...  | `v install <name>`: a vpm.vlang.io name or a git URL |
| Search...   | `v search <words>`                                   |
| Outdated    | `v outdated`                                         |
| Upgrade All | `v upgrade`                                          |

They run from the workspace folder, so VPM records the project's
dependencies next to its `v.mod`. The list and the Project view refresh when
one of them finishes.

### Create, explore, measure, convert, report

The other buttons of the Actions tab, by section. Each one is also a
command (`VDev: ...` in the Command Palette).

| Button          | What it does                                                                                                                  |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| New Project...  | `v new` in a folder you pick: a program, a library, a veb web app, or a `gg` window; then open it                             |
| Init Here...    | `v init` in the open folder: `v.mod`, `main.v`, git                                                                           |
| Scratch File    | A V file outside the project, kept between sessions; Run works on it as on any file                                           |
| Module Docs     | `v doc` of the active file's module, or of any module by name, in the Markdown preview                                        |
| Library Docs    | The whole V library as HTML, built once per V version (a minute or two) and opened in the browser, offline                    |
| Find Symbol...  | `v where`: where a `fn`, `method`, `struct`... is declared, in the project and the V library                                  |
| REPL            | `v repl` in a terminal. **Send to V REPL** (editor context menu) sends the selection, or the line                             |
| Generated C     | The C V makes of the active program, beside it, at the function under the cursor                                              |
| Profile         | Runs the program with `-profile`, then a table of its functions: calls, own time, total time; click one to open it            |
| Compile Timings | `v -show-timings`: how long each compiler stage takes                                                                         |
| Compare...      | `v repeat`: two command lines, several runs each, with statistics                                                             |
| JSON to Struct  | V structs for the JSON selected, open or copied, with `@[json: '...']` where names differ, ready for `json2.decode`           |
| Embed Files...  | `v bin2v`: files as a V module of byte arrays                                                                                 |
| C to V...       | `v translate` (c2v) on a C file; V downloads and builds c2v the first time. Also in the Explorer's context menu on `.c` files |
| Image to SVG... | Only with `vdev.vectorize.enabled`: trace an image into an SVG (see Extras)                                                   |
| Reduce...       | `v reduce`: the smallest program that still gives the same compiler error, for a bug report                                   |
| Bug Report      | `v bug` with the active file: it asks what you expected, then opens the prefilled issue for vlang/v in your browser           |
| Playground      | Opens play.vlang.io with the file or the selection. The code goes in the address; it is stored there only if you press Share  |
| Agent Skills... | `v skills`: add the skills V bundles for coding agents to the project (or for all projects), update or remove them            |

### The V Repo tab

It appears when a workspace folder is a checkout of `vlang/v` or of a fork.
Everything runs with **the checkout's own compiler** (`v.exe` or `v` at its
root), each command in its own terminal; findings go to Problems.

| Button         | What it does                                                                                                    |
| -------------- | --------------------------------------------------------------------------------------------------------------- |
| Rebuild        | `v self`: the checkout's compiler, rebuilt with itself                                                          |
| Test Compiler  | `v test-self`: the tests of the compiler and of the V library                                                   |
| Full Suite     | `v test-all`: the long list of checks CI runs for V itself                                                      |
| Build Tools    | `v build-tools`: every tool in `cmd/tools`                                                                      |
| Build Examples | `v build-examples`: every program in `examples/`                                                                |
| Clean Code     | `v test-cleancode`: `v vet` and the format checks over the files CI checks                                      |
| Format Check   | `v test-fmt`: every `.v` file of the checkout is formatted                                                      |
| Markdown Check | `v check-md`: the active `.md` file, or the whole checkout (errors only, as CI); problems in Problems           |
| Vet vlib       | `v vet vlib`: hints over the V library, in Problems                                                             |
| Missing Docs   | `v missdoc`: public functions without a doc comment in the active file's folder (or all of `vlib`), in Problems |
| Fetch Upstream | `git fetch` from the remote that points at vlang/v. Nothing is merged or pushed                                 |
| Fmt Hook       | `v git-fmt-hook`: installs or updates the pre-commit hook that formats `.v` files; removes it when installed    |
| Bisect...      | Finds the commit that broke a check (below)                                                                     |

Under the buttons, the tab says how far the checkout is behind and ahead of
`upstream/master` (read from git, without the network; Fetch Upstream
updates it) and whether the fmt hook is installed.

#### Bisecting a regression

Something works in an old V and fails now. **Bisect...** asks for:

1. **The check**: a command run in the folder of the old V, whose compiler is
   `./v`. It starts as `./v run "<the active file>"`. Exit code 0 means
   good, 125 means "this V cannot tell" and anything else means bad, as with
   `git bisect run`.
2. **A good commit**: one of the recent tags, or any commit.
3. **A bad commit**: `HEAD` unless you say otherwise.

VDev builds `cmd/tools/oldv.v` once, out of the checkout, and lists the
commits between the two (`git rev-list --first-parent`). For each commit
`oldv` builds that V from the C sources of `vlang/vc` in its own cache
folder, cloning the history from your checkout: **your checkout and its
branch are never touched**. The first run fills `oldv`'s cache with `vlang/v` and `vlang/vc` from GitHub; each step
then takes about a minute.

It checks both ends first, so a check that fails on the good commit (or an
`oldv` that cannot build V on this machine) is reported instead of blaming a
wrong commit. Then it halves the range; commits that cannot be built are
stepped around. The tab shows the progress, with **Stop**; at the end it
names the first bad commit, with **Open** on GitHub.

`oldv` needs `git`, `wc`, `make` and a C compiler. On Windows, `wc` comes
with Git for Windows and `make` with MSYS2 (`pacman -S make`); VDev finds
both in their folders even when they are not on `PATH`. When `cc` is not
on `PATH`, VDev passes `--cc gcc`.

### Agents (MCP)

VDev offers `v mcp serve` to VS Code's agents as the **V compiler** MCP
server: it answers what a file declares, what does not compile, where a
name is used and what a library function takes, from the compiler itself.
It appears in VS Code's list of MCP servers, which asks before starting it.
`vdev.agents.mcp` turns it off; `vdev.agents.mcpReadOnly` starts it with
`--read-only`, so none of its tools can change a file.

### Your own buttons

`vdev.actions` adds buttons; it never replaces the built-in ones. Each runs
a shell command (`run`), opens a URL (`open`) or opens a file of the
project (`file`):

```json
"vdev.actions": [
	{ "label": "Serve", "run": "v run . --port 8080" },
	{ "label": "V docs", "open": "https://docs.vlang.io" },
	{ "label": "Notes", "file": "NOTES.md", "tooltip": "My notes" }
]
```

`tab` is `Actions` (the default) or `V Repo`. To hide a built-in button,
name it as `Tab: Label` in `vdev.hiddenActions`, e.g.
`["Actions: Watch", "Actions: V Doctor"]`. The old tab names `Project` and
`Tools` are still read as `Actions`.

### The Project view

- The project's `v.mod`: name and version; hover for the description,
  license and repository; click to open it.
- **Modules**: every folder with V files, as a tree from the project root,
  so programs with the same `module main` are told apart by their folder. A
  module folder shows its import path (or `main`) beside its name and opens
  to its files; folders with no V files of their own are merged with the
  next one (`examples/web`).
- **Dependencies** from `v.mod`, each with its installed version, or a
  warning when it is not installed. Right-click for **Install**,
  **Update**, **Used by** or **Remove**. A dependency counts as installed when
  it is in the project's `modules` folder (`v install --local`) or in
  `VMODULES`.

The view follows new, deleted and renamed files, and changes to `v.mod`.

### Duplicate functions

**Duplicates** (Actions tab, or **VDev: Find Duplicate Functions**) reads
every function of the project, groups the ones that look alike and opens a
report in the Markdown preview. It only makes suggestions: no file is
changed, and no code leaves the machine. A project of a few hundred files
takes a second; the whole of `vlang/v` (47 000 functions) about fifteen,
with a Cancel button.

Two functions are alike when they match on 85% of their structure (the kind
of each token) and 70% of their names and literals. Local variable names do
not count.

| Class     | What it is                                                                  |
| --------- | --------------------------------------------------------------------------- |
| identical | the same tokens and names: only the local variables differ                  |
| literal   | only literals differ: they are a parameter                                  |
| variant   | the same structure, with other names                                        |
| similar   | almost the same structure                                                   |
| homonym   | the same name in another file with another body, sharing calls and literals |

Each group lists where its functions are (click to open the file at that
line), both scores, whether they call the same functions, the side effects
found (database, network, clock, random, screen, file), the differences name
by name, and where the merged function could go. The report opens with
**Start with these**, the groups that move as they are, then **Files that
copy each other**. Two copies that call a function of their own module
(`notify` in two folders) are not one function yet: the report says so.

Left out: `_test.v` files, `tests`/`testdata`, generated and vendored files
(`thirdparty`, `vendor`), VPM's `modules`, functions under 40 tokens, and
platform variants of one file (`os_windows.c.v` and `os_nix.c.v`,
`atomics.amd64.v` and `atomics.i386.v`), which repeat by design.

It does not find the same logic written another way, repeated blocks
inside functions that differ as a whole, SQL or C. Side effects are guessed
from the names of the functions called, so "none found" does not prove a
function is pure.

A group that stays as it is goes in `.vdev/duplicates.json` at the project
root, with the id the report gives it, a verdict and the reason:

```json
{ "decisions": [{ "id": "0123456789ab", "verdict": "keep", "reason": "differ on purpose" }] }
```

The verdict is `keep`, `false` (not alike after all) or `domain` (alike by
the shape of the problem). The id comes from the functions' text: when one
of them changes, the group shows up again and the old decision is reported
as outdated.

### The TODOs view

Every `TODO`, `FIXME`, `HACK`, `NOTE` and `XXX` in the comments of the
project's V files, by file; click one to go there. A marker counts only as
the first word of a comment (`// TODO: ...`, `/* FIXME ... */`, or a line
of a block comment), and only in capitals: the word in a string, a URL or a
sentence ("see the TODO list") is not a task. An owner in parentheses is
allowed: `// TODO(alex): ...`.

The project is read the first time the view is shown (a few seconds for
the whole `vlang/v` repository, without blocking the editor); after that,
saving a file updates only that file. The view's badge shows the count.
Change the words in `vdev.todos.markers`.

## Extras (off by default)

Each one is turned on by a setting.

### Markdown, checked like `v check-md`

With `vdev.markdown.check` on, Markdown files are checked as you type the
way `v check-md` checks the Markdown of vlang/v in its CI, so what passes
here passes there:

- **Line length**, in bytes as V counts them: 100 for prose (an error), 120
  in code blocks and ` ```v ` examples, 160 in tables, 250 after `https` in a
  line with a link (warnings).
- **Anchors**: `[text](#anchor)` with no heading or `<a id="anchor"/>` to go
  to, or with two of them. Anchors come from headings the way `check-md`
  makes them (`## Hello, World` is `#hello-world`).
- **The words after ` ```v `**: `compile`, `cgen`, `globals`, `live`,
  `shared`, `failcompile`, `oksyntax`, `okfmt`, `badsyntax`, `nofmt`, and
  `ignore` or `wip` alone. Any other word is an error, as in `check-md`.
- **Examples `v fmt` would change**: checked when the file opens and when it
  is saved (each example once a session, four at a time). The quick fix
  **Format this example with v fmt** rewrites it; **VDev: Format the V
  Examples of This Markdown File** does them all. Examples marked `nofmt`,
  `ignore`, `wip` or `badsyntax` are left alone.

Files that `check-md` skips are skipped here too: those matched by a
`.vcheckignore` (in the file's folder or any folder up to the repository
root), changelogs, and `thirdparty` and `testdata` folders.

Compiling the examples is left to `v check-md` itself (in the V Repo tab,
**Markdown Check**): it takes seconds per example.

General Markdown style (blank lines around lists, a language on every code
block...) is not checked: vlang/v does not follow those rules, and
extensions such as markdownlint already do it.

### Image to SVG

With `vdev.vectorize.enabled` on, **Image to SVG...** appears in the Actions
tab (Convert), in the Command Palette and in the Explorer's context menu on
PNG, JPEG, WebP, GIF, BMP and AVIF files. Type a file name (`icon.png`) or a
path; a bare name is searched in the workspace.

The panel shows the original and the vector side by side, over a
checkerboard so you can see the background is transparent:

| Control                      | What it does                                                             |
| ---------------------------- | ------------------------------------------------------------------------ |
| Colors                       | `1` traces one flat silhouette (line art); more gives a layer per color  |
| Background threshold         | How far from the background color a pixel must be to count as art        |
| Detail                       | Largest error, in pixels, of the simplified curve; `0` keeps every point |
| Minimum area                 | Specks smaller than this (px²) are dropped                               |
| Drop what touches the border | Removes the frame of a square icon and keeps the drawing inside          |
| No base silhouette           | With several colors, no solid shape under the color layers               |
| Silhouette color             | With one color, its fill; **automatic** uses the art's mean color        |

**Save SVG...** writes the file (next to the image by default); **Copy**
puts the SVG on the clipboard. Images over 2.2 megapixels are scaled down
for tracing. The starting values come from `vdev.vectorize.colors`,
`vdev.vectorize.threshold`, `vdev.vectorize.detail` and
`vdev.vectorize.minArea`.

### Themes

**VDev Dark** and **VDev Light** (Preferences: Color Theme) use the colors
of V's documentation: navy and steel blue, with a peach accent. Keywords are
orange, functions gold, strings green and fields lilac in the dark theme;
the light theme uses deeper tones of the same idea.

Both give V's own syntax its own colors: compile-time code (`$if`, `$for`,
`$embed_file`, `@FN`, `@VMODROOT`...), attributes (`@[heap]`,
`@['/path'; post]`), C interop (`C.` and `#flag`/`#include`), module names,
and `?` and `!`. In V HTML templates, `@if`, `@for` and `@include` get the
compile-time color. Other themes still color these, as keywords and
preprocessor lines (`keyword.control.comptime.v`, `meta.preprocessor.v`...).

The **Dark** / **Light** button at the right of the status bar switches
between the two (also **VDev: Switch Between VDev Dark and Light**). From
another theme it picks the VDev theme of the same kind.

## Settings

| Setting                          | Default | Meaning                                                 |
| -------------------------------- | ------- | ------------------------------------------------------- |
| `vdev.executablePath`            | empty   | Path to `v`. Empty: the first `v` on `PATH`             |
| `vdev.diagnostics.enabled`       | on      | Show the compiler's errors and warnings                 |
| `vdev.diagnostics.onType`        | on      | Also check while typing, not only on open and save      |
| `vdev.diagnostics.delay`         | 800     | Milliseconds without typing before checking again       |
| `vdev.inlayHints.variableTypes`  | on      | Types of `:=` variables                                 |
| `vdev.inlayHints.parameterNames` | off     | Parameter names before call arguments                   |
| `vdev.compiler.defines`          | `[]`    | `-d` flags for the checks, e.g. `["trace"]`             |
| `vdev.compiler.extraArgs`        | `[]`    | More compiler arguments for the checks, e.g. `-gc none` |
| `vdev.stringPaths`               | on      | Complete file names in strings that name a file         |
| `vdev.profiles`                  | `[]`    | Your build profiles (see Build profiles)                |
| `vdev.codeLens`                  | on      | Run and Debug above `fn main()`                         |
| `vdev.debug.adapter`             | auto    | `gdb`, `lldb`, or `auto` (GDB first; LLDB on macOS)     |
| `vdev.debug.cc`                  | auto    | C compiler of debug builds; `auto` picks one on Windows |
| `vdev.debug.gdbPath`             | empty   | Path to `gdb`. Empty: the first on `PATH`               |
| `vdev.debug.lldbDapPath`         | empty   | Path to `lldb-dap`. Empty: the first on `PATH`          |
| `vdev.actions`                   | `[]`    | Your own panel buttons (see Your own buttons)           |
| `vdev.hiddenActions`             | `[]`    | Built-in buttons to hide, as `Tab: Label`               |
| `vdev.tools.allowVUp`            | off     | Show Update V (`v up`) in the Actions tab               |
| `vdev.todos.markers`             | 5 words | Words the TODOs view looks for                          |
| `vdev.cInterop.checkPaths`       | on      | Warn about `#include`/`#flag` paths that do not exist   |
| `vdev.routes.baseUrl`            | empty   | Where the veb app answers, for the Routes view          |
| `vdev.newProject.agentsMd`       | off     | New Project and Init Here also write `AGENTS.md`        |
| `vdev.agents.mcp`                | on      | Offer `v mcp serve` to VS Code's agents                 |
| `vdev.agents.mcpReadOnly`        | off     | Start it with `--read-only`                             |
| `vdev.markdown.check`            | off     | Check Markdown like `v check-md` (see Extras)           |
| `vdev.vectorize.enabled`         | off     | Show Image to SVG (see Extras)                          |
| `vdev.vectorize.colors`          | 1       | Colors Image to SVG starts with                         |
| `vdev.vectorize.threshold`       | 0.28    | Background threshold it starts with                     |
| `vdev.vectorize.detail`          | 0.5     | Detail it starts with                                   |
| `vdev.vectorize.minArea`         | 12      | Minimum area it starts with                             |

Inlay hints as a whole follow VS Code's own `editor.inlayHints.enabled`.
To format on save, use VS Code's `editor.formatOnSave`; to organize imports
on save, add `"source.organizeImports": "explicit"` to
`editor.codeActionsOnSave`.

## Choosing the compiler

VDev uses the first `v` on `PATH`. To use another one, set
`vdev.executablePath`, for example to `${workspaceFolder}/v` or `~/v/v`.
**Rebuild V** in the Actions tab refreshes VDev by itself; after rebuilding V
elsewhere, run **VDev: Refresh Toolchain**.

## Conflict with the official V extension

VDev and the official V extension (`vlanguage.vscode-vlang`) both register
the `v` language, its grammar and `.v` files, so with both on you get every
hover, completion and error twice. VDev does not try to share the work: when
it finds the official extension enabled, it warns you once per workspace.
Click **Show Extension** in the warning, then **Disable (Workspace)** on the
official extension. **Don't Warn Again** stops the warning everywhere.
