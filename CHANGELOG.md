# Changelog

## Unreleased

## 0.3.0

### Added
- `TintLog: Export HTML` command. It opens the rendered log as a new HTML document that works in a browser without TintLog

### Changed
- Long documents show faster. With word wrap off, the editor lays out only the part that is on the screen
- `tintlog.maxDocumentSize` is `5` by default, up from `1`, and its maximum is `20`, up from `5`
- The preview stops at 500,000 lines, up from 100,000

## 0.2.0

### Added
- The preview updates by itself 200 ms after a change of its source. It follows edits in the editor and changes of the file on disk
- `tintlog.autoRefresh` setting to turn the automatic updates off
- Each document has its own preview, so several previews can be open at the same time
- Search in the preview with the find widget of the editor (`Ctrl+F`, or `Cmd+F` on macOS)
- `TintLog: Copy Plain Text` and `TintLog: Copy ANSI Source` commands
- `tintlog.theme` setting with the values `auto`, `dark` and `light`
- `tintlog.autoPreview` setting to open the preview by itself for a document that contains ANSI colors or text styles. It is off by default
- `tintlog.fontFamily` setting for the fonts of the preview

### Changed
- A preview that is hidden renders again only when it becomes visible
- After an unsaved document closes, its preview keeps the last content
- `tintlog.maxDocumentSize` replaces `tintlog.maxLines`. The limit is now a size in MB, `1` by default. The preview also stops at 100,000 lines
- `tintlog.fontSize` is `13` by default. Set it to `0` to use the editor font size, which was the default before
- The preview uses its own list of monospace fonts by default. Set `tintlog.fontFamily` to an empty value to use the editor font
- The extension starts after the editor has started, because the automatic preview needs it

## 0.1.0

### Added
- Read-only preview that renders ANSI SGR sequences: text styles, 16 colors, 256 colors and true color
- `TintLog: Open Preview`, `TintLog: Open Preview to the Side` and `TintLog: Refresh Preview` commands
- Settings for font size, line height, line numbers, word wrap and the maximum number of lines
