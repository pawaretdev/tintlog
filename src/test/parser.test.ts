import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_STYLE, parseAnsi, toPlainText, type Color, type Style } from '../core/parser';

const ESC = '\u001b';
const BEL = '\u0007';

const style = (overrides: Partial<Style>): Style => ({ ...DEFAULT_STYLE, ...overrides });
const palette = (index: number): Color => ({ kind: 'palette', index });
/** Parses one line and returns [text, style] pairs. */
const one = (input: string): Array<[string, Style]> => {
  const lines = parseAnsi(input);
  assert.equal(lines.length, 1);
  return lines[0].map((segment) => [segment.text, segment.style]);
};
/** The style of the text "x" that follows the given SGR parameters. */
const after = (params: string): Style => one(`${ESC}[${params}mx`)[0][1];

test('parses the example from the product spec', () => {
  const lines = parseAnsi(
    `${ESC}[0;35mhttp${ESC}[0m POST /api/users 200\n` +
      `${ESC}[0;32minfo${ESC}[0m User created successfully\n` +
      `${ESC}[1;31merror${ESC}[0m Database connection failed`,
  );
  assert.deepEqual(lines, [
    [{ text: 'http', style: style({ fg: palette(5) }) }, { text: ' POST /api/users 200', style: DEFAULT_STYLE }],
    [{ text: 'info', style: style({ fg: palette(2) }) }, { text: ' User created successfully', style: DEFAULT_STYLE }],
    [{ text: 'error', style: style({ bold: true, fg: palette(1) }) }, { text: ' Database connection failed', style: DEFAULT_STYLE }],
  ]);
});

test('keeps the literal text "\\x1b[31m" as plain text', () => {
  assert.deepEqual(one('\\x1b[31mred?'), [['\\x1b[31mred?', DEFAULT_STYLE]]);
});

test('supports every text style and its reset', () => {
  assert.deepEqual(after('1'), style({ bold: true }));
  assert.deepEqual(after('2'), style({ dim: true }));
  assert.deepEqual(after('3'), style({ italic: true }));
  assert.deepEqual(after('4'), style({ underline: 1 }));
  assert.deepEqual(after('5'), style({ blink: true }));
  assert.deepEqual(after('7'), style({ inverse: true }));
  assert.deepEqual(after('8'), style({ hidden: true }));
  assert.deepEqual(after('9'), style({ strike: true }));
  assert.deepEqual(after('21'), style({ underline: 2 }));
  assert.deepEqual(after('1;2;22'), DEFAULT_STYLE);
  assert.deepEqual(after('3;23'), DEFAULT_STYLE);
  assert.deepEqual(after('4;24'), DEFAULT_STYLE);
  assert.deepEqual(after('21;24'), DEFAULT_STYLE);
  assert.deepEqual(after('5;25'), DEFAULT_STYLE);
  assert.deepEqual(after('7;27'), DEFAULT_STYLE);
  assert.deepEqual(after('8;28'), DEFAULT_STYLE);
  assert.deepEqual(after('9;29'), DEFAULT_STYLE);
});

test('supports standard, bright and default colors', () => {
  assert.deepEqual(after('30'), style({ fg: palette(0) }));
  assert.deepEqual(after('37'), style({ fg: palette(7) }));
  assert.deepEqual(after('40'), style({ bg: palette(0) }));
  assert.deepEqual(after('47'), style({ bg: palette(7) }));
  assert.deepEqual(after('90'), style({ fg: palette(8) }));
  assert.deepEqual(after('97'), style({ fg: palette(15) }));
  assert.deepEqual(after('100'), style({ bg: palette(8) }));
  assert.deepEqual(after('107'), style({ bg: palette(15) }));
  assert.deepEqual(after('31;42;39'), style({ bg: palette(2) }));
  assert.deepEqual(after('31;42;49'), style({ fg: palette(1) }));
});

test('supports 256 colors and true color', () => {
  assert.deepEqual(after('38;5;208'), style({ fg: palette(208) }));
  assert.deepEqual(after('48;5;17'), style({ bg: palette(17) }));
  assert.deepEqual(after('38;2;255;128;0'), style({ fg: { kind: 'rgb', r: 255, g: 128, b: 0 } }));
  assert.deepEqual(after('48;2;1;2;3'), style({ bg: { kind: 'rgb', r: 1, g: 2, b: 3 } }));
  assert.deepEqual(after('38;2;999;0;0'), style({ fg: { kind: 'rgb', r: 255, g: 0, b: 0 } }));
  assert.deepEqual(after('1;38;5;208;4'), style({ bold: true, underline: 1, fg: palette(208) }));
});

test('supports the colon forms', () => {
  assert.deepEqual(after('38:5:208'), style({ fg: palette(208) }));
  assert.deepEqual(after('38:2:1:2:3'), style({ fg: { kind: 'rgb', r: 1, g: 2, b: 3 } }));
  assert.deepEqual(after('48:2::1:2:3;1'), style({ bold: true, bg: { kind: 'rgb', r: 1, g: 2, b: 3 } }));
  assert.deepEqual(after('4:3'), style({ underline: 1 }));
  assert.deepEqual(after('4;4:0'), DEFAULT_STYLE);
});

test('a bad extended color does not swallow the parameters after it', () => {
  assert.deepEqual(after('38;5;300;1'), style({ bold: true }));
  assert.deepEqual(after('38;5'), DEFAULT_STYLE);
  assert.deepEqual(after('38;2;1;2'), DEFAULT_STYLE);
  assert.deepEqual(after('38'), DEFAULT_STYLE);
  assert.deepEqual(after('38;9;1'), style({ bold: true }));
});

test('treats empty parameters as 0', () => {
  assert.deepEqual(one(`${ESC}[1mA${ESC}[mB`), [['A', style({ bold: true })], ['B', DEFAULT_STYLE]]);
  assert.deepEqual(after('1;;31'), style({ fg: palette(1) }));
  assert.deepEqual(after('31;'), DEFAULT_STYLE);
});

test('ignores unsupported SGR codes', () => {
  assert.deepEqual(after('1;73;99999999999999999999;31'), style({ bold: true, fg: palette(1) }));
});

test('keeps the style across segments and lines', () => {
  const lines = parseAnsi(`${ESC}[31mA${ESC}[1mB\nC${ESC}[0mD`);
  const red = style({ fg: palette(1) });
  const boldRed = style({ bold: true, fg: palette(1) });
  assert.deepEqual(lines, [
    [{ text: 'A', style: red }, { text: 'B', style: boldRed }],
    [{ text: 'C', style: boldRed }, { text: 'D', style: DEFAULT_STYLE }],
  ]);
});

test('drops escape sequences that are not SGR', () => {
  const plain = (input: string): void => assert.deepEqual(one(input), [['a', DEFAULT_STYLE], ['b', DEFAULT_STYLE]]);
  plain(`a${ESC}[2Ab`); // cursor up
  plain(`a${ESC}[2Jb`); // clear screen
  plain(`a${ESC}[?25lb`); // hide cursor
  plain(`a${ESC}[>4;2mb`); // private sequence that ends in "m"
  plain(`a${ESC}[1 qb`); // intermediate byte
  plain(`a${ESC}(Bb`); // charset selection
  plain(`a${ESC}cb`); // full reset
  plain(`a${ESC}]0;Window title${BEL}b`); // OSC ended by BEL
  plain(`a${ESC}]8;;https://example.com${ESC}\\b`); // OSC ended by ST
  plain(`a${ESC}Pq#0;2;0;0;0${ESC}\\b`); // DCS
});

test('keeps the link text of an OSC 8 hyperlink', () => {
  const text = one(`${ESC}]8;;https://example.com${ESC}\\link${ESC}]8;;${ESC}\\!`).map(([t]) => t).join('');
  assert.equal(text, 'link!');
});

test('recovers from malformed and unterminated sequences', () => {
  assert.deepEqual(one(`a${ESC}`), [['a', DEFAULT_STYLE]]);
  assert.deepEqual(one(`a${ESC}[31`), [['a', DEFAULT_STYLE]]);
  assert.deepEqual(one(`a${ESC}[31${ESC}[1mb`), [['a', DEFAULT_STYLE], ['b', style({ bold: true })]]);
  assert.deepEqual(one(`a${ESC}ไทย`), [['a', DEFAULT_STYLE], ['ไทย', DEFAULT_STYLE]]);
  assert.deepEqual(one(`a${ESC}${ESC}[1mb`), [['a', DEFAULT_STYLE], ['b', style({ bold: true })]]);
  // A newline ends a broken sequence, so the next line is not lost.
  assert.deepEqual(parseAnsi(`a${ESC}[31\nb${ESC}]0;title\nc`), [
    [{ text: 'a', style: DEFAULT_STYLE }],
    [{ text: 'b', style: DEFAULT_STYLE }],
    [{ text: 'c', style: DEFAULT_STYLE }],
  ]);
});

test('preserves whitespace, empty lines and Unicode', () => {
  const lines = parseAnsi(`\tสวัสดี  ครับ 🎉\r\n\n${ESC}[32m👨‍👩‍👧 ok${ESC}[0m\n`);
  assert.deepEqual(lines, [
    [{ text: '\tสวัสดี  ครับ 🎉', style: DEFAULT_STYLE }],
    [],
    [{ text: '👨‍👩‍👧 ok', style: style({ fg: palette(2) }) }],
    [],
  ]);
});

test('drops control characters but keeps tabs', () => {
  assert.equal(one(`a${BEL}\u0000b\tc\u007f\rd`).map(([t]) => t).join(''), 'ab\tcd');
  assert.deepEqual(parseAnsi(''), [[]]);
});

test('never throws and keeps one output line per input line on arbitrary input', () => {
  const alphabet = [ESC, ESC, '[', ']', ';', ':', 'm', '0', '1', '3', '8', '5', '2', '?', '\n', BEL, '\\', 'P', 'a', ' ', 'ก', '🎉', '\u0000'];
  // Small deterministic generator, so a failure is repeatable.
  let seed = 42;
  const next = (): number => (seed = (seed * 1103515245 + 12345) & 0x7fffffff);
  for (let round = 0; round < 2000; round++) {
    let input = '';
    for (let i = next() % 40; i > 0; i--) input += alphabet[next() % alphabet.length];
    const lines = parseAnsi(input);
    assert.equal(lines.length, input.split('\n').length, JSON.stringify(input));
    for (const line of lines) {
      for (const segment of line) assert.doesNotMatch(segment.text, /[\u0000-\u0008\u000a-\u001f\u007f]/);
    }
    // The plain text is the same text that the parser gives for the whole input.
    const text = lines.map((line) => line.map((segment) => segment.text).join('')).join('\n');
    assert.equal(toPlainText(input), text, JSON.stringify(input));
  }
});

test('returns the plain text without sequences', () => {
  assert.equal(
    toPlainText(`${ESC}[0;35mhttp${ESC}[0m POST /api/users 200\r\n\n${ESC}[1;31merror${ESC}[0m\tfailed ${ESC}[2Kก🎉\n`),
    'http POST /api/users 200\n\nerror\tfailed ก🎉\n',
  );
  // An unterminated sequence ends at its line, and the literal text is not a sequence.
  assert.equal(toPlainText(`a${ESC}]0;title\nb \\x1b[31m c`), 'a\nb \\x1b[31m c');
  assert.equal(toPlainText(''), '');
});
