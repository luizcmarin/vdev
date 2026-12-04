# Contributing to VDev

Thanks for helping. VDev is young, and reports from real projects are the
most useful contribution.

## Reporting bugs and ideas

- Use the [issue forms](https://github.com/luizcmarin/vdev/issues/new/choose).
  For a bug, paste the Doctor's report (the **Copy** button in the
  Environment tab).
- Report problems in V itself (the compiler or vlib) to
  [vlang/v](https://github.com/vlang/v/issues).
- Report security problems privately, as described in [SECURITY.md](SECURITY.md).

## Changing the code

1. Read [AGENTS.md](AGENTS.md). It holds the rules every change follows: what
   VDev adds and what it leaves to VS Code, where logic lives (`src/core/`,
   with no `vscode` import), licensing, and which tests to run.
2. Fork, then create a branch from `main`.
3. Build and test:

    ```sh
    npm install
    npm test              # always
    npm run test:vscode   # activation, views, commands
    npm run test:engine   # language features
    npm run test:run      # run, tasks, tests, debugging
    ```

4. Add an entry to [CHANGELOG.md](CHANGELOG.md) for anything a user notices.
5. Open a pull request. CI runs the same suites on Windows and Linux.

## Style

- Everything user-facing is in English, in plain words.
- Code is formatted by Prettier (`npm run fmt`) and linted by ESLint.
- Windows comes first: paths with spaces, `v.exe`, CRLF.

## License

VDev is GPL-3.0-only. By contributing, you agree that your contribution is
licensed under the same terms. Do not copy code from GPL-2.0-only sources,
such as the current `vlang/vscode-vlang`. See [AGENTS.md](AGENTS.md).

## Code of conduct

This project follows the [Contributor Covenant](CODE_OF_CONDUCT.md).
