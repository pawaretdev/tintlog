/**
 * Renders parsed lines to an HTML page. Pure functions: no VS Code, no DOM.
 *
 * Security rules:
 * - All text from the source file goes through escapeHtml.
 * - The page has no script and no inline style attribute. Each unique style
 *   becomes one class in a single style element that carries the CSP nonce.
 * - Style values come only from fixed strings, clamped numbers and font names that pass an allow-list.
 */
import { StringDecoder } from 'string_decoder';
import { ANSI_16_DARK, ANSI_16_LIGHT, ansiVariable, resolveColor } from '../core/colors';
import { findLocations, textOf, type Fold } from '../core/folds';
import type { Line, Style } from '../core/parser';

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch]);
}

/** Returns value clamped to [min, max], or fallback when value is not a finite number. */
export function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

/** Returns the start of text that fits in maxBytes of UTF-8. Never cuts a character in half. */
export function truncateUtf8(text: string, maxBytes: number): string {
  // A character takes at least one byte, so the first slice keeps the buffer small.
  const bytes = Buffer.from(text.slice(0, maxBytes)).subarray(0, maxBytes);
  // The decoder holds back an incomplete character at the end.
  return new StringDecoder('utf8').write(bytes);
}

const GENERIC_FONT = /^(ui-monospace|monospace|ui-sans-serif|sans-serif|ui-serif|serif|system-ui)$/i;

/** Returns a safe CSS font list. Returns "" when no name in value is valid. Untrusted: read from settings. */
export function fontFamilyCss(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value
    .split(',')
    .map((name) => name.trim().replace(/^(["'])(.*)\1$/, '$2').trim())
    .filter((name) => /^[\p{L}\p{M}\p{N} ._-]+$/u.test(name))
    // A generic name works only without quotes. Every other name gets quotes.
    .map((name) => (GENERIC_FONT.test(name) ? name : `"${name}"`))
    .join(',');
}

/** Returns the CSS declarations for a style. Returns "" for the default style. */
export function styleToCss(style: Style): string {
  let fg = style.fg && resolveColor(style.fg);
  let bg = style.bg && resolveColor(style.bg);
  if (style.inverse) [fg, bg] = [bg ?? 'var(--bg)', fg ?? 'var(--fg)'];

  const css: string[] = [];
  if (style.hidden) css.push('color:transparent');
  else if (fg) css.push(`color:${fg}`);
  if (bg) css.push(`background-color:${bg}`);
  if (style.bold) css.push('font-weight:bold');
  if (style.dim) css.push('opacity:.6');
  if (style.italic) css.push('font-style:italic');
  const lines: string[] = [];
  if (style.underline) lines.push('underline');
  if (style.strike) lines.push('line-through');
  if (lines.length) css.push(`text-decoration:${lines.join(' ')}${style.underline === 2 ? ' double' : ''}`);
  // Blink is parsed but not rendered: moving text makes a log harder to read.
  return css.join(';');
}

export interface Rendered {
  /** One div for each line. */
  html: string;
  /** Class rules for the styles that the lines use. */
  css: string;
  lineCount: number;
}

/** Rows in one block. The browser skips the layout of a block that is not on the screen. */
const BLOCK_ROWS = 500;

export interface LineOptions {
  lineNumbers?: boolean;
  /** Number of the preview, for the command links. A page without it is for a browser and has no command link. */
  pageId?: number;
  /** In the order of the lines, without overlap. */
  folds?: readonly Fold[];
  /** First lines of the folds that are open. */
  open?: ReadonlySet<number>;
}

/** The arguments are numbers only, so no text of the document reaches a link. */
function commandHref(name: string, ...args: number[]): string {
  return ` href="command:tintlog.page.${name}?${encodeURIComponent(JSON.stringify(args))}"`;
}

export function renderLines(lines: Line[], { lineNumbers, pageId, folds = [], open }: LineOptions = {}): Rendered {
  const classes = new Map<string, string>();
  const html: string[] = [];
  const blocks = lines.length > BLOCK_ROWS;
  let rows = 0;

  /** Starts a row that is on the screen. Lines in a closed fold are not rows, so every full block has the same height. */
  const startRow = (): void => {
    if (blocks && rows % BLOCK_ROWS === 0) html.push(rows ? '</div>' : '', '<div class="b">');
    rows++;
  };

  const pushLine = (index: number): void => {
    const line = lines[index];
    // The number is generated content, so a search and a selection do not contain it.
    if (lineNumbers) {
      const href = pageId === undefined ? '' : `${commandHref('line', pageId, index)} tabindex="-1"`;
      html.push(`<a class="n" data-n="${index + 1}"${href}></a>`);
    }
    const locations = pageId === undefined ? [] : findLocations(textOf(line));
    let runCss = '';
    let runText = '';
    let runStart = 0;
    const endRun = (): void => {
      if (!runText) return;
      const end = runStart + runText.length;
      let text = '';
      let from = runStart;
      // A location can cross several runs. Each run gets its own part of the link.
      locations.forEach((location, match) => {
        const a = Math.max(from, location.start);
        const b = Math.min(end, location.end);
        if (a >= b) return;
        text += escapeHtml(runText.slice(from - runStart, a - runStart));
        text += `<a${commandHref('file', pageId!, index, match)}>${escapeHtml(runText.slice(a - runStart, b - runStart))}</a>`;
        from = b;
      });
      text += escapeHtml(runText.slice(from - runStart));
      if (!runCss) {
        html.push(text);
      } else {
        let name = classes.get(runCss);
        if (!name) classes.set(runCss, (name = `s${classes.size}`));
        html.push(`<span class="${name}">${text}</span>`);
      }
      runText = '';
      runStart = end;
    };
    for (const segment of line) {
      const css = styleToCss(segment.style);
      // Adjacent segments that look the same share one span.
      if (css !== runCss) {
        endRun();
        runCss = css;
      }
      runText += segment.text;
    }
    endRun();
  };
  const pushRow = (index: number, inFold = false): void => {
    if (!inFold) startRow();
    html.push('<div class="l">');
    pushLine(index);
    html.push('</div>');
  };

  let next = 0;
  for (const { kind, start, end } of folds) {
    while (next < start) pushRow(next++);
    const repeat = kind === 'repeat';
    const isOpen = pageId !== undefined && open?.has(start) === true;
    const count = end - start;
    const label = repeat ? `\u00d7${count}` : `${isOpen ? '\u25be' : '\u22ef'} ${count.toLocaleString('en-US')} lines`;
    const rowClass = repeat ? 'l' : 'f';
    startRow();
    if (pageId === undefined) {
      html.push(`<details><summary class="${rowClass}">`);
      if (repeat) pushLine(next++);
      html.push(`<b class="x" data-t="${label}"></b></summary>`);
    } else {
      html.push(`<div class="${rowClass}">`);
      if (repeat) pushLine(next++);
      const name = repeat ? `${count} equal lines` : `${count} hidden lines`;
      html.push(`<a class="x" data-t="${label}" aria-label="${name}" aria-expanded="${isOpen}"${commandHref('fold', pageId, start)}></a></div>`);
      // The link opens the fold, so the extension knows which folds are open. The search of the editor opens this element.
      if (!isOpen) html.push('<details><summary hidden></summary>');
    }
    while (next < end) pushRow(next++, !isOpen);
    if (!isOpen) html.push('</details>');
  }
  while (next < lines.length) pushRow(next++);
  if (blocks) html.push('</div>');

  let css = '';
  for (const [declarations, name] of classes) css += `.${name}{${declarations}}`;
  return { html: html.join(''), css, lineCount: lines.length };
}

const BASE_CSS = [
  'body{margin:0;padding:0;--bg:var(--vscode-editor-background,#1e1e1e);--fg:var(--vscode-editor-foreground,#d4d4d4);background:var(--bg);color:var(--fg)}',
  'main{padding:.5em 0;line-height:var(--lh)}',
  // max-content keeps every line as wide as the longest one, so the sticky line numbers hold while scrolling sideways.
  '.nowrap{min-width:max-content}',
  '.l,.f{min-height:calc(var(--lh)*1em);padding:0 1ch;white-space:pre-wrap;overflow-wrap:anywhere}',
  '.nowrap .l{white-space:pre}',
  // A click opens a code location. It keeps the colors of the log and shows a line under the mouse only.
  '.l a{color:inherit;text-decoration:none}.l a:hover{text-decoration:underline}',
  // The count of a fold stays at the right edge when its line is wider than the screen.
  '.l .x,.f .x{position:sticky;right:1ch;margin-left:1ch;font-weight:normal;color:var(--vscode-textLink-foreground,#3794ff);background:var(--bg);text-decoration:none;cursor:pointer;user-select:none;-webkit-user-select:none}',
  '.f .x{margin-left:0;left:1ch}.x::after{content:attr(data-t)}.x:hover{text-decoration:underline}',
  'summary{display:block;list-style:none;cursor:pointer}summary::-webkit-details-marker{display:none}summary[hidden]{display:none}',
  // The height of a skipped block is exact only without word wrap: then each line is one row. The last block
  // can be shorter, so it is never skipped. "auto" keeps the width of a block that was on the screen before.
  `.nowrap .b:not(:last-child){content-visibility:auto;contain-intrinsic-size:auto 1px auto calc(var(--lh)*${BLOCK_ROWS}em)}`,
  '.nums .l,.nums .f{padding-left:calc(var(--g) + 2ch)}',
  '.nums .n{display:inline-block;position:sticky;left:0;z-index:1;width:var(--g);margin-left:calc(-1*var(--g) - 2ch);padding:0 1ch;text-align:right;color:var(--vscode-editorLineNumber-foreground,#858585);background:var(--bg);user-select:none;-webkit-user-select:none}',
  '.n::before{content:attr(data-n)}.nums .f .x{left:calc(var(--g) + 2ch)}',
  '.notice{position:sticky;left:0;box-sizing:border-box;max-width:100vw;margin:0;padding:.5em 1ch;font-family:var(--vscode-font-family,sans-serif);font-size:var(--vscode-font-size,13px);color:var(--vscode-descriptionForeground,#999);border-bottom:1px solid var(--vscode-panel-border,#444)}',
  '.msg{padding:3em 2em;text-align:center;font-family:var(--vscode-font-family,sans-serif);font-size:var(--vscode-font-size,13px);color:var(--vscode-descriptionForeground,#999)}',
  '.msg h1{margin:0 0 .5em;font-size:1.3em;font-weight:normal;color:var(--fg)}',
].join('');

// A fixed theme redefines the theme variables on the body, so every rule above reads the fixed
// colors and not the colors of the editor theme.
function fixedTheme(background: string, foreground: string, muted: string, border: string, ansi: string[]): string {
  const colors = ansi.map((color, index) => `${ansiVariable(index)}:${color}`).join(';');
  return (
    `body{--vscode-editor-background:${background};--vscode-editor-foreground:${foreground};` +
    `--vscode-editorLineNumber-foreground:${muted};--vscode-descriptionForeground:${muted};` +
    `--vscode-panel-border:${border};${colors}}`
  );
}

const THEME_CSS: Record<string, string> = {
  dark: fixedTheme('#1e1e1e', '#d4d4d4', '#858585', '#444444', ANSI_16_DARK),
  light: fixedTheme('#ffffff', '#3b3b3b', '#6e7681', '#d4d4d4', ANSI_16_LIGHT),
};

function page(nonce: string, css: string, body: string, bodyClass = '', title = 'TintLog'): string {
  if (!/^[A-Za-z0-9+/=]+$/.test(nonce)) throw new Error('Invalid CSP nonce');
  return (
    '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">' +
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'">` +
    `<title>${escapeHtml(title)}</title><style nonce="${nonce}">${BASE_CSS}${css}</style></head>` +
    `<body class="${bodyClass}">${body}</body></html>`
  );
}

export interface PageOptions {
  nonce: string;
  /** Font names, separated by commas. Untrusted: read from settings. No valid name means "use the editor font". */
  fontFamily?: unknown;
  /** Pixels. Untrusted: read from settings. Below 6 means "use the editor font size". */
  fontSize?: unknown;
  /** Multiple of the font size. Untrusted: read from settings. */
  lineHeight?: unknown;
  lineNumbers?: boolean;
  wordWrap?: boolean;
  /** "dark" or "light" fixes the colors. Any other value follows the editor theme. Untrusted: read from settings. */
  theme?: unknown;
  /** Plain text shown above the content, for example a truncation message. */
  notice?: string;
  /** Makes a page for a browser, which has no editor theme. The colors apply when theme does not fix them. */
  standalone?: { title: string; theme: 'dark' | 'light' };
}

export function renderPage(content: Rendered, options: PageOptions): string {
  const fontSize = clampNumber(options.fontSize, 0, 64, 13);
  const family = fontFamilyCss(options.fontFamily) || 'var(--vscode-editor-font-family,monospace)';
  const lineHeight = clampNumber(options.lineHeight, 1, 3, 1.5);
  const size = fontSize >= 6 ? `${fontSize}px` : 'var(--vscode-editor-font-size,13px)';
  const gutter = String(content.lineCount).length;
  // The lookup accepts only the two known names, so a setting value never reaches the style sheet.
  const name = options.theme === 'dark' || options.theme === 'light' ? options.theme : options.standalone?.theme;
  const theme = name ? THEME_CSS[name] : '';
  const css = `${theme}main{font-family:${family};font-size:${size};--lh:${lineHeight};--g:${gutter}ch}${content.css}`;

  const classes = [options.lineNumbers ? 'nums' : '', options.wordWrap ? '' : 'nowrap'].filter(Boolean).join(' ');
  const notice = options.notice ? `<p class="notice">${escapeHtml(options.notice)}</p>` : '';
  // An editor handles an exported page better with one element on each line than with one very long line.
  const html = options.standalone ? content.html.replace(/<\/div>(?=<div)/g, '</div>\n') : content.html;
  return page(options.nonce, css, `${notice}<main>${html}</main>`, classes, options.standalone?.title);
}

/** A page with a short message, for the empty state and for errors. */
export function renderMessage(title: string, detail: string, nonce: string): string {
  return page(nonce, '', `<div class="msg"><h1>${escapeHtml(title)}</h1><p>${escapeHtml(detail)}</p></div>`);
}
