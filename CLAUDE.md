# TintLog

VS Code extension that shows a read-only preview of a text file and renders its ANSI SGR sequences as colors and text styles. Extension ID `pawaretdev.tintlog`. It must also work in Cursor. No runtime dependencies, no network, no telemetry.

## Read first

- `README.md`: usage, commands, settings, supported sequences, limits, security claims, CI and release.
- `CHANGELOG.md`: what each version changed.
- `STATE.md` (local, not in git): open questions and parked work. Read it before you pick the next task.
- `REQUIREMENTS.md` (local, not in git): the original brief. It uses the old name "ANSI View" and the setting prefix `ansiView`. The build uses `tintlog`.

## Commands

```sh
npm test             # compile, then the unit tests (node --test, needs Node.js 21 or later)
npm run watch        # compile on change
npm run package      # build tintlog-<version>.vsix
VSCODE_BIN="/path/to/editor/binary" npm run test:host   # test inside a real extension host
```

- `code` on this machine is Cursor. For `VSCODE_BIN`, use the binary inside the app bundle of the editor.
- Run `test:host` with `env -u ELECTRON_RUN_AS_NODE` when the shell runs inside an Electron-based terminal. Without it the editor starts as plain Node.js.
- `test:host` uses its own profile in `.vscode-test/`. It writes to the system clipboard and puts back the text that was there.

## Layout

- `src/core/parser.ts`: state-machine ANSI parser and `toPlainText`. No `vscode` import.
- `src/core/colors.ts`: color resolver and the fixed dark and light palettes. No `vscode` import.
- `src/core/folds.ts`: which lines fold, for the color filter and for repeated lines. No `vscode` import.
- `src/render/html.ts`: parsed lines to an HTML page. No `vscode` import, no DOM.
- `src/extension.ts`: commands, one preview panel for each document, automatic refresh, settings.
- `src/test/*.test.ts`: unit tests. `src/test/host/index.ts`: the extension host test.
- `examples/demo.log`: fixture with real ESC bytes.

## Rules

Scope:

- TintLog is an ANSI SGR viewer, not a terminal emulator. Do not emulate cursor movement or screen clearing, and do not add syntax highlighting. Do not claim support in the README for a sequence that is not implemented.
- Do not add a runtime dependency or a bundler. Plain `tsc` to `out/` is enough.

Read-only:

- `src/extension.ts` must never edit or save a document and must never write a file. It reads documents through `vscode.workspace.openTextDocument`.

Security of the preview:

- The webview runs with `enableScripts: false` and `localResourceRoots: []`. The page has the CSP `default-src 'none'` and one style element with a nonce. Do not add a script, an inline `style` attribute or an external resource without a decision from Pawaret: the Security section of the README promises all of this.
- `enableCommandUris` is a list with the TintLog commands that the page needs, never `true`. A command that the page can call treats its arguments as untrusted. A path from a log opens only an existing file inside the workspace. An exported page has no command link.
- All text from the source goes through `escapeHtml`. Every CSS value comes from fixed strings, clamped numbers or an allow-list. Treat setting values as untrusted.

Parser:

- A newline always ends an escape sequence, also a broken one. The page has exactly one line element for each line of the source, with its source line number. A closed fold hides lines, but they stay in the page, so search finds them. Also, `toPlainText` parses each line alone. Keep this when you change the state machine.
- Only a real ESC character (U+001B) starts a sequence. The literal text `\x1b[31m` stays plain text.

Folds:

- The extension keeps which folds are open, because an update loads the page again and closes them.
- Copy Plain Text and Copy ANSI Source ignore folds and the color filter. They copy the whole source.

Automatic refresh:

- `schedule()` must not restart a pending timer. A restart on every event stops all updates of a log that keeps growing.
- A hidden preview does not render. It renders when it shows again.
- A file with no editor tab sends no document event. The file system watcher in `open()` covers that case, so do not remove it.

Settings:

- Every setting has the prefix `tintlog`. Add a new setting to `contributes.configuration` in `package.json` and to the settings table in the README, and read it in `src/extension.ts`.

## Tests

- New parser, color or render behavior gets a unit test in `src/test/`. New behavior of `src/extension.ts` gets a check in `src/test/host/index.ts`.
- After you write a test, break the code it covers once and confirm that the test fails.
- The host test must never edit `examples/demo.log`. Edit an untitled document or a file in a temporary folder.
- In the host test, wait with `waitFor`, not with a fixed sleep. The tab list and the preview update a moment after a command returns. Use `holds` where a change must not happen.
- Run the host test in VS Code and in Cursor before you report a change of `src/extension.ts` as done.
- A check that reads the preview page (colors, scroll position, find widget) works only in VS Code with `--remote-debugging-port`. Cursor refuses that flag. Name such a check as "not seen in Cursor" in the report.
- CI runs `npm test` and the packaging only. It does not run the host test.

## Changes and releases

- Add a CHANGELOG entry under **Unreleased** for each user-visible change.
- Put only measured figures in the README, with the conditions of the measurement.
- Commit messages follow Conventional Commits in English: `type(scope): subject`, imperative, lowercase, no trailing period. Release commits are `chore(release): x.y.z`.
- The Release workflow runs when `package.json` changes on `main`. If the version has no tag, it publishes to Open VSX and the VS Code Marketplace, then creates the tag `vx.y.z`. Do not push a tag and do not run `npm run publish:*` yourself.
- Do not commit `.vsix` files, `STATE.md` or `REQUIREMENTS.md`.

## Skills

- Load `vscode-extension-dev-verification` before you test the extension in an editor.
- Load `readme-authoring` before you change `README.md`.

## Ownership
This codebase is yours: what it's for and how it's built are your call, and you'll keep building on it.
