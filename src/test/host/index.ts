/**
 * Runs inside a real extension host. Start it with "npm run test:host".
 * The editor calls run() and exits with an error code when run() rejects.
 */
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'path';
import * as vscode from 'vscode';
import { previewHtml, render } from '../../extension';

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

const shows = (uri: vscode.Uri, text: string) => (): boolean => previewHtml(uri)?.includes(text) === true;

export async function run(): Promise<void> {
  const config = vscode.workspace.getConfiguration('tintlog');
  const file = vscode.Uri.file(path.resolve(__dirname, '../../../examples/demo.log'));
  const bytesBefore = Buffer.from(await vscode.workspace.fs.readFile(file)).toString('hex');
  const document = await vscode.workspace.openTextDocument(file);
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

  // A document over the line limit is cut, and the page says so.
  await config.update('maxLines', 100, vscode.ConfigurationTarget.Global);
  try {
    const long = render(await untitled(Array.from({ length: 150 }, (_, i) => `line ${i + 1}`).join('\n')), NONCE);
    assert.equal(long.match(/<div class="l">/g)?.length, 100);
    assert.ok(long.includes('line 100</div></main>'));
    assert.ok(long.includes('Preview truncated: showing the first 100 of 150 lines. Raise the tintlog.maxLines setting to show more.'));
  } finally {
    await config.update('maxLines', undefined, vscode.ConfigurationTarget.Global);
  }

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
