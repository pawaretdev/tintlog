import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import type { Fold } from '../core/folds';
import { DEFAULT_STYLE, parseAnsi } from '../core/parser';
import { escapeHtml, fontFamilyCss, renderLines, renderMessage, renderPage, styleToCss, truncateUtf8 } from '../render/html';

const ESC = '\u001b';
const NONCE = 'dGVzdG5vbmNl';
const render = (input: string) => renderLines(parseAnsi(input));

test('escapes text so log content is never read as HTML', () => {
  assert.equal(escapeHtml(`<a href="x" onclick='y'>&</a>`), '&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;&lt;/a&gt;');
  const { html } = render(`<script>alert(1)</script>${ESC}[31m<img src=x onerror=alert(1)>`);
  assert.equal(
    html,
    '<div class="l">&lt;script&gt;alert(1)&lt;/script&gt;<span class="s0">&lt;img src=x onerror=alert(1)&gt;</span></div>',
  );
});

test('renders the example from the product spec', () => {
  const { html, css } = render(`${ESC}[0;35mhttp${ESC}[0m POST /api/users 200\n${ESC}[1;31merror${ESC}[0m failed`);
  assert.equal(
    html,
    '<div class="l"><span class="s0">http</span> POST /api/users 200</div>' +
      '<div class="l"><span class="s1">error</span> failed</div>',
  );
  assert.equal(
    css,
    '.s0{color:var(--vscode-terminal-ansiMagenta,#bc3fbc)}' +
      '.s1{color:var(--vscode-terminal-ansiRed,#cd3131);font-weight:bold}',
  );
});

test('reuses one class per style and merges segments that look the same', () => {
  // The second SGR changes nothing visible, so A and B share one span. C reuses the class.
  const { html, css, lineCount } = render(`${ESC}[31mA${ESC}[31mB${ESC}[0m-${ESC}[31mC\n\nplain`);
  assert.equal(
    html,
    '<div class="l"><span class="s0">AB</span>-<span class="s0">C</span></div>' +
      '<div class="l"></div>' +
      '<div class="l"><span class="s0">plain</span></div>',
  );
  assert.equal(css, '.s0{color:var(--vscode-terminal-ansiRed,#cd3131)}');
  assert.equal(lineCount, 3);
});

test('groups the lines of a long document in blocks', () => {
  const long = (count: number) => render(Array.from({ length: count }, (_, i) => `${i + 1}`).join('\n'));
  assert.ok(!long(500).html.includes('class="b'));
  const { html, lineCount } = long(1001);
  assert.equal(lineCount, 1001);
  assert.ok(html.startsWith('<div class="b"><div class="l">1</div><div class="l">2</div>'));
  assert.ok(html.includes('<div class="l">500</div></div><div class="b"><div class="l">501</div>'));
  assert.ok(html.endsWith('<div class="l">1000</div></div><div class="b"><div class="l">1001</div></div>'));
  // The browser skips the blocks that are not on the screen. The last block is never skipped: it can be shorter.
  assert.ok(
    renderPage(long(1001), { nonce: NONCE }).includes(
      '.nowrap .b:not(:last-child){content-visibility:auto;contain-intrinsic-size:auto 1px auto calc(var(--lh)*500em)}',
    ),
  );
});

const REPEAT: Fold = { kind: 'repeat', start: 1, end: 4 };
const command = (name: string, args: string): string => `href="command:tintlog.page.${name}?${args}"`;

test('a closed fold hides its lines but keeps them in the page', () => {
  const lines = parseAnsi('a\nb\nb\nb\nc');
  const closed = renderLines(lines, { lineNumbers: true, pageId: 7, folds: [REPEAT] }).html;
  const number = (n: number): string => `<a class="n" data-n="${n}" ${command('line', `%5B7%2C${n - 1}%5D`)} tabindex="-1"></a>`;
  const badge = (open: boolean): string =>
    `<a class="x" data-t="×3" aria-label="3 equal lines" aria-expanded="${open}" ${command('fold', '%5B7%2C1%5D')}></a>`;
  const row = (n: number, text: string): string => `<div class="l">${number(n)}${text}</div>`;
  assert.equal(
    closed,
    row(1, 'a') + row(2, `b${badge(false)}`) + `<details><summary hidden></summary>${row(3, 'b')}${row(4, 'b')}</details>` + row(5, 'c'),
  );
  const open = renderLines(lines, { lineNumbers: true, pageId: 7, folds: [REPEAT], open: new Set([1]) }).html;
  assert.equal(open, row(1, 'a') + row(2, `b${badge(true)}`) + row(3, 'b') + row(4, 'b') + row(5, 'c'));
});

test('a filter fold has its own row', () => {
  const folds: Fold[] = [{ kind: 'filter', start: 0, end: 2 }];
  const { html } = renderLines(parseAnsi('a\nb\nc'), { pageId: 1, folds });
  assert.ok(html.startsWith('<div class="f"><a class="x" data-t="⋯ 2 lines"'));
  assert.ok(html.endsWith('<div class="l">a</div><div class="l">b</div></details><div class="l">c</div>'));
});

test('lines in a closed fold do not count as rows of a block', () => {
  const lines = parseAnsi(Array.from({ length: 1500 }, (_, i) => `${i}`).join('\n'));
  const folds: Fold[] = [{ kind: 'filter', start: 10, end: 910 }];
  // The first block has 10 lines, the row of the fold and 489 lines after it.
  const blocks = renderLines(lines, { pageId: 1, folds }).html.split('<div class="b">').slice(1);
  assert.equal(blocks.length, 2);
  assert.ok(blocks[1].startsWith('<div class="l">1399</div>'));
  // The lines of an open fold are rows.
  assert.equal(renderLines(lines, { pageId: 1, folds, open: new Set([10]) }).html.split('<div class="b">').length - 1, 4);
});

test('a page for a browser folds without command links', () => {
  const { html } = renderLines(parseAnsi('a\nsrc/b.ts:1\nsrc/b.ts:1\nsrc/b.ts:1'), { lineNumbers: true, folds: [REPEAT], open: new Set([1]) });
  assert.ok(html.includes('<details><summary class="l"><a class="n" data-n="2"></a>src/b.ts:1<b class="x" data-t="×3"></b></summary>'));
  assert.doesNotMatch(html, /href|command:/);
});

test('links a code location across styles and puts numbers only in the link', () => {
  const link = (text: string): string => `<a ${command('file', '%5B1%2C0%2C0%5D')}>${text}</a>`;
  assert.equal(
    renderLines(parseAnsi(`at ${ESC}[36msrc/b.ts${ESC}[0m:${ESC}[33m12${ESC}[0m!`), { pageId: 1 }).html,
    `<div class="l">at <span class="s0">${link('src/b.ts')}</span>${link(':')}<span class="s1">${link('12')}</span>!</div>`,
  );
});

test('a page for a browser has fixed colors, a title and one element on each line', () => {
  const page = (theme?: string): string =>
    renderPage(render('a\nb'), { nonce: NONCE, theme, standalone: { title: '<x>.log', theme: 'light' } });
  assert.ok(page('auto').includes('body{--vscode-editor-background:#ffffff;'));
  // The theme setting wins.
  assert.ok(page('dark').includes('body{--vscode-editor-background:#1e1e1e;'));
  assert.ok(page().includes('<title>&lt;x&gt;.log</title>'));
  assert.ok(page().includes('<main><div class="l">a</div>\n<div class="l">b</div></main>'));
  assert.doesNotMatch(page(), /<script|style="/);
});

test('maps every style to CSS', () => {
  const css = (overrides: object) => styleToCss({ ...DEFAULT_STYLE, ...overrides });
  assert.equal(css({}), '');
  assert.equal(css({ blink: true }), '');
  assert.equal(css({ dim: true, italic: true }), 'opacity:.6;font-style:italic');
  assert.equal(css({ underline: 1, strike: true }), 'text-decoration:underline line-through');
  assert.equal(css({ underline: 2 }), 'text-decoration:underline double');
  assert.equal(css({ strike: true }), 'text-decoration:line-through');
  assert.equal(css({ hidden: true, fg: { kind: 'palette', index: 196 } }), 'color:transparent');
  assert.equal(css({ bg: { kind: 'rgb', r: 0, g: 0, b: 255 } }), 'background-color:#0000ff');
});

test('inverse swaps the colors and uses the theme colors as defaults', () => {
  const css = (overrides: object) => styleToCss({ ...DEFAULT_STYLE, inverse: true, ...overrides });
  assert.equal(css({}), 'color:var(--bg);background-color:var(--fg)');
  assert.equal(css({ fg: { kind: 'palette', index: 196 } }), 'color:var(--bg);background-color:#ff0000');
  assert.equal(
    css({ fg: { kind: 'palette', index: 196 }, bg: { kind: 'palette', index: 21 } }),
    'color:#0000ff;background-color:#ff0000',
  );
});

test('drops a color that is not valid instead of writing bad CSS', () => {
  assert.equal(styleToCss({ ...DEFAULT_STYLE, bold: true, fg: { kind: 'palette', index: 999 } }), 'font-weight:bold');
  assert.equal(styleToCss({ ...DEFAULT_STYLE, fg: { kind: 'rgb', r: NaN, g: 0, b: 0 } }), '');
});

test('the page has a strict CSP, no script and no inline style attribute', () => {
  const page = renderPage(render(`${ESC}[31mred${ESC}[0m\nสวัสดี 🎉`), { nonce: NONCE, lineNumbers: true });
  assert.ok(page.includes(`content="default-src 'none'; style-src 'nonce-${NONCE}'"`));
  assert.ok(page.includes(`<style nonce="${NONCE}">`));
  assert.ok(page.includes('<body class="nums nowrap">'));
  assert.ok(page.includes('สวัสดี 🎉'));
  assert.doesNotMatch(page, /<script|style="|\son\w+=/);
});

test('clamps settings and rejects values that are not numbers', () => {
  const content = render('x');
  const family = 'font-family:var(--vscode-editor-font-family,monospace)';
  const main = (options: object): string => /main\{font-family:[^}]*\}/.exec(renderPage(content, { nonce: NONCE, ...options }))![0];
  assert.equal(main({}), `main{${family};font-size:13px;--lh:1.5;--g:1ch}`);
  assert.equal(main({ fontSize: 0 }), `main{${family};font-size:var(--vscode-editor-font-size,13px);--lh:1.5;--g:1ch}`);
  assert.equal(main({ fontSize: 14, lineHeight: 2 }), `main{${family};font-size:14px;--lh:2;--g:1ch}`);
  assert.equal(main({ fontSize: 9999, lineHeight: 0 }), `main{${family};font-size:64px;--lh:1;--g:1ch}`);
  assert.equal(
    main({ fontSize: '12px}body{display:none', lineHeight: NaN }),
    `main{${family};font-size:13px;--lh:1.5;--g:1ch}`,
  );
  assert.equal(main({ fontFamily: 'Menlo, monospace' }), 'main{font-family:"Menlo",monospace;font-size:13px;--lh:1.5;--g:1ch}');
});

test('accepts plain font names only', () => {
  assert.equal(fontFamilyCss(`Fira Code, 'SF Mono', "Noto Sans Thai", ฟอนต์ไทย, MONOSPACE`), '"Fira Code","SF Mono","Noto Sans Thai","ฟอนต์ไทย",MONOSPACE');
  for (const bad of [
    'x}body{display:none',
    '</style><script>alert(1)</script>',
    'x;color:red',
    'url(https://example.com/f)',
    'x\\',
    'a"b',
    "'a",
    'a\nb',
    'var(--x)',
    '',
    ' , ',
    7,
    null,
    undefined,
  ]) {
    assert.equal(fontFamilyCss(bad), '', String(bad));
  }
  // A bad name does not remove the good ones.
  assert.equal(fontFamilyCss('a}b, Menlo'), '"Menlo"');
});

test('every name in the default font list passes the check', () => {
  const manifest = JSON.parse(readFileSync(path.resolve(__dirname, '../../package.json'), 'utf8'));
  const value = manifest.contributes.configuration.properties['tintlog.fontFamily'].default;
  assert.equal(fontFamilyCss(value), 'ui-monospace,"SFMono-Regular","Consolas","Liberation Mono",monospace');
});

test('cuts text by its size in bytes and keeps characters whole', () => {
  assert.equal(truncateUtf8('abcdef', 4), 'abcd');
  assert.equal(truncateUtf8('abc', 10), 'abc');
  // A Thai character takes 3 bytes and an emoji takes 4.
  assert.equal(truncateUtf8('กขค', 8), 'กข');
  assert.equal(truncateUtf8('a🎉b', 4), 'a');
  assert.equal(truncateUtf8('a🎉b', 5), 'a🎉');
  // The limit falls between the two halves of a surrogate pair.
  assert.equal(truncateUtf8('a🎉b', 2), 'a');
});

test('sets the classes for line numbers and word wrap', () => {
  const content = render('x');
  assert.ok(renderPage(content, { nonce: NONCE }).includes('<body class="nowrap">'));
  assert.ok(renderPage(content, { nonce: NONCE, lineNumbers: true, wordWrap: true }).includes('<body class="nums">'));
});

test('a fixed theme redefines the theme colors, and any other value follows the editor', () => {
  const content = render('x');
  const css = (theme: unknown): string => /<style[^>]*>(.*)<\/style>/.exec(renderPage(content, { nonce: NONCE, theme }))![1];
  const auto = css('auto');
  assert.ok(!auto.includes('--vscode-editor-background:'));
  assert.ok(css('light').includes('body{--vscode-editor-background:#ffffff;--vscode-editor-foreground:#3b3b3b;'));
  assert.ok(css('light').includes(';--vscode-terminal-ansiRed:#cd3131;--vscode-terminal-ansiGreen:#107c10;'));
  assert.ok(css('light').includes(';--vscode-terminal-ansiBrightWhite:#a5a5a5}main{'));
  assert.ok(css('dark').includes('body{--vscode-editor-background:#1e1e1e;'));
  assert.ok(css('dark').includes(';--vscode-terminal-ansiBrightBlack:#666666;'));
  // A setting value never reaches the style sheet.
  for (const bad of ['Light', 'light}body{display:none', 'constructor', '__proto__', 7, null, undefined]) {
    assert.equal(css(bad), auto);
  }
});

test('escapes the notice and the message page', () => {
  const page = renderPage(render('x'), { nonce: NONCE, notice: '<b>cut</b>' });
  assert.ok(page.includes('<p class="notice">&lt;b&gt;cut&lt;/b&gt;</p>'));
  const message = renderMessage('Oops <1>', 'a & b', NONCE);
  assert.ok(message.includes('<h1>Oops &lt;1&gt;</h1><p>a &amp; b</p>'));
});

test('rejects a nonce that could break out of the attribute', () => {
  assert.throws(() => renderMessage('t', 'd', `x" onload="alert(1)`));
});
