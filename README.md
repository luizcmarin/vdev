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
- A VDev icon in the activity bar with a side panel: the Project tab has the
  build profile and the commands; the Tools tab has the Doctor (is this
  machine ready for V?), Rebuild V (`v self`) and the VPM modules; your own
  buttons go in either. The V Repo tab, inside a checkout of `vlang/v`,
  comes next.
- The Project view (`v.mod`, modules, dependencies) and the TODOs view
  (markers in V comments only).
- One status bar item with the V version in use; it opens the Doctor.
- A warning when the official V extension (`vlanguage.vscode-vlang`) is also
  enabled: both handle `.v` files, so disable it in the workspace.
- The help (`?` in the panel title) opens in its own tab.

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
npm run package      # produces v-dev-<version>.vsix
code --install-extension v-dev-0.0.4.vsix
```

## License

GPL-3.0-only. See [LICENSE](LICENSE) and, for third-party material such as the
V logo and the syntax grammar, [NOTICE.md](NOTICE.md). The debugger pretty
printers (`debug/`) are VDev's own.
