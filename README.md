# TintLog

Make raw terminal output readable.

TintLog is a VS Code extension that opens a read-only preview of a text file and renders its ANSI escape sequences as colors and text styles. It works in VS Code and in editors that support the VS Code Extension API, such as Cursor.

![A log file in the editor with raw escape sequences on the left, and its TintLog preview with colors on the right](images/preview.png)

A log file that looks like this in the editor:

    ␛[0;35mhttp␛[0m POST /api/users 200
    ␛[0;32minfo␛[0m User created successfully
    ␛[1;31merror␛[0m Database connection failed

shows `http` in purple, `info` in green and `error` in bold red in the preview. Text without ANSI formatting uses the default color of your theme.

TintLog is an ANSI SGR viewer and does not emulate a terminal. It never changes the source file.

## Usage

1. Open a file that contains ANSI escape sequences.
2. Run **TintLog: Open Preview to the Side** from the Command Palette. For `.log`, `.ansi`, `.ans` and `.out` files there is also a preview button in the editor title bar.
3. Edit the file, or let a program write to it. The preview updates by itself.

Each document has its own preview, so you can open several previews at the same time. A document that is not saved yet also works.

### Automatic refresh

The preview renders again 200 ms after a change of its source. Changes that arrive during that time share one render. A document that takes long to render waits longer, 4 times the duration of its last render. The preview follows edits in the editor and changes of the file on disk, also when no editor tab shows the file. The vertical scroll position stays the same after an update.

**TintLog: Refresh Preview** and the refresh button in the title bar of the preview render the preview immediately. To stop the automatic updates, set `tintlog.autoRefresh` to `false`.

### Automatic preview

Set `tintlog.autoPreview` to `true` to open the preview to the side by itself. TintLog checks a file or an unsaved document when its editor gets the focus, and opens the preview if the text contains an ANSI color or text style. The focus stays in the editor. If you close that preview, it does not open by itself again until you close the document and open it again.

### Search

Click the preview and press `Ctrl+F` (`Cmd+F` on macOS). The find widget of the editor highlights the matches and moves to the next or the previous match. The ANSI colors stay as they are. The search also finds text in folded lines, and opens the fold.

### Repeated lines

Equal lines that follow each other show as one line with a count, such as `×48`. Lines that differ only in the time are equal, if the time contains hours, minutes and seconds, such as `09:41:02` or `2026-12-25T09:41:02.123Z`. Blank lines do not fold. Click the count to open or close the lines. To show every line, set `tintlog.collapseRepeats` to `false`.

### Filter by color

**TintLog: Filter by Color** lists the colors of the document with the number of lines for each. Choose one, for example Red, to see the lines with that text or background color, and 3 lines before and after each of them. The other lines fold into rows such as `⋯ 120 lines`, and a click opens them. To remove the filter, run the command again and choose **All lines**. The command also has a button in the title bar of the preview.

### Open the code

Click a line number to go to that line in the source. Click a path with a line number, such as `src/app.ts:42` or `/srv/app/src/app.ts:42:7`, to open that file at that line. The file must be inside the workspace.

### Copy

- **TintLog: Copy Plain Text** copies the text of the source without escape sequences.
- **TintLog: Copy ANSI Source** copies the source as it is, with its escape sequences.

Both commands are in the Command Palette and in the `...` menu in the title bar of the preview. They copy the whole document, also when the preview shows only a part of it, folds lines or has a filter. They use the source of the preview that has the focus, or the document in the active editor.

You can also select text in the preview. The selection holds plain text, without line numbers.

### Export HTML

**TintLog: Export HTML** opens the rendered log as a new HTML document that is not saved yet. Save it to keep it. The page opens in a browser without TintLog, needs no other file and contains no script.

The page uses the `dark` or `light` colors of `tintlog.theme`. If the setting is `auto`, the page is light when the editor theme is light, and dark in all other cases. The page holds the same part of the document as the preview, with the same color filter and the same message if the content is truncated. All folds are closed, and a click opens them. Line numbers and paths are not links in this page.

## Commands

| Command | ID |
| --- | --- |
| TintLog: Open Preview | `tintlog.openPreview` |
| TintLog: Open Preview to the Side | `tintlog.openPreviewToSide` |
| TintLog: Refresh Preview | `tintlog.refreshPreview` |
| TintLog: Filter by Color | `tintlog.filterByColor` |
| TintLog: Copy Plain Text | `tintlog.copyPlainText` |
| TintLog: Copy ANSI Source | `tintlog.copyAnsiSource` |
| TintLog: Export HTML | `tintlog.exportHtml` |

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| `tintlog.theme` | `auto` | Colors of the preview: `auto`, `dark` or `light`. |
| `tintlog.autoRefresh` | `true` | Update the preview when the source changes. |
| `tintlog.autoPreview` | `false` | Open the preview by itself for a document that contains ANSI colors or text styles. |
| `tintlog.fontFamily` | `ui-monospace, SFMono-Regular, Consolas, "Liberation Mono", monospace` | Fonts of the preview, separated by commas. An empty value uses the editor font. |
| `tintlog.fontSize` | `13` | Font size in pixels. `0` uses the editor font size. |
| `tintlog.lineHeight` | `1.5` | Line height, as a multiple of the font size. |
| `tintlog.lineNumbers` | `true` | Show the line numbers of the source file. |
| `tintlog.wordWrap` | `false` | Wrap long lines. When off, the preview scrolls horizontally. |
| `tintlog.collapseRepeats` | `true` | Show equal lines that follow each other as one line with a count. |
| `tintlog.maxDocumentSize` | `5` | Maximum size of the text to render, in MB, from `0.01` to `20`. |

A font name can contain letters, digits, spaces, dots, hyphens and underscores. TintLog ignores any other name. To use the font and the size of the editor, set `tintlog.fontFamily` to an empty value and `tintlog.fontSize` to `0`.

With `tintlog.theme` set to `auto`, the background, the text color and the 16 standard colors come from the active theme of the editor, so they change when you switch between a dark and a light theme. The values `dark` and `light` give the preview a fixed set of colors that does not depend on the editor theme.

## Supported sequences

| Type | Example | Behavior |
| --- | --- | --- |
| Reset | `ESC[0m`, `ESC[m` | Resets all attributes. |
| Text styles | `1` `2` `3` `4` `7` `8` `9` `21` | Bold, dim, italic, underline, inverse, hidden, strikethrough, double underline. |
| Style resets | `22` `23` `24` `25` `27` `28` `29` | Each code turns off its attribute only. |
| 16 colors | `30` to `37`, `40` to `47`, `90` to `97`, `100` to `107`, `39`, `49` | Standard and bright colors, foreground and background. |
| 256 colors | `38;5;n`, `48;5;n` | 16 standard colors, the 6x6x6 color cube and 24 grays. |
| True color | `38;2;r;g;b`, `48;2;r;g;b` | 24-bit RGB. Each channel is clamped to the range 0 to 255. |
| Blink | `5`, `25` | Parsed, but shown as normal text. |
| Other CSI sequences | `ESC[2A`, `ESC[2J` | Removed from the output. |
| OSC and other string sequences | `ESC]0;title BEL`, OSC 8 hyperlinks | Removed from the output. The link text of a hyperlink stays. |

The parser also accepts the colon forms `38:5:n`, `38:2:r:g:b` and `4:n`.

Only a real ESC character (U+001B) starts a sequence. The literal text `\x1b[31m` stays plain text. The parser drops a malformed or unterminated sequence. Such a sequence ends at the end of its line at the latest, so the line numbers of the preview always match the source file.

## Limits

- The preview renders the first `tintlog.maxDocumentSize` MB of a document and at most 500,000 lines. One MB is 1,048,576 bytes of UTF-8 text. A message at the top of the preview tells you when the content is truncated and which limit applies.
- With `tintlog.wordWrap` off, the editor lays out only the part of a long document that is on the screen. With word wrap on, it lays out the whole document, so a long document takes longer. In single runs on 2026-12-25, on macOS with VS Code 1.138.0, a log of 50,000 lines (4.3 MB) with a path on 4 of 5 lines showed after 0.9 seconds, and a click on a fold took 1 second. The same kind of log with 200,000 lines (17.3 MB) showed after 3.2 seconds with `tintlog.maxDocumentSize` set to `20`, and a click on a fold took 3.9 seconds.
- Cursor movement, screen clearing and carriage returns are not emulated. Output that redraws itself, such as a progress bar, shows every frame one after the other.
- The find widget does not show the number of matches and has no case-sensitive option.
- An update moves the horizontal scroll position back to the left. The vertical position stays. A click on a fold is also an update.
- A fold that the search opened closes at the next update. A fold that you opened with a click stays open until you change the color filter, or until an edit above it changes its line numbers.
- A path is a link only if it contains a folder, a file extension and a line number, and no space. Line numbers are links only if `tintlog.lineNumbers` is on.
- An update removes the search highlight and a text selection. After it, Next Match starts from the top of the preview again. Set `tintlog.autoRefresh` to `false` while you search a file that changes.
- The editor reports a change on disk only after a pause in the writes. In a test on macOS with VS Code 1.138.0, a file that got a new line every 50 ms did not update during 10 seconds of writes. A file that got a new line every 150 ms updated about 3 times a second.
- Copy Plain Text removes carriage returns, so a file with CRLF line endings gives text with LF line endings.
- After an unsaved document closes, its preview keeps the last content and does not update again.
- Changes on disk are detected for local files. A document of another kind, such as a remote file, updates while it is open in an editor tab, or when you run Refresh Preview.
- A toolbar inside the preview is not part of this version.

## Security

- The extension never changes your documents and never writes a file. Export HTML opens a new document, and only you can save it.
- The webview runs with scripts disabled and with no access to local resources. Search uses the find widget of the editor, so it needs no script in the page.
- A link in the preview can run 3 commands of TintLog and no other command: open a fold, go to a line of the source, and open a file at a line. The links contain only numbers. A path from a log opens only if it is a file inside the workspace.
- The page has a Content Security Policy of `default-src 'none'` and one style sheet that is allowed by a nonce.
- All text from the file is HTML-escaped. Log content is never interpreted as HTML.
- Every generated CSS value comes from fixed strings, clamped numbers and font names that pass an allow-list of characters.
- The extension sends nothing over the network and collects no telemetry.

## Development

    npm install
    npm test

`npm test` compiles the TypeScript sources and runs the unit tests with the Node.js test runner. To try the extension, open this folder in VS Code and press F5. A new window opens the `examples` folder, which contains `demo.log`.

There is also a test that runs inside a real extension host. It checks the automatic preview, opens previews for a file and for an unsaved document, edits the unsaved document, changes a file on disk, changes a setting, opens folds, applies a color filter, opens code locations, runs the copy and export commands and checks the rendered pages. It needs the path of the editor binary and a POSIX shell:

    VSCODE_BIN="/path/to/editor/binary" npm run test:host

The test starts the editor with its own profile in `.vscode-test/`, so it does not touch your settings. It writes to the system clipboard and then puts back the text that was there.

To build the package file:

    npm run package

### Continuous integration

`.github/workflows/ci.yml` runs on every push and pull request. It installs the dependencies with `npm ci`, runs `npm test`, builds the package and keeps the `.vsix` file as an artifact. It does not run the extension host test.

`.github/workflows/release.yml` runs when `package.json` changes on the `main` branch. If no tag exists for the version in `package.json`, it tests, packages and publishes the extension to Open VSX and to the Visual Studio Marketplace, then creates the tag `v<version>`. It needs two repository secrets: `OVSX_PAT` and `VSCE_PAT`. To release, change `version` in `package.json`, add the changes to `CHANGELOG.md` and merge to `main`.

The source files:

| Path | Role |
| --- | --- |
| `src/core/parser.ts` | State-machine ANSI parser and the plain text function. No dependency on VS Code. |
| `src/core/colors.ts` | Color resolver for the 16-color, 256-color and RGB forms. No dependency on VS Code. |
| `src/core/folds.ts` | Finds repeated lines, colors and code locations. No dependency on VS Code. |
| `src/render/html.ts` | Renders parsed lines to an HTML page. No dependency on VS Code. |
| `src/extension.ts` | Commands, the preview panels, automatic refresh and settings. |

The extension has no runtime dependencies.

## License

MIT. See [LICENSE](LICENSE).
