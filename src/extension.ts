import { randomBytes } from 'crypto';
import * as path from 'path';
import * as vscode from 'vscode';
import { parseAnsi, toPlainText } from './core/parser';
import { clampNumber, renderLines, renderMessage, renderPage } from './render/html';

// shortcut: the preview renders only the first maxLines lines and MAX_CHARS characters, so a huge
// file cannot exhaust memory; upgrade to virtualized rendering when large-file support is needed.
const MAX_CHARS = 5_000_000;

// The preview renders this long after a change. Changes that arrive during the wait share that one render.
const REFRESH_DELAY_MS = 200;

interface Preview {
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
    vscode.workspace.onDidChangeTextDocument((event) => {
      // An event with no content change reports a change of the dirty state only.
      if (event.contentChanges.length > 0) schedule(previews.get(event.document.uri.toString()));
    }),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('tintlog')) previews.forEach((preview) => void refresh(preview));
    }),
    { dispose: () => previews.forEach((preview) => preview.panel.dispose()) },
  );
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

async function open(arg: unknown, column: vscode.ViewColumn): Promise<void> {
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
  const panel = vscode.window.createWebviewPanel('tintlog.preview', `Preview ${path.basename(uri.path)}`, column, {
    enableScripts: false,
    enableFindWidget: true,
    localResourceRoots: [],
  });
  const preview: Preview = { uri, panel, renderMs: 0, stale: false };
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
    html = render(document, nonce);
    preview.renderMs = Date.now() - start;
  } catch (error) {
    html = renderMessage('Could not render the preview', error instanceof Error ? error.message : String(error), nonce);
  }
  // The panel can close while the document loads.
  if (isOpen()) preview.panel.webview.html = html;
}

/** Copies the whole source document, also the part that the preview does not render. */
async function copy(plain: boolean): Promise<void> {
  const uri = activePreview()?.uri ?? vscode.window.activeTextEditor?.document.uri;
  if (!uri) {
    void vscode.window.showInformationMessage('TintLog: open a text file or a preview first.');
    return;
  }
  try {
    const document = await load(uri);
    if (!document) {
      void vscode.window.showWarningMessage('TintLog: the source document is closed, so there is nothing to copy.');
      return;
    }
    const text = document.getText();
    await vscode.env.clipboard.writeText(plain ? toPlainText(text) : text);
    const lines = document.lineCount.toLocaleString('en-US');
    vscode.window.setStatusBarMessage(`TintLog: copied ${lines} lines as ${plain ? 'plain text' : 'ANSI source'}.`, 3000);
  } catch (error) {
    void vscode.window.showErrorMessage(`TintLog: could not copy. ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** Exported for the extension host test. */
export function previewHtml(uri: vscode.Uri): string | undefined {
  return previews.get(uri.toString())?.panel.webview.html;
}

/** Exported for the extension host test. */
export function render(document: vscode.TextDocument, nonce: string): string {
  const config = vscode.workspace.getConfiguration('tintlog');
  const maxLines = Math.floor(clampNumber(config.get('maxLines'), 100, 100_000, 10_000));

  const overLines = document.lineCount > maxLines;
  let text = overLines
    ? document.getText(new vscode.Range(0, 0, maxLines - 1, Number.MAX_SAFE_INTEGER))
    : document.getText();
  const overChars = text.length > MAX_CHARS;
  if (overChars) text = text.slice(0, MAX_CHARS);

  if (text.length === 0) {
    return renderMessage('Nothing to preview', 'This file is empty.', nonce);
  }

  const content = renderLines(parseAnsi(text));
  let notice: string | undefined;
  if (overLines || overChars) {
    const shown = content.lineCount.toLocaleString('en-US');
    const total = document.lineCount.toLocaleString('en-US');
    notice = `Preview truncated: showing the first ${shown} of ${total} lines.`;
    if (overLines && !overChars) notice += ' Raise the tintlog.maxLines setting to show more.';
  }
  return renderPage(content, {
    nonce,
    fontSize: config.get('fontSize'),
    lineHeight: config.get('lineHeight'),
    lineNumbers: config.get('lineNumbers') !== false,
    wordWrap: config.get('wordWrap') === true,
    theme: config.get('theme'),
    notice,
  });
}
