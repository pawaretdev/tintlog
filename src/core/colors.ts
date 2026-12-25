/**
 * Turns a parsed color into a CSS color value. Every return value is built
 * from fixed strings and checked integers only, so it is always safe to put
 * in a style sheet.
 */
import type { Color } from './parser';

const NAMES = ['Black', 'Red', 'Green', 'Yellow', 'Blue', 'Magenta', 'Cyan', 'White'];

/** The 16 colors of a dark terminal. Also the fallback when the theme variables are missing. */
export const ANSI_16_DARK = [
  '#000000', '#cd3131', '#0dbc79', '#e5e510', '#2472c8', '#bc3fbc', '#11a8cd', '#e5e5e5',
  '#666666', '#f14c4c', '#23d18b', '#f5f543', '#3b8eea', '#d670d6', '#29b8db', '#e5e5e5',
];

/** The 16 colors of a light terminal. */
export const ANSI_16_LIGHT = [
  '#000000', '#cd3131', '#107c10', '#949800', '#0451a5', '#bc05bc', '#0598bc', '#555555',
  '#666666', '#cd3131', '#14ce14', '#b5ba00', '#0451a5', '#bc05bc', '#0598bc', '#a5a5a5',
];

/** The name of the VS Code theme variable for one of the first 16 colors. */
export function ansiVariable(index: number): string {
  return `--vscode-terminal-ansi${index < 8 ? '' : 'Bright'}${NAMES[index % 8]}`;
}

const CUBE_LEVELS = [0, 95, 135, 175, 215, 255];

function isByte(value: number): boolean {
  return Number.isInteger(value) && value >= 0 && value <= 255;
}

function hex(r: number, g: number, b: number): string {
  return '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
}

/** Resolves an index of the 256-color palette. Returns undefined for an invalid index. */
export function paletteToCss(index: number): string | undefined {
  if (!isByte(index)) return undefined;
  if (index < 16) {
    // The first 16 colors follow the terminal colors of the active VS Code theme.
    return `var(${ansiVariable(index)},${ANSI_16_DARK[index]})`;
  }
  if (index < 232) {
    const n = index - 16;
    return hex(CUBE_LEVELS[Math.floor(n / 36)], CUBE_LEVELS[Math.floor(n / 6) % 6], CUBE_LEVELS[n % 6]);
  }
  const gray = 8 + 10 * (index - 232);
  return hex(gray, gray, gray);
}

/** Resolves an RGB color. Clamps each channel to 0-255. Returns undefined if a channel is not a number. */
export function rgbToCss(r: number, g: number, b: number): string | undefined {
  const channels = [r, g, b];
  if (!channels.every(Number.isFinite)) return undefined;
  const [cr, cg, cb] = channels.map((v) => Math.min(255, Math.max(0, Math.round(v))));
  return hex(cr, cg, cb);
}

export function resolveColor(color: Color): string | undefined {
  return color.kind === 'palette' ? paletteToCss(color.index) : rgbToCss(color.r, color.g, color.b);
}
