/**
 * ANSI SGR parser. It has no dependency on VS Code or the DOM.
 *
 * Approach: one pass over the input with a character state machine
 * (Ground -> Escape -> Csi | Str). Only CSI sequences that end in "m" (SGR)
 * change the style. Every other escape sequence is consumed and dropped,
 * because this is a text viewer and not a terminal emulator.
 *
 * A newline always ends the current line, also inside a broken sequence.
 * So the output has exactly one line for each line of the input.
 */

export type Color =
  | { readonly kind: 'palette'; readonly index: number }
  | { readonly kind: 'rgb'; readonly r: number; readonly g: number; readonly b: number };

export interface Style {
  readonly bold: boolean;
  readonly dim: boolean;
  readonly italic: boolean;
  /** 0 = none, 1 = single, 2 = double. */
  readonly underline: 0 | 1 | 2;
  readonly blink: boolean;
  readonly inverse: boolean;
  readonly hidden: boolean;
  readonly strike: boolean;
  readonly fg: Color | undefined;
  readonly bg: Color | undefined;
}

export interface Segment {
  readonly text: string;
  readonly style: Style;
}

export type Line = Segment[];

export const DEFAULT_STYLE: Style = Object.freeze({
  bold: false,
  dim: false,
  italic: false,
  underline: 0,
  blink: false,
  inverse: false,
  hidden: false,
  strike: false,
  fg: undefined,
  bg: undefined,
});

type MutableStyle = { -readonly [K in keyof Style]: Style[K] };

const ESC = 0x1b;

const enum State {
  Ground,
  /** After ESC. */
  Escape,
  /** After ESC [ : parameter bytes until a final byte. */
  Csi,
  /** Inside OSC, DCS, SOS, PM or APC: ends at BEL or ESC \. */
  Str,
  /** After ESC inside a string sequence. */
  StrEscape,
}

export function parseAnsi(input: string): Line[] {
  const lines: Line[] = [];
  let line: Line = [];
  let style = DEFAULT_STYLE;
  let state = State.Ground;
  // Ground: start of the pending text run. Csi: start of the parameter bytes.
  let start = 0;

  const flush = (end: number): void => {
    if (end > start) line.push({ text: input.slice(start, end), style });
  };

  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    switch (state) {
      case State.Ground:
        if (c === 0x0a) {
          flush(i);
          lines.push(line);
          line = [];
          start = i + 1;
        } else if (c === ESC) {
          flush(i);
          state = State.Escape;
        } else if ((c < 0x20 && c !== 0x09) || c === 0x7f) {
          // Drop control characters (CR, BEL, NUL, ...). Keep tabs.
          flush(i);
          start = i + 1;
        }
        break;

      case State.Escape:
        if (c === 0x5b) {
          state = State.Csi;
          start = i + 1;
        } else if (c === 0x5d || c === 0x50 || c === 0x58 || c === 0x5e || c === 0x5f) {
          state = State.Str;
        } else if (c === ESC || (c >= 0x20 && c <= 0x2f)) {
          // Repeated ESC or an intermediate byte: the sequence continues.
        } else if (c < 0x20 || c > 0x7e) {
          // Broken sequence: drop the ESC and read this character as text.
          state = State.Ground;
          start = i;
          i--;
        } else {
          // Final byte of a two-character sequence such as ESC c or ESC ( B.
          state = State.Ground;
          start = i + 1;
        }
        break;

      case State.Csi:
        if (c >= 0x20 && c <= 0x3f) break;
        if (c >= 0x40 && c <= 0x7e) {
          if (c === 0x6d) style = applySgr(style, input.slice(start, i));
          state = State.Ground;
          start = i + 1;
        } else {
          state = State.Ground;
          start = i;
          i--;
        }
        break;

      case State.Str:
        if (c === 0x07) {
          state = State.Ground;
          start = i + 1;
        } else if (c === ESC) {
          state = State.StrEscape;
        } else if (c === 0x0a) {
          // An unterminated string sequence must not swallow the rest of the file.
          state = State.Ground;
          start = i;
          i--;
        }
        break;

      case State.StrEscape:
        if (c === 0x5c) {
          state = State.Ground;
          start = i + 1;
        } else {
          state = State.Escape;
          i--;
        }
        break;
    }
  }

  if (state === State.Ground) flush(input.length);
  lines.push(line);
  return lines;
}

/**
 * Returns the text of the input without escape sequences and control characters.
 * A sequence never crosses a newline, so each line is parsed alone. That keeps
 * the memory use low for a large input.
 */
export function toPlainText(input: string): string {
  return input
    .split('\n')
    .map((line) => parseAnsi(line)[0].map((segment) => segment.text).join(''))
    .join('\n');
}

/** Applies the parameter bytes of one SGR sequence (the text between "ESC[" and "m"). */
export function applySgr(style: Style, raw: string): Style {
  // Private markers such as "?" or ">" mean the sequence is not SGR.
  if (!/^[\d;:]*$/.test(raw)) return style;

  const s: MutableStyle = { ...style };
  const params = raw.split(';');
  for (let i = 0; i < params.length; i++) {
    const param = params[i];
    if (param.includes(':')) {
      applySubParams(s, param.split(':'));
      continue;
    }
    const code = toInt(param);
    if (code === 38 || code === 48) {
      i = applyExtendedColor(s, code, params, i);
    } else {
      applyCode(s, code);
    }
  }
  return s;
}

/** An empty parameter means 0. */
function toInt(param: string): number {
  return param === '' ? 0 : Number(param);
}

function applyCode(s: MutableStyle, code: number): void {
  switch (code) {
    case 0: Object.assign(s, DEFAULT_STYLE); break;
    case 1: s.bold = true; break;
    case 2: s.dim = true; break;
    case 3: s.italic = true; break;
    case 4: s.underline = 1; break;
    case 5:
    case 6: s.blink = true; break;
    case 7: s.inverse = true; break;
    case 8: s.hidden = true; break;
    case 9: s.strike = true; break;
    case 21: s.underline = 2; break;
    case 22: s.bold = false; s.dim = false; break;
    case 23: s.italic = false; break;
    case 24: s.underline = 0; break;
    case 25: s.blink = false; break;
    case 27: s.inverse = false; break;
    case 28: s.hidden = false; break;
    case 29: s.strike = false; break;
    case 39: s.fg = undefined; break;
    case 49: s.bg = undefined; break;
    default:
      if (code >= 30 && code <= 37) s.fg = { kind: 'palette', index: code - 30 };
      else if (code >= 40 && code <= 47) s.bg = { kind: 'palette', index: code - 40 };
      else if (code >= 90 && code <= 97) s.fg = { kind: 'palette', index: code - 90 + 8 };
      else if (code >= 100 && code <= 107) s.bg = { kind: 'palette', index: code - 100 + 8 };
    // Every other code is unsupported and ignored.
  }
}

/**
 * Handles "38;5;n", "38;2;r;g;b" and the 48 forms. Returns the index of the
 * last parameter it used. A bad value drops only the color, and the parameters
 * after the color still apply.
 */
function applyExtendedColor(s: MutableStyle, code: number, params: string[], i: number): number {
  const mode = params[i + 1];
  if (mode === '5') {
    if (i + 2 < params.length) setColor(s, code, paletteColor(toInt(params[i + 2])));
    return i + 2;
  }
  if (mode === '2') {
    if (i + 4 < params.length) {
      setColor(s, code, rgbColor(toInt(params[i + 2]), toInt(params[i + 3]), toInt(params[i + 4])));
    }
    return i + 4;
  }
  // Unknown color mode: skip the code and its mode.
  return i + 1;
}

/** Handles the colon forms: "4:n", "38:5:n", "38:2:r:g:b" and "38:2::r:g:b". */
function applySubParams(s: MutableStyle, sub: string[]): void {
  const code = toInt(sub[0]);
  if (code === 4) {
    const kind = toInt(sub[1] ?? '1');
    s.underline = kind === 0 ? 0 : kind === 2 ? 2 : 1;
  } else if (code === 38 || code === 48) {
    if (sub[1] === '5' && sub.length === 3) {
      setColor(s, code, paletteColor(toInt(sub[2])));
    } else if (sub[1] === '2' && (sub.length === 5 || sub.length === 6)) {
      const [r, g, b] = sub.slice(-3).map(toInt);
      setColor(s, code, rgbColor(r, g, b));
    }
  }
}

function setColor(s: MutableStyle, code: number, color: Color | undefined): void {
  if (!color) return;
  if (code === 38) s.fg = color;
  else s.bg = color;
}

function paletteColor(index: number): Color | undefined {
  return index <= 255 ? { kind: 'palette', index } : undefined;
}

function rgbColor(r: number, g: number, b: number): Color {
  return { kind: 'rgb', r: Math.min(255, r), g: Math.min(255, g), b: Math.min(255, b) };
}
