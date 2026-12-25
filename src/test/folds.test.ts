import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findFolds, findLocations, listColors } from '../core/folds';
import { parseAnsi } from '../core/parser';

const ESC = '\u001b';
const red = (text: string): string => `${ESC}[31m${text}${ESC}[0m`;
const folds = (lines: string[], options: { repeats?: boolean; color?: string }) =>
  findFolds(parseAnsi(lines.join('\n')), options).map(({ kind, start, end }) => `${kind} ${start}-${end}`);

test('folds equal lines that follow each other', () => {
  const lines = ['a', 'b', 'b', 'b', 'a', '', '', 'c', 'c'];
  assert.deepEqual(folds(lines, { repeats: true }), ['repeat 1-4', 'repeat 7-9']);
  assert.deepEqual(folds(lines, {}), []);
});

test('lines that differ only in the time are equal', () => {
  const same = (...lines: string[]) => folds(lines, { repeats: true }).length === 1;
  assert.ok(same('09:41:02 retry', '09:41:03 retry'));
  assert.ok(same('2026-12-25T09:41:02.123Z retry', '2026-12-25T09:41:07.001Z retry'));
  assert.ok(same('[2026-12-25 09:41:02,123+07:00] retry', '[2026-12-26 09:41:07,9+07:00] retry'));
  assert.ok(!same('09:41:02 retry 1', '09:41:03 retry 2'));
  assert.ok(!same('took 12 ms', 'took 13 ms'));
});

test('a color filter folds the lines away from the color', () => {
  const lines = Array.from({ length: 20 }, (_, i) => (i === 10 ? red('error') : `line ${i}`));
  assert.deepEqual(folds(lines, { color: 'Red' }), ['filter 0-7', 'filter 14-20']);
  assert.deepEqual(folds(lines, { color: 'Blue' }), ['filter 0-20']);
  // One hidden line stays, because the row of a fold takes the same space.
  assert.deepEqual(folds(lines.slice(6), { color: 'Red' }), ['filter 8-14']);
  // Equal lines on the screen still fold, up to the first hidden line.
  assert.deepEqual(folds([red('x'), 'same', 'same', 'same', 'same', 'same'], { color: 'Red', repeats: true }), [
    'repeat 1-4',
    'filter 4-6',
  ]);
});

test('lists the colors with the number of lines', () => {
  const lines = parseAnsi(
    [`${red('a')} ${red('b')}`, `${ESC}[1;31mc${ESC}[0m`, `${ESC}[91md`, 'still bright', `${ESC}[0;48;5;196m ${ESC}[38;5;9;49m ${ESC}[0m`].join('\n'),
  );
  assert.deepEqual(listColors(lines), [
    { name: 'Red', count: 2, sample: 'a b' },
    { name: 'Bright Red', count: 2, sample: 'd' },
    { name: '#ff0000', count: 1, sample: '' },
  ]);
});

test('names the bright black color gray', () => {
  assert.deepEqual(listColors(parseAnsi(`${ESC}[90ma`)).map(({ name }) => name), ['Gray']);
});

test('finds code locations', () => {
  const find = (text: string) => findLocations(text).map(({ path, line, column }) => `${path}|${line}|${column}`);
  assert.deepEqual(find('at src/app.ts:42'), ['src/app.ts|42|1']);
  assert.deepEqual(find('    at run (/srv/app/a.ts:12:5)'), ['/srv/app/a.ts|12|5']);
  assert.deepEqual(find('[./a/b.go:3] ../c/d.rs:4:'), ['./a/b.go|3|1', '../c/d.rs|4|1']);
  assert.deepEqual(find('app/(shop)/[id]/page.tsx:7'), ['app/(shop)/[id]/page.tsx|7|1']);
  assert.deepEqual(find('C:\\work\\a.ts:9:2'), ['C:\\work\\a.ts|9|2']);
  assert.deepEqual(find('09:41:02 http://example.com:80/a localhost:3000 app.ts:4 a/b:5 a/b.ts'), []);
  const [location] = findLocations('see src/app.ts:42:7 now');
  assert.equal('see src/app.ts:42:7 now'.slice(location.start, location.end), 'src/app.ts:42:7');
});

test('stays fast on a long line without spaces', () => {
  const start = performance.now();
  findLocations('a/'.repeat(500_000) + 'b.ts:1');
  findLocations('(a:1'.repeat(100_000));
  findLocations('('.repeat(1_500_000) + 'a/b.ts:1');
  findFolds(parseAnsi('1:2'.repeat(300_000)), { repeats: true });
  assert.ok(performance.now() - start < 2000);
});
