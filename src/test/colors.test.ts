import assert from 'node:assert/strict';
import { test } from 'node:test';
import { paletteToCss, resolveColor, rgbToCss } from '../core/colors';

test('the first 16 colors follow the theme and have a fallback', () => {
  assert.equal(paletteToCss(1), 'var(--vscode-terminal-ansiRed,#cd3131)');
  assert.equal(paletteToCss(5), 'var(--vscode-terminal-ansiMagenta,#bc3fbc)');
  assert.equal(paletteToCss(8), 'var(--vscode-terminal-ansiBrightBlack,#666666)');
  assert.equal(paletteToCss(15), 'var(--vscode-terminal-ansiBrightWhite,#e5e5e5)');
});

test('resolves the 6x6x6 color cube', () => {
  assert.equal(paletteToCss(16), '#000000');
  assert.equal(paletteToCss(21), '#0000ff');
  assert.equal(paletteToCss(46), '#00ff00');
  assert.equal(paletteToCss(196), '#ff0000');
  assert.equal(paletteToCss(208), '#ff8700');
  assert.equal(paletteToCss(231), '#ffffff');
});

test('resolves the 24 grays', () => {
  assert.equal(paletteToCss(232), '#080808');
  assert.equal(paletteToCss(244), '#808080');
  assert.equal(paletteToCss(255), '#eeeeee');
});

test('rejects an invalid palette index', () => {
  for (const index of [-1, 256, 1.5, NaN, Infinity]) assert.equal(paletteToCss(index), undefined);
});

test('true color clamps channels and rejects values that are not numbers', () => {
  assert.equal(rgbToCss(255, 128, 0), '#ff8000');
  assert.equal(rgbToCss(999, -5, 12.4), '#ff000c');
  assert.equal(rgbToCss(NaN, 0, 0), undefined);
  assert.equal(rgbToCss(0, Infinity, 0), undefined);
  assert.equal(resolveColor({ kind: 'rgb', r: 1, g: 2, b: 3 }), '#010203');
  assert.equal(resolveColor({ kind: 'palette', index: 196 }), '#ff0000');
});

test('every palette color is a safe CSS value', () => {
  const safe = /^(#[0-9a-f]{6}|var\(--vscode-terminal-ansi[A-Za-z]+,#[0-9a-f]{6}\))$/;
  for (let index = 0; index < 256; index++) assert.match(paletteToCss(index) ?? '', safe);
});
