/**
 * Runs inside a real extension host. Start it with "npm run test:host".
 * The editor calls run() and exits with an error code when run() rejects.
 */
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'path';
import * as vscode from 'vscode';
import { previewOf, render, setFilter } from '../../extension';

const ESC = '\u001b';
const NONCE = 'aG9zdHRlc3Q=';

function previewLabels(): string[] {
  return vscode.window.tabGroups.all
    .flatMap((group) => group.tabs)
    .filter((tab) => tab.input instanceof vscode.TabInputWebview && tab.input.viewType.includes('tintlog.preview'))
    .map((tab) => tab.label)
    .sort();
}

async function untitled(content: string): Promise<vscode.TextDocument> {
  return vscode.workspace.openTextDocument({ content, language: 'plaintext' });
}

/** Waits until check() is true. Fails after 10 seconds. */
async function waitFor(what: string | (() => string), check: () => boolean | Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!(await check())) {
    if (Date.now() > deadline) assert.fail(`Timed out: ${typeof what === 'string' ? what : what()}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** Waits until the preview tabs have these labels. The tab list updates a moment after a command returns. */
async function expectPreviews(...labels: string[]): Promise<void> {
  const expected = JSON.stringify(labels.sort());
  await waitFor(
    () => `preview tabs ${expected}, found ${JSON.stringify(previewLabels())}`,
    () => JSON.stringify(previewLabels()) === expected,
  );
}

/** Checks that check() stays true for one second. Used where a change must not happen. */
async function holds(what: string, check: () => boolean): Promise<void> {
  const deadline = Date.now() + 1000;
  while (Date.now() < deadline) {
    assert.ok(check(), `Did not hold: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

const previewHtml = (uri: vscode.Uri): string | undefined => previewOf(uri)?.panel.webview.html;
const shows = (uri: vscode.Uri, text: string) => (): boolean => previewHtml(uri)?.includes(text) === true;

export async function run(): Promise<void> {
  const config = vscode.workspace.getConfiguration('tintlog');
  const file = vscode.Uri.file(path.resolve(__dirname, '../../../examples/demo.log'));
  const bytesBefore = Buffer.from(await vscode.workspace.fs.readFile(file)).toString('hex');
  const document = await vscode.workspace.openTextDocument(file);
  await vscode.window.showTextDocument(document, vscode.ViewColumn.One);

  // Automatic preview. This check comes before every command: a command also starts the extension,
  // so a later check would pass without the startup activation.
  const autoFolder = await fs.mkdtemp(path.join(os.tmpdir(), 'tintlog-auto-'));
  try {
    const write = async (name: string, text: string): Promise<vscode.Uri> => {
      const uri = vscode.Uri.file(path.join(autoFolder, name));
      await fs.writeFile(uri.fsPath, text);
      return uri;
    };
    const show = async (uri: vscode.Uri): Promise<vscode.TextEditor> =>
      // Without preview: false, the next file would replace the tab and so close it.
      vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uri), { viewColumn: vscode.ViewColumn.One, preview: false });
    const colored = await write('colored.log', `${ESC}[31mred${ESC}[0m\n`);
    const plain = await write('plain.log', 'plain \\x1b[31mtext\n');

    // Off is the default.
    await show(colored);
    await holds('no preview with automatic preview off', () => previewLabels().length === 0);

    await config.update('autoPreview', true, vscode.ConfigurationTarget.Global);
    await expectPreviews('Preview colored.log');
    await waitFor('the automatic preview', shows(colored, '<span class="s0">red</span>'));
    // The focus stays in the editor.
    await holds('the focus in the editor', () => vscode.window.tabGroups.activeTabGroup.viewColumn === vscode.ViewColumn.One);

    // A file with no ANSI sequence gets no preview.
    await show(plain);
    await holds('no preview for plain text', () => !previewLabels().includes('Preview plain.log'));

    // A preview that the user closed stays closed when the document gets the focus again.
    const tab = vscode.window.tabGroups.all.flatMap((group) => group.tabs).find((each) => each.label === 'Preview colored.log');
    assert.ok(tab && (await vscode.window.tabGroups.close(tab)));
    await expectPreviews();
    await show(colored);
    await holds('the closed preview', () => previewLabels().length === 0);

    // It opens again after the tab of the file closed and the file is opened again.
    await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
    const hasTab = (): boolean =>
      vscode.window.tabGroups.all.some((group) => group.tabs.some((each) => each.label === 'colored.log'));
    await waitFor('the tab of colored.log to close', () => !hasTab());
    await show(colored);
    await expectPreviews('Preview colored.log');

    // A change of the active editor opens a preview too, not only a change of the setting.
    await show(await write('second.log', `${ESC}[1mbold${ESC}[0m\n`));
    await expectPreviews('Preview colored.log', 'Preview second.log');
  } finally {
    await config.update('autoPreview', undefined, vscode.ConfigurationTarget.Global);
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await fs.rm(autoFolder, { recursive: true, force: true });
  }
  await expectPreviews();
  await vscode.window.showTextDocument(document, vscode.ViewColumn.One);

  // The commands open one panel for a document and reuse it.
  await vscode.commands.executeCommand('tintlog.openPreviewToSide');
  await expectPreviews('Preview demo.log');
  await waitFor('the preview of demo.log', shows(file, '<span class="s0">http</span> POST /v1/direct-topup 200'));
  await vscode.commands.executeCommand('tintlog.refreshPreview');
  await vscode.commands.executeCommand('tintlog.openPreview', file);
  await expectPreviews('Preview demo.log');

  // A real document renders with colors and a strict CSP.
  const html = render(document, NONCE);
  assert.ok(html.includes(`default-src 'none'; style-src 'nonce-${NONCE}'`));
  assert.ok(html.includes('<span class="s0">http</span> POST /v1/direct-topup 200'));
  assert.equal(html.match(/<div class="l">/g)?.length, document.lineCount);

  // An empty document shows the empty state.
  assert.ok(render(await untitled(''), NONCE).includes('Nothing to preview'));

  // A document over the size limit is cut, and the page says so. 0.01 MB is 10,485 bytes.
  // Each line is 36 characters and 100 bytes with its newline, so a count of characters would not cut it.
  const thai = await untitled(Array.from({ length: 150 }, (_, i) => `${100 + i}${'ก'.repeat(32)}`).join('\n'));
  assert.ok(!render(thai, NONCE).includes('Preview truncated'));
  await config.update('maxDocumentSize', 0.01, vscode.ConfigurationTarget.Global);
  try {
    const long = render(thai, NONCE);
    assert.equal(long.match(/<div class="l">/g)?.length, 105);
    assert.ok(
      long.includes(
        'Preview truncated: showing the first 105 of 150 lines. The limit is 0.01 MB. Change it with the tintlog.maxDocumentSize setting.',
      ),
    );
  } finally {
    await config.update('maxDocumentSize', undefined, vscode.ConfigurationTarget.Global);
  }

  // The number of lines has a fixed limit too, because a small file can hold very many short lines.
  const manyLines = render(await untitled('\n'.repeat(500_000)), NONCE);
  assert.equal(manyLines.match(/<div class="l">/g)?.length, 500_000);
  assert.ok(manyLines.includes('showing the first 500,000 of 500,001 lines. The preview shows at most 500,000 lines.'));

  // The font settings reach the page.
  assert.ok(html.includes('font-family:ui-monospace,"SFMono-Regular","Consolas","Liberation Mono",monospace;font-size:13px;'));
  await config.update('fontFamily', '', vscode.ConfigurationTarget.Global);
  try {
    assert.ok(render(document, NONCE).includes('main{font-family:var(--vscode-editor-font-family,monospace);'));
  } finally {
    await config.update('fontFamily', undefined, vscode.ConfigurationTarget.Global);
  }

  // Export HTML opens an unsaved document. It has fixed colors, because a browser has no editor theme.
  await vscode.commands.executeCommand('tintlog.exportHtml');
  const exported = vscode.window.activeTextEditor!.document;
  assert.ok(exported.isUntitled);
  assert.equal(exported.languageId, 'html');
  assert.ok(exported.getText().includes('<title>demo.log</title>'));
  assert.ok(exported.getText().includes('body{--vscode-editor-background:#'));
  assert.ok(exported.getText().includes('<span class="s0">http</span> POST /v1/direct-topup 200'));
  await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
  await waitFor('the exported document to close', () => !vscode.workspace.textDocuments.includes(exported));

  // Folds, the color filter and the links to code. The workspace is the examples folder, so its demo.log is a file to open.
  const linkFolder = await fs.mkdtemp(path.join(os.tmpdir(), 'tintlog-links-'));
  try {
    const outside = path.join(linkFolder, 'secret.txt');
    await fs.writeFile(outside, 'secret');
    const paths = ['./demo.log:3:2', `${file.fsPath}:4`, `../${path.basename(linkFolder)}/secret.txt:1`, `${outside}:1`, './missing.log:1'];
    const lines = ['09:41:01 wait', '09:41:02 wait', '09:41:03 wait', ...paths, ...'abcdefgh', `${ESC}[31mred${ESC}[0m`];
    const log = vscode.Uri.file(path.join(linkFolder, 'links.log'));
    await fs.writeFile(log.fsPath, lines.join('\n'));
    await vscode.commands.executeCommand('tintlog.openPreview', log);
    await waitFor('the preview of links.log', shows(log, 'data-t="×3" aria-label="3 equal lines" aria-expanded="false"'));
    const preview = previewOf(log)!;
    const lineCount = (): number | undefined => previewHtml(log)?.match(/<div class="l">/g)?.length;
    assert.equal(lineCount(), lines.length);

    // A fold opens, and it stays open after the file changes.
    await vscode.commands.executeCommand('tintlog.page.fold', preview.id, 0);
    assert.ok(shows(log, 'aria-expanded="true"')());
    assert.equal(lineCount(), lines.length);
    // The file system watcher starts a moment after the preview opens, so one write can go unseen.
    const writer = setInterval(() => void fs.writeFile(log.fsPath, [...lines, 'new line'].join('\n')), 500);
    try {
      await waitFor('the fold after an update', shows(log, 'new line'));
    } finally {
      clearInterval(writer);
    }
    assert.ok(shows(log, 'aria-expanded="true"')());
    await vscode.commands.executeCommand('tintlog.page.fold', preview.id, 0);
    assert.ok(shows(log, 'aria-expanded="false"')());

    // Wrong arguments open no fold.
    for (const args of [['0'], [-1], [0.5], []]) await vscode.commands.executeCommand('tintlog.page.fold', preview.id, ...args);
    assert.equal(preview.open.size, 0);

    // The filter keeps the red line and the lines around it.
    await setFilter(preview, 'Red');
    assert.ok(shows(log, 'data-t="⋯ 13 lines"')());
    assert.ok(shows(log, 'Filter: lines with Red.')());
    assert.equal(lineCount(), lines.length + 1);
    await setFilter(preview, undefined);
    assert.ok(!shows(log, 'Filter:')());

    // A line number opens the source at that line.
    const at = (uri: vscode.Uri, line: number, column = 0) => (): boolean => {
      const editor = vscode.window.activeTextEditor;
      return editor?.document.uri.toString() === uri.toString() && editor.selection.active.isEqual(new vscode.Position(line, column));
    };
    await vscode.commands.executeCommand('tintlog.page.line', preview.id, 5);
    await waitFor('the source at line 6', at(log, 5));

    // A path opens a file of the workspace at its line. Nothing outside the workspace opens.
    await vscode.commands.executeCommand('tintlog.page.file', preview.id, 3, 0);
    await waitFor('demo.log at line 3', at(file, 2, 1));
    await vscode.commands.executeCommand('tintlog.page.file', preview.id, 4, 0);
    await waitFor('demo.log at line 4', at(file, 3));
    for (const line of [5, 6, 7]) await vscode.commands.executeCommand('tintlog.page.file', preview.id, line, 0);
    // Wrong arguments do nothing.
    for (const args of [[preview.id], [preview.id, -1, 0], [preview.id, '3', 0], [9999, 3, 0], [preview.id, 3, 99], [preview.id, 9999, 0]]) {
      await vscode.commands.executeCommand('tintlog.page.file', ...args);
    }
    await holds('only demo.log opens', at(file, 3));
    assert.ok(!vscode.workspace.textDocuments.some((each) => each.uri.fsPath.endsWith('secret.txt')));

    // An exported page has the folds but no link that runs a command.
    const exportPage = render(await vscode.workspace.openTextDocument(log), NONCE, preview, 'dark');
    assert.ok(exportPage.includes('<details><summary class="l">'));
    assert.ok(!exportPage.includes('command:'));

    await config.update('collapseRepeats', false, vscode.ConfigurationTarget.Global);
    await vscode.commands.executeCommand('tintlog.openPreview', log);
    await waitFor('the preview without folds', () => !shows(log, 'data-t=')());
  } finally {
    await config.update('collapseRepeats', undefined, vscode.ConfigurationTarget.Global);
    const tabs = vscode.window.tabGroups.all.flatMap((group) => group.tabs).filter((tab) => tab.label.endsWith('links.log'));
    await vscode.window.tabGroups.close(tabs);
    await fs.rm(linkFolder, { recursive: true, force: true });
  }
  await expectPreviews('Preview demo.log');
  await vscode.window.showTextDocument(document, vscode.ViewColumn.One);

  // A second document gets its own preview. An unsaved document works too.
  const draft = await untitled(`${ESC}[31mred one${ESC}[0m`);
  await vscode.window.showTextDocument(draft, vscode.ViewColumn.One);
  await vscode.commands.executeCommand('tintlog.openPreviewToSide');
  const draftLabel = `Preview ${path.basename(draft.uri.path)}`;
  await expectPreviews(draftLabel, 'Preview demo.log');
  await waitFor('the preview of the unsaved document', shows(draft.uri, '<span class="s0">red one</span>'));

  // The preview follows an edit of the document without a command.
  const edit = new vscode.WorkspaceEdit();
  edit.insert(draft.uri, new vscode.Position(0, Number.MAX_SAFE_INTEGER), `\nsecond ${ESC}[32mgreen${ESC}[0m`);
  assert.ok(await vscode.workspace.applyEdit(edit));
  await waitFor('the preview after an edit', shows(draft.uri, 'second <span class="s1">green</span>'));

  // With automatic refresh off, an edit does not reach the preview. It does when the setting is on again.
  await config.update('autoRefresh', false, vscode.ConfigurationTarget.Global);
  try {
    const more = new vscode.WorkspaceEdit();
    more.insert(draft.uri, new vscode.Position(1, Number.MAX_SAFE_INTEGER), '\nthird');
    assert.ok(await vscode.workspace.applyEdit(more));
    await holds('the preview with automatic refresh off', () => !shows(draft.uri, 'third')());
  } finally {
    await config.update('autoRefresh', undefined, vscode.ConfigurationTarget.Global);
  }
  await waitFor('the preview after automatic refresh is on again', shows(draft.uri, 'third'));

  // A change of a setting renders the preview again.
  await config.update('theme', 'light', vscode.ConfigurationTarget.Global);
  try {
    await waitFor('the light theme', shows(draft.uri, '--vscode-editor-background:#ffffff'));
    // The preview of demo.log is behind the other preview. A hidden preview does not render.
    assert.equal(shows(file, '--vscode-editor-background:#ffffff')(), false);
    // It renders when it shows again.
    await vscode.commands.executeCommand('tintlog.openPreview', file);
    await waitFor('the hidden preview after it shows again', shows(file, '--vscode-editor-background:#ffffff'));
  } finally {
    await config.update('theme', undefined, vscode.ConfigurationTarget.Global);
  }
  const followsEditor = (uri: vscode.Uri) => (): boolean => previewHtml(uri)?.includes('--vscode-editor-background:') === false;
  await waitFor('the theme of the editor', followsEditor(file));
  await vscode.window.showTextDocument(draft, vscode.ViewColumn.One);
  await vscode.commands.executeCommand('tintlog.openPreviewToSide');
  await waitFor('the theme of the editor in the other preview', followsEditor(draft.uri));

  // The copy commands take the document that has the focus. The clipboard of the user is restored.
  const clipboard = await vscode.env.clipboard.readText();
  try {
    await vscode.window.showTextDocument(draft, vscode.ViewColumn.One);
    await vscode.commands.executeCommand('tintlog.copyPlainText');
    assert.equal(await vscode.env.clipboard.readText(), 'red one\nsecond green\nthird');
    await vscode.commands.executeCommand('tintlog.copyAnsiSource');
    assert.equal(await vscode.env.clipboard.readText(), draft.getText());
    assert.ok(draft.getText().includes(ESC));

    // With the focus on a preview, the copy commands take the source of that preview.
    await vscode.commands.executeCommand('tintlog.openPreview', file);
    await waitFor('a copy from the preview that has the focus', async () => {
      await vscode.commands.executeCommand('tintlog.copyPlainText');
      return (await vscode.env.clipboard.readText()).startsWith('http POST /v1/direct-topup 200\n');
    });
    await vscode.window.showTextDocument(draft, vscode.ViewColumn.One);
  } finally {
    await vscode.env.clipboard.writeText(clipboard);
  }

  // After the unsaved document closes, its preview keeps the last content.
  // The preview is brought to the front first, so it is visible and would render a change.
  await vscode.commands.executeCommand('tintlog.openPreviewToSide');
  await vscode.window.showTextDocument(draft, vscode.ViewColumn.One);
  await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
  await waitFor('the unsaved document to close', () => !vscode.workspace.textDocuments.includes(draft));
  await vscode.commands.executeCommand('tintlog.openPreview', draft.uri);
  await holds('the preview of the closed document', shows(draft.uri, 'second <span class="s1">green</span>'));

  // A file that changes on disk updates its preview, also when no editor tab shows the file.
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'tintlog-test-'));
  try {
    const log = vscode.Uri.file(path.join(folder, 'tail.log'));
    await fs.writeFile(log.fsPath, 'first\n');
    await vscode.commands.executeCommand('tintlog.openPreview', log);
    await waitFor('the preview of the file on disk', shows(log, 'first'));
    await fs.appendFile(log.fsPath, `${ESC}[33msecond${ESC}[0m\n`);
    await waitFor('the preview after the file grew', shows(log, '<span class="s0">second</span>'));

    // A file that keeps growing still updates. The writes stop only after the preview shows one of them.
    // The interval is shorter than the refresh delay, and long enough for the editor to report each write.
    let tick = 0;
    const writer = setInterval(() => void fs.appendFile(log.fsPath, `tick ${++tick}\n`), 150);
    try {
      await waitFor('an update while the file keeps growing', shows(log, 'tick 3'));
    } finally {
      clearInterval(writer);
    }
    await expectPreviews(draftLabel, 'Preview demo.log', 'Preview tail.log');
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }

  // The source file is never changed.
  assert.equal(document.isDirty, false);
  assert.equal(Buffer.from(await vscode.workspace.fs.readFile(file)).toString('hex'), bytesBefore);

  // Closing the tabs disposes every preview.
  await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  await expectPreviews();
  assert.equal(previewHtml(file), undefined);
  assert.equal(previewHtml(draft.uri), undefined);
}
