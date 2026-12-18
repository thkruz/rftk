/**
 * Touchstone version 1 style reader and writer for one-port (.s1p) and two-port (.s2p) S-parameter files.
 *
 * Rules are taken from the Touchstone File Format Specification, Version 2.0 (IBIS Open Forum, ratified 2009-04-24,
 * which treats original-syntax files as version 1.0). The specification's sections are headed by name, not number, so
 * citations are "General Syntax Rules" (GSR) rule numbers and section titles:
 *  - GSR 1 case-insensitive; GSR 2 US-ASCII, tab and the three line terminators (LF, CR+LF, CR);
 *  - GSR 3 and "Comment Lines": `!` starts a comment, on its own line or after the last value;
 *  - "Option Line": `# <unit> <parameter> <format> R <n>`; units Hz kHz MHz GHz, default GHz; parameter S (this
 *    package refuses Y Z H G); format DB (20 log10 magnitude), MA, RI, default MA; angles in degrees; R is a real
 *    positive number of ohms, default 50; missing fields take the defaults; fields in any order;
 *  - "Option Line" version 1.0 rule: the option line precedes data and is the first non-comment, non-blank line.
 *    The specification says additional option lines "shall be ignored"; this reader refuses a second one instead, because
 *    a silently ignored second option line can change units or format of a hand-edited file;
 *  - "[Version]" and the other bracketed keywords exist only in version 2.0 files and are refused;
 *  - "1-port and 2-port Networks": one point is `<freq> <N11>` or `<freq> <N11> <N21> <N12> <N22>` (S11, S21, S12, S22);
 *  - "Single-Ended Network Parameter Data" rules: increasing frequency, frequency only at the start of a line;
 *    this reader also accepts one point split across lines (the version 2.0 rule), counting values, never guessing
 *    the port count from the data;
 *  - bounds of this reader (not of the specification): a number token is at most 64 characters; in MA and DB data an
 *    angle is at most 1e6 degrees in magnitude and a DB value lies in [-2000, +2000] dB (10^-100 to 10^100 in field
 *    ratio); a value outside is refused naming the line, never turned into an infinity, a NaN or an exact zero;
 *  - "Noise Parameter Data": five-value lines after the S data, first frequency not above the highest S frequency;
 *    refused.
 * The text of the specification is not reproduced here.
 */
import { fieldRatioToDb } from '../../../src/core/fundamentals';
import { RftkDomainError } from '../../../src/core/validate';
import { requireBoundedText } from './text';
import { createNetworkTrace, NETWORK_MAX_POINTS, requireNetworkTrace } from './trace';
import { CHANNELS, type Channel, type Complex, type NetworkTrace } from './types';

export type TouchstoneFormat = 'RI' | 'MA' | 'DB';
export type TouchstoneUnit = 'Hz' | 'kHz' | 'MHz' | 'GHz';

export interface TouchstoneReadOptions {
  /**
   * Channels the caller states were really measured. Other channels in the file are dropped and absent in the trace,
   * never kept as zeros. Omitted: every column in the file is kept and the trace has `channelsDeclared: false`.
   */
  measuredChannels?: readonly Channel[];
}

export interface TouchstoneWriteOptions {
  /** Default 'RI'. 'DB' cannot represent a zero magnitude and the writer refuses it. */
  format?: TouchstoneFormat;
  /** Default 'Hz'. */
  unit?: TouchstoneUnit;
}

const UNIT_HZ: Readonly<Record<string, number>> = { hz: 1, khz: 1e3, mhz: 1e6, ghz: 1e9 };
const UNIT_NAME: Readonly<Record<TouchstoneUnit, number>> = { Hz: 1, kHz: 1e3, MHz: 1e6, GHz: 1e9 };
/**
 * A decimal number token. Linear time: each digit run is matched once (`\d+(?:\.\d*)?` cannot split one run two ways, the
 * old `\d+\.?\d*` could) and the whole pattern is anchored. Tokens longer than `MAX_NUMBER_TOKEN` never reach it.
 */
const NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/u;

/** Longest token, in characters. `tokenize` refuses a longer one before any pattern or Number() sees it, so the number pattern only ever meets at most this many characters. */
const MAX_NUMBER_TOKEN = 64;
/** Longest piece of raw input echoed in an error message. */
const MAX_ECHO = 40;
/** Largest angle magnitude accepted in MA and DB data, degrees. Beyond it the angle carries no information. */
export const TOUCHSTONE_MAX_ANGLE_DEG = 1e6;
/** DB magnitudes are accepted in [-TOUCHSTONE_MAX_DB, +TOUCHSTONE_MAX_DB]; below about -6464 dB 10^(x/20) is exactly 0. */
export const TOUCHSTONE_MAX_DB = 2000;
/** Most tokens on an option line. */
const MAX_OPTION_TOKENS = 16;
/** Most tokens on a data line; a point has at most 9 values, so a longer line is refused after this many allocations. */
const MAX_DATA_TOKENS = 32;

function echo(token: string): string {
  return token.length > MAX_ECHO ? `${token.slice(0, MAX_ECHO)}...` : token;
}

/**
 * Splits a line at spaces and tabs without a regular expression and without materialising more than `maxTokens + 1`
 * tokens: returns `undefined` as soon as there are more than `maxTokens`, so a megabyte of values on one line is
 * rejected after a handful of allocations. Also stops at a token longer than `MAX_NUMBER_TOKEN` characters (`tooLong`).
 */
function tokenize(code: string, maxTokens: number): { tokens: string[]; tooMany: boolean; tooLong: string | undefined } {
  const tokens: string[] = [];
  let i = 0;
  const n = code.length;
  while (i < n) {
    while (i < n && (code.charCodeAt(i) === 0x20 || code.charCodeAt(i) === 0x09)) i++;
    if (i >= n) break;
    let j = i;
    while (j < n && code.charCodeAt(j) !== 0x20 && code.charCodeAt(j) !== 0x09) {
      j++;
      if (j - i > MAX_NUMBER_TOKEN) return { tokens, tooMany: false, tooLong: code.slice(i, i + MAX_ECHO) };
    }
    if (tokens.length === maxTokens) return { tokens, tooMany: true, tooLong: undefined };
    tokens.push(code.slice(i, j));
    i = j;
  }
  return { tokens, tooMany: false, tooLong: undefined };
}

/**
 * Drops leading spaces and tabs only (String.trim would also drop U+FEFF and U+00A0, which must stay visible to the ASCII
 * check). Trailing blanks need no trimming: `tokenize` skips them.
 */
function trimLeadingBlanks(s: string): string {
  let a = 0;
  while (a < s.length && (s.charCodeAt(a) === 0x20 || s.charCodeAt(a) === 0x09)) a++;
  return s.slice(a);
}

function lineError(line: number, message: string): never {
  throw new RftkDomainError(`Touchstone line ${line}: ${message}`);
}

function parseNumber(token: string, line: number): number {
  if (!NUMBER.test(token)) lineError(line, `"${echo(token)}" is not a finite decimal number`);
  const v = Number(token);
  if (!Number.isFinite(v)) lineError(line, `"${echo(token)}" is not finite`);
  return v;
}

interface Options {
  unitHz: number;
  format: TouchstoneFormat;
  referenceOhms: number;
}

function parseOptionLine(body: string, line: number): Options {
  const split = tokenize(body, MAX_OPTION_TOKENS);
  if (split.tooMany) lineError(line, `more than ${MAX_OPTION_TOKENS} tokens on the option line`);
  if (split.tooLong !== undefined) lineError(line, `option-line token "${split.tooLong}..." is longer than ${MAX_NUMBER_TOKEN} characters`);
  const tokens = split.tokens;
  let unitHz: number | undefined;
  let param: string | undefined;
  let format: TouchstoneFormat | undefined;
  let referenceOhms: number | undefined;
  for (let i = 0; i < tokens.length; i++) {
    const t = (tokens[i] as string).toLowerCase();
    if (t in UNIT_HZ) {
      if (unitHz !== undefined) lineError(line, 'frequency unit given twice in the option line');
      unitHz = UNIT_HZ[t] as number;
    } else if (t === 's' || t === 'y' || t === 'z' || t === 'h' || t === 'g') {
      if (param !== undefined) lineError(line, 'parameter type given twice in the option line');
      param = t;
    } else if (t === 'ri' || t === 'ma' || t === 'db') {
      if (format !== undefined) lineError(line, 'data format given twice in the option line');
      format = t.toUpperCase() as TouchstoneFormat;
    } else if (t === 'r') {
      if (referenceOhms !== undefined) lineError(line, 'reference resistance given twice in the option line');
      const next = tokens[i + 1];
      if (next === undefined) lineError(line, 'R needs a resistance value');
      if (!NUMBER.test(next)) lineError(line, `reference resistance "${echo(next)}" must be a real positive number of ohms`);
      const r = Number(next);
      if (!(r > 0) || !Number.isFinite(r)) lineError(line, `reference resistance ${echo(next)} must be a real positive number of ohms`);
      referenceOhms = r;
      i++;
    } else {
      lineError(line, `unknown option-line token "${echo(tokens[i] as string)}"`);
    }
  }
  if (param !== undefined && param !== 's') lineError(line, `parameter type ${param.toUpperCase()} is not supported, only S`);
  return { unitHz: unitHz ?? 1e9, format: format ?? 'MA', referenceOhms: referenceOhms ?? 50 };
}

function toComplex(a: number, b: number, format: TouchstoneFormat, line: number): Complex {
  if (format === 'RI') return { re: a, im: b };
  let mag: number;
  if (format === 'MA') {
    if (a < 0) lineError(line, `negative magnitude ${a}`);
    mag = a;
  } else {
    if (!(a >= -TOUCHSTONE_MAX_DB && a <= TOUCHSTONE_MAX_DB))
      lineError(line, `dB value ${a} is outside [-${TOUCHSTONE_MAX_DB}, ${TOUCHSTONE_MAX_DB}] dB`);
    mag = 10 ** (a / 20);
  }
  if (!(Math.abs(b) <= TOUCHSTONE_MAX_ANGLE_DEG)) lineError(line, `angle ${b} degrees is beyond +-${TOUCHSTONE_MAX_ANGLE_DEG} degrees`);
  const rad = (b * Math.PI) / 180;
  // mag is finite (MA: a parsed finite number; DB: at most 10^100), |angle| <= 1e6 degrees so rad is finite, and
  // |cos|, |sin| <= 1: the products are finite. The DB bound keeps the magnitude away from the exact-zero underflow.
  return { re: mag * Math.cos(rad), im: mag * Math.sin(rad) };
}

/**
 * Reads a one-port (`portCount` 1) or two-port (2) Touchstone text. The caller states the port count (from the file
 * extension); it is never guessed from the data. Returns a trace in Hz. Throws `RftkDomainError` naming the line.
 * Limits: `NETWORK_MAX_TEXT_BYTES` bytes (checked first) and `NETWORK_MAX_POINTS` points.
 */
export function readTouchstone(text: string, portCount: 1 | 2, options: TouchstoneReadOptions = {}): NetworkTrace {
  if (portCount !== 1 && portCount !== 2) throw new RftkDomainError(`Touchstone: portCount must be 1 or 2, got ${String(portCount)}`);
  let body = requireBoundedText('Touchstone', text);
  const columns: Channel[] = portCount === 1 ? ['s11'] : ['s11', 's21', 's12', 's22'];
  const measured = options.measuredChannels;
  if (measured !== undefined) {
    if (!Array.isArray(measured) || measured.length === 0)
      throw new RftkDomainError('Touchstone: measuredChannels must be a non-empty array');
    const seen = new Set<string>();
    for (const c of measured) {
      if (!columns.includes(c))
        throw new RftkDomainError(`Touchstone: measuredChannels names ${String(c)}, which is not a column of a ${portCount}-port file`);
      if (seen.has(c)) throw new RftkDomainError(`Touchstone: measuredChannels names ${c} twice`);
      seen.add(c);
    }
  }
  if (body.charCodeAt(0) === 0xfeff) body = body.slice(1);

  const need = portCount === 1 ? 3 : 9;
  let option: Options | undefined;
  const freqs: number[] = [];
  const data: Record<Channel, Complex[]> = { s11: [], s21: [], s12: [], s22: [] };
  let acc: number[] = [];
  let pointLine = 0;
  let lineNo = 0;
  let pos = 0;
  const terminator = /\r\n|\r|\n/gu;
  while (pos <= body.length) {
    terminator.lastIndex = pos;
    const m = terminator.exec(body);
    const end = m === null ? body.length : m.index;
    const raw = body.slice(pos, end);
    pos = m === null ? body.length + 1 : end + m[0].length;
    lineNo++;

    for (let i = 0; i < raw.length; i++) {
      const c = raw.charCodeAt(i);
      if ((c < 0x20 && c !== 0x09) || c === 0x7f) lineError(lineNo, `control character 0x${c.toString(16)} (not a text Touchstone file)`);
    }
    const bang = raw.indexOf('!');
    const code = trimLeadingBlanks(bang < 0 ? raw : raw.slice(0, bang));
    if (code.length === 0) continue;
    for (let i = 0; i < code.length; i++) {
      if (code.charCodeAt(i) > 0x7e) lineError(lineNo, 'non-ASCII character outside a comment');
    }
    if (code.includes('[')) lineError(lineNo, 'bracketed keywords belong to Touchstone 2.0 files, which are not supported');

    if (code.startsWith('#')) {
      if (freqs.length > 0 || acc.length > 0) lineError(lineNo, 'option line after data');
      if (option !== undefined) lineError(lineNo, 'second option line');
      option = parseOptionLine(code.slice(1), lineNo);
      continue;
    }
    if (option === undefined) lineError(lineNo, 'data before the option line (the option line is missing or not first)');

    const split = tokenize(code, MAX_DATA_TOKENS);
    if (split.tooLong !== undefined) lineError(lineNo, `a token starting "${split.tooLong}" is longer than ${MAX_NUMBER_TOKEN} characters`);
    if (split.tooMany) lineError(lineNo, `too many values on the line (more than ${MAX_DATA_TOKENS}): a point has ${need} values`);
    const tokens = split.tokens;
    let start = 0;
    if (acc.length === 0) {
      pointLine = lineNo;
      const f = parseNumber(tokens[0] as string, lineNo) * option.unitHz;
      if (!Number.isFinite(f)) lineError(lineNo, 'frequency is not finite after the unit factor');
      if (f < 0 || Object.is(f, -0)) lineError(lineNo, `frequency ${echo(tokens[0] as string)} is negative`);
      const last = freqs[freqs.length - 1];
      if (last !== undefined && !(f > last)) {
        if (portCount === 2 && tokens.length === 5)
          lineError(lineNo, 'noise parameter block (five values, frequency not increasing) is not supported');
        lineError(
          lineNo,
          `frequency ${echo(tokens[0] as string)} is not greater than the previous point (frequencies must strictly increase)`,
        );
      }
      if (freqs.length >= NETWORK_MAX_POINTS) lineError(lineNo, `more than ${NETWORK_MAX_POINTS} points`);
      acc.push(f);
      start = 1;
    }
    for (let i = start; i < tokens.length; i++) {
      if (acc.length === need) lineError(lineNo, `too many values on the line: a point has ${need} values`);
      acc.push(parseNumber(tokens[i] as string, lineNo));
    }
    if (acc.length === need) {
      freqs.push(acc[0] as number);
      for (let k = 0; k < columns.length; k++) {
        data[columns[k] as Channel].push(toComplex(acc[1 + 2 * k] as number, acc[2 + 2 * k] as number, option.format, pointLine));
      }
      acc = [];
    }
  }
  if (option === undefined) lineError(lineNo, 'no option line');
  if (acc.length > 0) lineError(lineNo, `file ends inside the point that starts on line ${pointLine}: ${acc.length} of ${need} values`);
  if (freqs.length === 0) lineError(lineNo, 'no data points');

  const kept = measured === undefined ? columns : CHANNELS.filter((c) => measured.includes(c));
  const channels: { [C in Channel]?: readonly Complex[] } = {};
  for (const c of kept) channels[c] = data[c];
  return createNetworkTrace({
    frequenciesHz: freqs,
    referenceOhms: option.referenceOhms,
    portCount,
    presentChannels: kept,
    channels,
    channelsDeclared: measured !== undefined,
  });
}

function fmt(x: number): string {
  return String(x);
}

/**
 * Writes a Touchstone version 1 text: a one-port file needs `s11`; a two-port file needs ALL FOUR channels present and
 * every point valid. A partial two-port trace is refused (no fake complete S2P files); keep partial traces in the
 * native JSON form. Order of a two-port line: S11 S21 S12 S22. Frequencies are written in the chosen unit
 * (default Hz) with full precision.
 */
export function writeTouchstone(trace: NetworkTrace, options: TouchstoneWriteOptions = {}): string {
  const format = options.format ?? 'RI';
  const unit = options.unit ?? 'Hz';
  if (format !== 'RI' && format !== 'MA' && format !== 'DB')
    throw new RftkDomainError(`Touchstone write: unknown format ${String(format)}`);
  requireNetworkTrace(trace);
  if (!(unit in UNIT_NAME)) throw new RftkDomainError(`Touchstone write: unknown frequency unit ${String(unit)}`);
  const columns: readonly Channel[] = trace.portCount === 1 ? ['s11'] : ['s11', 's21', 's12', 's22'];
  const missing = columns.filter((c) => !trace.presentChannels.includes(c));
  if (missing.length > 0) {
    throw new RftkDomainError(
      `Touchstone write: a ${trace.portCount}-port file needs ${columns.join(', ')}; absent: ${missing.join(', ')}. Absent channels are never written as zeros; use the native JSON form for partial traces`,
    );
  }
  const bad = trace.validity.findIndex((v) => !v.valid);
  if (bad >= 0) throw new RftkDomainError(`Touchstone write: point ${bad} is flagged invalid; Touchstone cannot carry the flag`);

  const scale = UNIT_NAME[unit];
  const lines = ['! rftk network trace', `# ${unit} S ${format} R ${fmt(trace.referenceOhms)}`];
  for (let i = 0; i < trace.frequenciesHz.length; i++) {
    const parts = [fmt((trace.frequenciesHz[i] as number) / scale)];
    for (const c of columns) {
      const v = (trace.channels[c] as readonly Complex[])[i] as Complex;
      if (format === 'RI') {
        parts.push(fmt(v.re), fmt(v.im));
      } else {
        const mag = Math.hypot(v.re, v.im);
        if (format === 'DB' && mag === 0)
          throw new RftkDomainError(`Touchstone write: ${c} at point ${i} is zero, which DB format cannot represent`);
        parts.push(fmt(format === 'MA' ? mag : fieldRatioToDb(mag)), fmt((Math.atan2(v.im, v.re) * 180) / Math.PI));
      }
    }
    lines.push(parts.join(' '));
  }
  return `${lines.join('\n')}\n`;
}
