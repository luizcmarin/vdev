# VDev Help

VDev is in phase 3: the V language features work, and so do running,
testing, debugging, the side panel with the Doctor and the modules, and the
Project and TODOs views.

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
understands (`0.1.0`), each field once. A field V does not know is kept by
V, and VDev says so without calling it an error. A dependency that is not
installed is a warning with **Install** as its quick fix. Point at a field
for what it means, or at a dependency for where it is installed. Field names
complete at the start of a line, and installed modules complete inside
`dependencies: ['`.

### Web apps (veb)

When a V file imports `veb` (or `vweb`), the **Routes** view lists its
routes as veb reads them: `@['/path'; post]` sets the path and the
methods, a handler without attributes answers GET at `/<name>`, `index`
answers `/`, and a controller's routes carry the prefix it was registered
with. Click a route to open its handler; the globe opens a GET route without
parameters in VS Code's Simple Browser (start the app first). The address is
`http://localhost:` plus the port the code passes to `veb.run`, else 8080;
set `vdev.routes.baseUrl` for another.

Snippets: `vebapp` (a whole app), `vebroute`, `vebparam`, `vebjson`,
`vebhtml` (`$veb.html()`) and `vebmiddleware`. HTML templates that use
V's directives (`@if`, `@for`, `@end`, `@include`, `@{value}`) get
colors for them; other HTML files are left as they are.

### When a feature answers slowly

Each answer runs the compiler on your program, about 0.3 s for a small one.
After the first hover in a file, VDev asks in the background about the names
around it, so the next hovers nearby are instant. The `V` item in the status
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

Click the V icon in the activity bar. It has three parts: the **Panel**
(tabs of buttons), the **Project** view and the **TODOs** view. Each can be
collapsed, resized or dragged elsewhere, like any VS Code view.

| Tab     | Shows                                                       |
| ------- | ----------------------------------------------------------- |
| Project | The build profile, then Run, Debug, Build, Test, Watch, ... |
| Tools   | The Doctor, Rebuild V, and the modules VPM installed        |
| V Repo  | Only inside a checkout of `vlang/v`; arrives in phase 5     |

The panel remembers the last tab you used in each workspace, and marks the
last button you pressed. Each button runs in a terminal of its own, named
after it: two buttons run side by side, and pressing a button again reuses
its terminal once its command has finished.

### The Doctor

The top of the Tools tab answers "is this machine ready for V?". Each tool
is run to learn its version; nothing is guessed from settings.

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
change or remove it. VDev says this once a session in a notification too,
with **Don't Show Again**.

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

**Rebuild V** runs `v self`: it rebuilds the compiler from the V folder it
lives in, such as your own fork, and VDev reads the new version when it
ends. **Update V** (`v up`, which pulls the latest vlang/v first) is hidden
unless you turn on `vdev.tools.allowVUp`, and asks before it runs.

### Modules

The Tools tab lists the modules VPM installed (in `VMODULES`, else
`~/.vmodules`), with **Update**, **Why** (`v why`: who depends on it) and
**Remove** (asks first) on each. Above the list:

| Button      | Runs                                                 |
| ----------- | ---------------------------------------------------- |
| Install...  | `v install <name>`: a vpm.vlang.io name or a git URL |
| Search...   | `v search <words>`                                   |
| Outdated    | `v outdated`                                         |
| Upgrade All | `v upgrade`                                          |

They run from the workspace folder, so VPM records the project's
dependencies next to its `v.mod`. The list, and the Project view, are read
again when one of them ends.

### Create, explore, measure, convert, report

The rest of the Tools tab, by section. Each button is also a command
(`VDev: ...` in the Command Palette).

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
| Reduce...       | `v reduce`: the smallest program that still gives the same compiler error, for a bug report                                   |
| Bug Report      | `v bug` with the active file: it asks what you expected, then opens the prefilled issue for vlang/v in your browser           |
| Playground      | Opens play.vlang.io with the file or the selection. The code goes in the address; it is stored there only if you press Share  |
| Agent Skills... | `v skills`: add the skills V bundles for coding agents to the project (or for all projects), update or remove them            |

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
	{ "tab": "Project", "label": "Serve", "run": "v run . --port 8080" },
	{ "tab": "Tools", "label": "V docs", "open": "https://docs.vlang.io" },
	{ "label": "Notes", "file": "NOTES.md", "tooltip": "My notes" }
]
```

`tab` is `Project` (the default) or `Tools`. To hide a built-in button,
name it as `Tab: Label` in `vdev.hiddenActions`, e.g.
`["Project: Watch", "Tools: V Doctor"]`.

### The Project view

- The project's `v.mod`: name and version; hover for the description,
  license and repository; click to open it.
- **Modules**: every folder with V files, by import path, with its files.
- **Dependencies** from `v.mod`, each with its installed version, or a
  warning when it is not installed. Right-click for **Install**,
  **Update**, **Why** or **Remove**. A dependency counts as installed when
  it is in the project's `modules` folder (`v install --local`) or in
  `VMODULES`.

The view follows new, deleted and renamed files, and changes to `v.mod`.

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
| `vdev.tools.allowVUp`            | off     | Show Update V (`v up`) in the Tools tab                 |
| `vdev.todos.markers`             | 5 words | Words the TODOs view looks for                          |
| `vdev.cInterop.checkPaths`       | on      | Warn about `#include`/`#flag` paths that do not exist   |
| `vdev.routes.baseUrl`            | empty   | Where the veb app answers, for the Routes view          |
| `vdev.newProject.agentsMd`       | off     | New Project and Init Here also write `AGENTS.md`        |
| `vdev.agents.mcp`                | on      | Offer `v mcp serve` to VS Code's agents                 |
| `vdev.agents.mcpReadOnly`        | off     | Start it with `--read-only`                             |

Inlay hints as a whole follow VS Code's own `editor.inlayHints.enabled`.
To format on save, use VS Code's `editor.formatOnSave`; to organize imports
on save, add `"source.organizeImports": "explicit"` to
`editor.codeActionsOnSave`.

## Choosing the compiler

VDev uses the first `v` on `PATH`. To use another one, set
`vdev.executablePath`, for example to `${workspaceFolder}/v` or `~/v/v`.
**Rebuild V** in the Tools tab refreshes VDev by itself; after rebuilding V
elsewhere, run **VDev: Refresh Toolchain**.

## Another V extension is enabled

VDev and the official V extension both handle `.v` files. Use **Show
Extension** in the warning, then **Disable (Workspace)** on the V extension.
