/**
 * Decides which lines fold: runs of equal lines, and the lines that a color filter hides.
 * Also finds the colors and the code locations of a line. It has no dependency on VS Code or the DOM.
 */
import { resolveColor } from './colors';
import type { Color, Line } from './parser';

/** Lines around a match that a color filter keeps. */
const CONTEXT = 3;

/** A range of lines, end not included. "repeat" keeps its first line on the screen. "filter" hides every line. */
export interface Fold {
  readonly kind: 'repeat' | 'filter';
  readonly start: number;
  readonly end: number;
}

export interface FoldOptions {
  /** Fold equal lines that follow each other. */
  repeats?: boolean;
  /** Name of a color from listColors. Lines away from this color fold. */
  color?: string;
}

export const textOf = (line: Line): string => line.map((segment) => segment.text).join('');

const TIME = /\b(?:\d{4}[-/]\d\d[-/]\d\d[T ])?\d\d:\d\d:\d\d(?:[.,]\d{1,9})?(?:Z\b|[+-]\d\d:?\d\d\b)?/g;

/** Returns folds in the order of the lines. Folds never overlap. A fold has at least two lines. */
export function findFolds(lines: Line[], { repeats, color }: FoldOptions): Fold[] {
  const folds: Fold[] = [];
  const shown = color === undefined ? undefined : new Uint8Array(lines.length);
  if (shown) {
    lines.forEach((line, index) => {
      if (colorsOf(line).has(color!)) shown.fill(1, Math.max(0, index - CONTEXT), index + CONTEXT + 1);
    });
  }
  // Lines that differ only in the time are equal.
  const key = (index: number): string => textOf(lines[index]).replace(TIME, '\0');

  for (let start = 0, end; start < lines.length; start = end) {
    end = start + 1;
    if (shown && !shown[start]) {
      while (end < lines.length && !shown[end]) end++;
      if (end - start > 1) folds.push({ kind: 'filter', start, end });
    } else if (repeats) {
      const first = key(start);
      // A run of empty lines is spacing, not a repeated message.
      if (!first.trim()) continue;
      while (end < lines.length && (!shown || shown[end]) && key(end) === first) end++;
      if (end - start > 1) folds.push({ kind: 'repeat', start, end });
    }
  }
  return folds;
}

const NAMES = ['Black', 'Red', 'Green', 'Yellow', 'Blue', 'Magenta', 'Cyan', 'White'];

function colorName(color: Color): string | undefined {
  if (color.kind === 'palette' && color.index === 8) return 'Gray';
  if (color.kind === 'palette' && color.index < 16) return `${color.index > 7 ? 'Bright ' : ''}${NAMES[color.index % 8]}`;
  return resolveColor(color);
}

/** The names of the text and background colors of a line. A space has no text color. */
function colorsOf(line: Line): Set<string> {
  const names = new Set<string>();
  for (const { text, style } of line) {
    for (const color of [text.trim() ? style.fg : undefined, style.bg]) {
      const name = color && colorName(color);
      if (name) names.add(name);
    }
  }
  return names;
}

/** The colors of a document, the most used one first. sample is the first line with the color. */
export function listColors(lines: Line[]): { name: string; count: number; sample: string }[] {
  const colors = new Map<string, { name: string; count: number; sample: string }>();
  for (const line of lines) {
    for (const name of colorsOf(line)) {
      const color = colors.get(name);
      if (color) color.count++;
      else colors.set(name, { name, count: 1, sample: textOf(line).trim().slice(0, 100) });
    }
  }
  return [...colors.values()].sort((a, b) => b.count - a.count);
}

/** A code location in a line, such as src/app.ts:42:7. start and end are positions in the plain text. */
export interface Location {
  readonly start: number;
  readonly end: number;
  readonly path: string;
  readonly line: number;
  readonly column: number;
}

/** Longest path that is found. It also bounds the work for a long line without spaces. */
const MAX_PATH = 260;

/** Finds paths that contain a folder and end in a file extension and a line number. */
export function findLocations(text: string): Location[] {
  const locations: Location[] = [];
  for (const match of text.matchAll(/:(\d{1,7})(?::(\d{1,7}))?/g)) {
    const colon = match.index!;
    // Walks back from the number. A single pattern for the whole path could backtrack on a long line.
    let start = colon;
    while (start > 0 && colon - start < MAX_PATH && !/[\s"'`<>|,;=:*?]/.test(text[start - 1])) start--;
    // The drive of a Windows path.
    if (/(?:^|[^A-Za-z])[A-Za-z]:$/.test(text.slice(Math.max(0, start - 3), start)) && /[\\/]/.test(text[start])) start -= 2;
    // "at run (/app/a.ts:1:2)" has a bracket that is not part of the path. "app/[id]/page.tsx" has one that is.
    while ((text[start] === '(' && !text.slice(start, colon).includes(')')) || (text[start] === '[' && !text.slice(start, colon).includes(']'))) start++;
    const path = text.slice(start, colon);
    // "//" is the host of a URL such as http://example.com:80.
    if (!/[\\/][^\\/]*\.[A-Za-z]\w{0,9}$/.test(path) || path.startsWith('//')) continue;
    locations.push({ start, end: colon + match[0].length, path, line: Number(match[1]), column: Number(match[2] ?? 1) });
  }
  return locations;
}
