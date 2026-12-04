# Working on VDev

Rules for anyone (human or agent) changing this repository.

- **Everything user-facing is English**: UI text, settings, commands, docs.
- **Nothing VS Code already does.** Use the native APIs (Testing, Coverage,
  Tasks, Debug, Problems, MCP); do not redraw their views. A feature that an
  established extension covers (e.g. Error Lens) is not added.
- **Only in V projects.** Commands and menus carry a `when` clause that keeps
  them out of non-V files and workspaces.
- **Probe, never assume; degrade quietly.** A tool's version comes from running
  it. A missing tool is a result with advice, never an exception.
- **No `vscode` in `src/core/`.** Logic lives there, tested with `node --test`,
  so it can later serve a language server for other editors.
- **Licensing.** VDev is GPL-3.0-only. `vlang/vscode-vlang` is GPL-2.0-only,
  which cannot be combined with GPL-3.0: copy only files that still carry its
  MIT license, or code whose authors agree to relicense it. Record every
  third-party source in `NOTICE.md`.
- **Before a commit:** `npm test`; for anything touching activation, views or
  commands, also `npm run test:vscode`; for the language features (`src/core/`
  engine, `src/language/`), also `npm run test:engine`; for running, tasks,
  tests and debugging (`src/run/`, `debug/`), also `npm run test:run` (it
  needs GDB 14+ and lldb-dap on PATH to cover both debuggers); for the V Repo
  tab (`src/vrepo/`), also `npm run test:vrepo` on a built checkout of vlang/v.
- **Webview scripts that need a bundle live in `webview/`** (DOM types, their
  own `tsconfig.json`); `npm run build` bundles them to `dist/`. What they
  compute stays in `src/core/`, tested there.
- **Extras stay off until their setting is on** (`vdev.markdown.check`,
  `vdev.vectorize.enabled`): a command, menu or button of an extra carries
  that setting in its `when`.
- **Language features live in `src/core/engine.ts`** (no `vscode`, positions
  are zero-based lines and UTF-16 characters); `src/language/` only converts
  to and from VS Code objects.
- **Everything that runs `v` for the user goes through a task** (`src/run/vtasks.ts`):
  one terminal per command, errors through the `$vdev` problem matcher. Command
  lines are built in `src/core/vCommands.ts` only.
- **Debugger printers read fields by name**, never by offset: V changes field
  widths between versions.
- **Windows first**: paths with spaces, `v.exe`, `PATHEXT`, CRLF.
