# VDev

A complete V development environment for VS Code, driven by the V compiler
itself. **Early work in progress**: this is phase 3; the language features, running,
testing, debugging and the side panel work.

> VDev is a working name. The final name will be chosen by the V community.

## Principles

- **The compiler is the engine.** Language features ask `v` directly; no
  separate language server is required.
- **Nothing VS Code already does.** Testing, coverage, tasks and debugging use
  the native VS Code views; VDev only feeds them.
- **Only in V projects.** VDev stays out of JSON, C or HTML files elsewhere.
- **Windows first, Linux next.** Every feature is tested on Windows and Linux;
  macOS should work.

## What works today

- Language features from the V compiler, no language server: diagnostics
  while typing, hover with doc comments, go to definition and type
  definition, call hierarchy, references, rename, signature help, completion,
  inlay hints, quick fixes for imports, organize imports, fill struct fields,
  `v fmt` formatting, outline, workspace symbols, folding, number hover, and
  file names inside strings that name a file. See [HELP.md](HELP.md).
- Run, Build, Test, Watch, Check, Vet and Format as VS Code tasks, with build
  profiles (`-g`, `-prod`, `-cc`, `-os`, `-gc`, `-d`...) and Run/Debug lenses
  above `fn main()`.
- V tests in VS Code's Testing view, with debug and coverage.
- Debugging with GDB 14+ or lldb-dap, no C/C++ extension needed, with pretty
  printers for V strings, arrays and maps.
- Syntax highlighting and snippets for `.v`, `.vsh` and `v.mod`.
- A VDev icon in the activity bar with a side panel: the Actions tab has the
  build profile and every button (commands, Rebuild V, the VPM modules,
  your own buttons); the Environment tab has the Doctor (is this machine
  ready for V?) and the paths and versions of the toolchain. Inside a checkout of `vlang/v` (or a fork), the V
  Repo tab rebuilds and tests the compiler, runs the checks CI runs
  (results in Problems), fetches vlang/v, installs the fmt hook and bisects
  a regression with `oldv`.
- The Project view (`v.mod`, modules, dependencies) and the TODOs view
  (markers in V comments only).
- One status bar item with the V version in use; it opens the Doctor.
- A warning when the official V extension (`vlanguage.vscode-vlang`) is also
  enabled: both handle `.v` files, so disable it in the workspace.
- The help (`?` in the panel title) opens in its own tab.
- Extras, each off until its setting is on: Markdown checked as you type the
  way `v check-md` checks vlang/v (line length, anchors, ` ```v ` words,
  examples `v fmt` would change, with a fix), and Image to SVG (icons and
  sprites for `gg` and `ui`).
- The VDev Dark and VDev Light themes, with colors for V's compile-time code,
  attributes and C interop.

## Settings

| Setting               | Default | Meaning                                                                            |
| --------------------- | ------- | ---------------------------------------------------------------------------------- |
| `vdev.executablePath` | empty   | Path to `v`. Empty: the first `v` on `PATH`. Accepts `~` and `${workspaceFolder}`. |

The settings of the language features (`vdev.diagnostics.*`,
`vdev.inlayHints.*`, `vdev.compiler.*`, `vdev.stringPaths`) are listed in
[HELP.md](HELP.md#settings).

## Building from source

```sh
npm install
npm test             # typecheck, lint, format check, unit tests
npm run test:vscode  # end-to-end checks in a real VS Code
npm run test:engine  # the language features, in a real VS Code with a real V
npm run test:run     # run, tasks, Testing view, coverage, GDB and lldb-dap sessions
npm run test:vrepo   # the V Repo tab, on a checkout of vlang/v (V_CHECKOUT, default ../vlang)
npm run package      # produces dist/v-dev-<version>.vsix
code --install-extension dist/v-dev-0.0.11.vsix
```

## License

GPL-3.0-only. See [LICENSE](LICENSE) and, for third-party material such as the
V logo and the syntax grammar, [NOTICE.md](NOTICE.md). The debugger pretty
printers (`debug/`) are VDev's own.
