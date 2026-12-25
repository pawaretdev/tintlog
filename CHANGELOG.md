# Changelog

## Unreleased

## 0.2.0

### Added
- The preview updates by itself 200 ms after a change of its source. It follows edits in the editor and changes of the file on disk
- `tintlog.autoRefresh` setting to turn the automatic updates off
- Each document has its own preview, so several previews can be open at the same time
- Search in the preview with the find widget of the editor (`Ctrl+F`, or `Cmd+F` on macOS)
- `TintLog: Copy Plain Text` and `TintLog: Copy ANSI Source` commands
- `tintlog.theme` setting with the values `auto`, `dark` and `light`

### Changed
- A preview that is hidden renders again only when it becomes visible
- After an unsaved document closes, its preview keeps the last content

## 0.1.0

### Added
- Read-only preview that renders ANSI SGR sequences: text styles, 16 colors, 256 colors and true color
- `TintLog: Open Preview`, `TintLog: Open Preview to the Side` and `TintLog: Refresh Preview` commands
- Settings for font size, line height, line numbers, word wrap and the maximum number of lines
