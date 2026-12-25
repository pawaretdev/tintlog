import { randomBytes } from 'crypto';
import * as path from 'path';
import * as vscode from 'vscode';
import { findFolds, findLocations, listColors } from './core/folds';
import { parseAnsi, toPlainText } from './core/parser';
import { clampNumber, renderLines, renderMessage, renderPage, truncateUtf8 } from './render/html';

const MB = 1024 * 1024;

// shortcut: the preview renders only the first maxDocumentSize MB and MAX_LINES lines, so a huge
// file cannot exhaust memory; upgrade to virtualized rendering when large-file support is needed.
const MAX_LINES = 500_000;

// The preview renders this long after a change. Changes that arrive during the wait share that one render.
const REFRESH_DELAY_MS = 200;

/** What the user chose in a preview. The text comes from the document. */
interface View {
  readonly id: number;
  /** First lines of the folds that are open. An update loads the page again, so the page cannot keep this. */
  readonly open: Set<number>;
  /** Name of the color that the filter shows. */
  color?: string;
}

interface Preview extends View {
  readonly uri: vscode.Uri;
  readonly panel: vscode.WebviewPanel;
  timer?: NodeJS.Timeout;
  /** How long the last render took. A slow render makes the next wait longer. */
  renderMs: number;
  /** The source changed while the panel was hidden. The panel renders when it shows again. */
  stale: boolean;
}

// One preview panel for each source document. A preview keeps the URI of its source, never the text.
const previews = new Map<string, Preview>();
let lastId = 0;

/** The commands that a link in the page can run. */
const PAGE_COMMANDS = { line: 'tintlog.page.line', file: 'tintlog.page.file', fold: 'tintlog.page.fold' };

// Documents whose preview opened by itself. A preview that the user closes stays closed until the tab of the document closes.
const autoOpened = new Set<string>();

export function activate(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand('tintlog.openPreview', (uri?: unknown) => open(uri, vscode.ViewColumn.Active)),
    vscode.commands.registerCommand('tintlog.openPreviewToSide', (uri?: unknown) => open(uri, vscode.ViewColumn.Beside)),
    vscode.commands.registerCommand('tintlog.refreshPreview', async () => {
      if (previews.size === 0) {
        void vscode.window.showInformationMessage('TintLog: no preview is open.');
        return;
      }
      const active = activePreview();
      await Promise.all((active ? [active] : [...previews.values()]).map(refresh));
    }),
    vscode.commands.registerCommand('tintlog.copyPlainText', () => copy(true)),
    vscode.commands.registerCommand('tintlog.copyAnsiSource', () => copy(false)),
    vscode.commands.registerCommand('tintlog.exportHtml', exportHtml),
    vscode.commands.registerCommand('tintlog.filterByColor', filterByColor),
    pageCommand(PAGE_COMMANDS.line, async (preview, line) => {
      const document = await load(preview.uri);
      if (document) await show(preview, document, line, 0);
    }),
    pageCommand(PAGE_COMMANDS.file, openLocation),
    pageCommand(PAGE_COMMANDS.fold, async (preview, start) => {
      if (!preview.open.delete(start)) preview.open.add(start);
      await refresh(preview);
    }),
    vscode.workspace.onDidChangeTextDocument((event) => {
      // An event with no content change reports a change of the dirty state only.
      if (event.contentChanges.length > 0) schedule(previews.get(event.document.uri.toString()));
    }),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('tintlog')) previews.forEach((preview) => void refresh(preview));
      if (event.affectsConfiguration('tintlog.autoPreview')) autoPreview(vscode.window.activeTextEditor);
    }),
    vscode.window.onDidChangeActiveTextEditor(autoPreview),
    // The preview reads the document too, so the editor can keep a document open after its tab closes.
    vscode.window.tabGroups.onDidChangeTabs(({ closed }) => {
      for (const { input } of closed) if (input instanceof vscode.TabInputText) autoOpened.delete(input.uri.toString());
    }),
    { dispose: () => previews.forEach((preview) => preview.panel.dispose()) },
  );
  // The editor can show a document before the extension starts.
  autoPreview(vscode.window.activeTextEditor);
}

export function deactivate(): void {}

/** The preview that has the focus, or the preview of the document that has the focus. */
function activePreview(): Preview | undefined {
  for (const preview of previews.values()) {
    if (preview.panel.active) return preview;
  }
  const uri = vscode.window.activeTextEditor?.document.uri;
  return uri && previews.get(uri.toString());
}

/** Opens a preview for a document that contains an SGR sequence, when the user turned this on. */
function autoPreview(editor: vscode.TextEditor | undefined): void {
  if (!editor || vscode.workspace.getConfiguration('tintlog').get('autoPreview') !== true) return;
  const { document } = editor;
  const key = document.uri.toString();
  // Other schemes are views such as the output panel and the old side of a diff.
  if (!['file', 'untitled'].includes(document.uri.scheme) || previews.has(key) || autoOpened.has(key)) return;
  if (!/\u001b\[[\d;:]*m/.test(document.getText())) return;
  autoOpened.add(key);
  void open(document.uri, vscode.ViewColumn.Beside, true);
}

async function open(arg: unknown, column: vscode.ViewColumn, preserveFocus = false): Promise<void> {
  const uri = arg instanceof vscode.Uri ? arg : (vscode.window.activeTextEditor?.document.uri ?? activePreview()?.uri);
  if (!uri) {
    void vscode.window.showInformationMessage('TintLog: open a text file first.');
    return;
  }
  const key = uri.toString();
  const existing = previews.get(key);
  if (existing) {
    existing.panel.reveal();
    await refresh(existing);
    return;
  }

  // The page is static HTML and CSS, so scripts and local resources stay off.
  // The find widget is part of the editor and needs no script in the page.
  const panel = vscode.window.createWebviewPanel('tintlog.preview', `Preview ${path.basename(uri.path)}`, { viewColumn: column, preserveFocus }, {
    enableScripts: false,
    enableCommandUris: Object.values(PAGE_COMMANDS),
    enableFindWidget: true,
    localResourceRoots: [],
  });
  const preview: Preview = { id: ++lastId, open: new Set(), uri, panel, renderMs: 0, stale: false };
  previews.set(key, preview);

  const listeners: vscode.Disposable[] = [
    panel.onDidChangeViewState(() => {
      if (panel.visible && preview.stale) void refresh(preview);
    }),
  ];
  if (uri.scheme === 'file') {
    // The editor sends no document event for a file that is not open in a tab. This watcher
    // gets an event from the file system for the folder of the file. It does not poll.
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(path.dirname(uri.fsPath), '*'));
    const onFileEvent = (changed: vscode.Uri): void => {
      // Compares the name only: the watcher can report the folder through another path, such as a symlink.
      if (path.basename(changed.fsPath) === path.basename(uri.fsPath)) schedule(preview);
    };
    listeners.push(watcher, watcher.onDidChange(onFileEvent), watcher.onDidCreate(onFileEvent));
  }
  panel.onDidDispose(() => {
    clearTimeout(preview.timer);
    previews.delete(key);
    listeners.forEach((listener) => listener.dispose());
  });

  await refresh(preview);
}

function schedule(preview: Preview | undefined): void {
  // A pending timer is not restarted. A log that grows without a pause would restart it forever
  // and the preview would never render.
  if (!preview || preview.timer) return;
  if (vscode.workspace.getConfiguration('tintlog').get('autoRefresh') === false) return;
  // The wait grows with the render time, so a large document does not keep the extension host busy.
  preview.timer = setTimeout(() => void refresh(preview), Math.max(REFRESH_DELAY_MS, preview.renderMs * 4));
}

/**
 * Returns the document of a URI. Returns undefined for an untitled document that is closed:
 * its text is gone, and opening the URI again would give an empty document.
 */
async function load(uri: vscode.Uri): Promise<vscode.TextDocument | undefined> {
  const key = uri.toString();
  if (uri.scheme === 'untitled' && !vscode.workspace.textDocuments.some((document) => document.uri.toString() === key)) {
    return undefined;
  }
  // Reads the document only. The extension never edits or saves it.
  return vscode.workspace.openTextDocument(uri);
}

async function refresh(preview: Preview): Promise<void> {
  const isOpen = (): boolean => previews.get(preview.uri.toString()) === preview;
  if (!isOpen()) return;
  clearTimeout(preview.timer);
  preview.timer = undefined;
  if (!preview.panel.visible) {
    preview.stale = true;
    return;
  }
  preview.stale = false;

  const nonce = randomBytes(16).toString('base64');
  let html: string;
  try {
    const document = await load(preview.uri);
    // The source is gone. The preview keeps what it shows.
    if (!document) return;
    const start = Date.now();
    html = render(document, nonce, preview);
    preview.renderMs = Date.now() - start;
  } catch (error) {
    html = renderMessage('Could not render the preview', error instanceof Error ? error.message : String(error), nonce);
  }
  // The panel can close while the document loads.
  if (isOpen()) preview.panel.webview.html = html;
}

/** Runs use() with the source of the preview that has the focus, or with the document in the active editor. */
async function withSource(verb: string, use: (document: vscode.TextDocument) => Promise<void>): Promise<void> {
  const uri = activePreview()?.uri ?? vscode.window.activeTextEditor?.document.uri;
  if (!uri) {
    void vscode.window.showInformationMessage('TintLog: open a text file or a preview first.');
    return;
  }
  try {
    const document = await load(uri);
    if (document) await use(document);
    else void vscode.window.showWarningMessage(`TintLog: the source document is closed, so there is nothing to ${verb}.`);
  } catch (error) {
    void vscode.window.showErrorMessage(`TintLog: could not ${verb}. ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** Registers a command for a link in the page. Another extension can call it too, so the arguments are checked. */
function pageCommand(name: string, run: (preview: Preview, ...args: number[]) => Promise<void>): vscode.Disposable {
  return vscode.commands.registerCommand(name, async (...args: unknown[]) => {
    if (!args.every((arg): arg is number => Number.isSafeInteger(arg) && (arg as number) >= 0)) return;
    const [id, ...rest] = args;
    const preview = [...previews.values()].find((each) => each.id === id);
    if (!preview || rest.length === 0) return;
    try {
      await run(preview, ...rest);
    } catch (error) {
      void vscode.window.showErrorMessage(`TintLog: ${error instanceof Error ? error.message : String(error)}`);
    }
  });
}

/** Shows a document next to the preview: where it is already visible, or in another column. */
async function show(preview: Preview, document: vscode.TextDocument, line: number, column: number): Promise<void> {
  const editors = vscode.window.visibleTextEditors.filter((editor) => editor.viewColumn !== undefined);
  const editor =
    editors.find((each) => each.document === document) ?? editors.find((each) => each.viewColumn !== preview.panel.viewColumn);
  const position = document.validatePosition(new vscode.Position(line, column));
  await vscode.window.showTextDocument(document, {
    viewColumn: editor?.viewColumn ?? vscode.ViewColumn.Beside,
    selection: new vscode.Range(position, position),
  });
}

/** Opens the code location at a line of the source. The log is untrusted: only a file of the workspace opens. */
async function openLocation(preview: Preview, line: number, match: number): Promise<void> {
  const source = await load(preview.uri);
  if (!source || line >= source.lineCount) return;
  const location = findLocations(toPlainText(source.lineAt(line).text))[match];
  if (!location) return;
  const folders = (vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri);
  const absolute = path.isAbsolute(location.path);
  // A relative path starts at a workspace folder or at the folder of the log.
  const bases = absolute ? folders.slice(0, 1) : [...folders, vscode.Uri.joinPath(preview.uri, '..')];
  for (const base of bases) {
    const uri = absolute ? base.with({ path: vscode.Uri.file(location.path).path }) : vscode.Uri.joinPath(base, location.path);
    if (!vscode.workspace.getWorkspaceFolder(uri)) continue;
    const stat = await vscode.workspace.fs.stat(uri).then((found) => found, () => undefined);
    if (!stat || !(stat.type & vscode.FileType.File)) continue;
    await show(preview, await vscode.workspace.openTextDocument(uri), Math.max(0, location.line - 1), Math.max(0, location.column - 1));
    return;
  }
  void vscode.window.showInformationMessage(`TintLog: ${location.path} is not a file in the workspace.`);
}

/** Asks for a color and shows only the lines with it and the lines around them. */
async function filterByColor(): Promise<void> {
  const preview = activePreview();
  if (!preview) {
    void vscode.window.showInformationMessage('TintLog: open a preview first.');
    return;
  }
  await withSource('filter', async (document) => {
    const all = { label: 'All lines', description: '', detail: 'Remove the filter.', color: undefined };
    const colors = listColors(parseAnsi(cut(document).text)).map(({ name, count, sample }) => ({
      label: name,
      description: `${count.toLocaleString('en-US')} ${count === 1 ? 'line' : 'lines'}`,
      detail: sample,
      color: name,
    }));
    const choice = await vscode.window.showQuickPick(preview.color ? [all, ...colors] : colors, {
      placeHolder: colors.length ? 'Show the lines with this color' : 'This document has no colors',
      matchOnDetail: true,
    });
    if (choice) await setFilter(preview, choice.color);
  });
}

/** Exported for the extension host test, which cannot choose from a list. */
export async function setFilter(preview: Preview, color: string | undefined): Promise<void> {
  preview.color = color;
  preview.open.clear();
  await refresh(preview);
}

/** Copies the whole source document, also the part that the preview does not render. */
function copy(plain: boolean): Promise<void> {
  return withSource('copy', async (document) => {
    const text = document.getText();
    await vscode.env.clipboard.writeText(plain ? toPlainText(text) : text);
    const lines = document.lineCount.toLocaleString('en-US');
    vscode.window.setStatusBarMessage(`TintLog: copied ${lines} lines as ${plain ? 'plain text' : 'ANSI source'}.`, 3000);
  });
}

/** Opens the rendered page as an unsaved HTML document. The user saves it: the extension never writes a file. */
function exportHtml(): Promise<void> {
  return withSource('export', async (document) => {
    const { kind } = vscode.window.activeColorTheme;
    const light = kind === vscode.ColorThemeKind.Light || kind === vscode.ColorThemeKind.HighContrastLight;
    const view = previews.get(document.uri.toString());
    const content = render(document, randomBytes(16).toString('base64'), view, light ? 'light' : 'dark');
    const page = await vscode.workspace.openTextDocument({ content, language: 'html' });
    await vscode.window.showTextDocument(page, { preview: false });
  });
}

/** Exported for the extension host test. */
export function previewOf(uri: vscode.Uri): Preview | undefined {
  return previews.get(uri.toString());
}

/** The part of a document that the preview renders, and a notice when that is not all of it. */
function cut(document: vscode.TextDocument): { text: string; notice?: (shown: number) => string } {
  const limit = clampNumber(vscode.workspace.getConfiguration('tintlog').get('maxDocumentSize'), 0.01, 20, 5);
  const overLines = document.lineCount > MAX_LINES;
  const text = overLines
    ? document.getText(new vscode.Range(0, 0, MAX_LINES - 1, Number.MAX_SAFE_INTEGER))
    : document.getText();
  const overSize = Buffer.byteLength(text) > limit * MB;
  if (!overLines && !overSize) return { text };
  const reason = overSize
    ? `The limit is ${limit} MB. Change it with the tintlog.maxDocumentSize setting.`
    : `The preview shows at most ${MAX_LINES.toLocaleString('en-US')} lines.`;
  return {
    text: overSize ? truncateUtf8(text, Math.floor(limit * MB)) : text,
    notice: (shown) =>
      `Preview truncated: showing the first ${shown.toLocaleString('en-US')} of ${document.lineCount.toLocaleString('en-US')} lines. ${reason}`,
  };
}

/** With exportTheme, the page is made for a browser and has no command link. Exported for the extension host test. */
export function render(document: vscode.TextDocument, nonce: string, view?: View, exportTheme?: 'dark' | 'light'): string {
  const config = vscode.workspace.getConfiguration('tintlog');
  const { text, notice } = cut(document);
  if (text.length === 0) {
    return renderMessage('Nothing to preview', 'This file is empty.', nonce);
  }

  const lines = parseAnsi(text);
  const lineNumbers = config.get('lineNumbers') !== false;
  const content = renderLines(lines, {
    lineNumbers,
    pageId: exportTheme ? undefined : view?.id,
    folds: findFolds(lines, { repeats: config.get('collapseRepeats') !== false, color: view?.color }),
    open: view?.open,
  });
  const notices = [notice?.(lines.length), view?.color && `Filter: lines with ${view.color}. Use Filter by Color to change it.`];
  return renderPage(content, {
    nonce,
    fontFamily: config.get('fontFamily'),
    fontSize: config.get('fontSize'),
    lineHeight: config.get('lineHeight'),
    lineNumbers,
    wordWrap: config.get('wordWrap') === true,
    theme: config.get('theme'),
    notice: notices.filter(Boolean).join(' '),
    standalone: exportTheme && { title: path.basename(document.uri.path), theme: exportTheme },
  });
}
