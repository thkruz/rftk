/** Validating constructor of `NetworkTrace` and the exact-sample frequency match. Pure data; no I/O. */
import { RftkDomainError } from '../../../src/core/validate';
import {
  CHANNELS,
  type Channel,
  type Complex,
  type DrivenPort,
  type NetworkTrace,
  type NetworkTraceInput,
  type PointValidity,
} from './types';

/** Largest number of frequency points a trace, a Touchstone file or a JSON document may hold. */
export const NETWORK_MAX_POINTS = 20000;

/** Largest text accepted by the readers, in UTF-8 bytes (8 MiB; a 20000-point full S2P is about 4.5 MB). */
export const NETWORK_MAX_TEXT_BYTES = 8 * 1024 * 1024;

/** Longest validity reason, in UTF-16 code units. */
export const NETWORK_MAX_REASON_LENGTH = 200;

/**
 * Relative frequency-match tolerance of `sampleAt`: a requested frequency matches a grid point g when
 * |f - g| <= tol max(|f|, |g|). One ulp is about 2.2e-16 relative, so a one-ulp difference matches. Grids closer than
 * 4 tol are refused by the constructor so that a match is never ambiguous.
 */
export const FREQUENCY_MATCH_RELATIVE_TOLERANCE = 1e-12;

const DRIVEN: Readonly<Record<Channel, DrivenPort>> = { s11: 1, s21: 1, s12: 2, s22: 2 };

function fail(message: string): never {
  throw new RftkDomainError(`network trace: ${message}`);
}

/**
 * Registry of every trace made by `createNetworkTrace` (and so by the readers and parsers, which call it). A plain object
 * with the right field names is not a trace: every public function that takes one calls `requireNetworkTrace`.
 */
const REGISTRY = new WeakSet<object>();

/** True only for an object returned by `createNetworkTrace`, `readTouchstone`, `parseNetworkTraceJson` or `cascadeTraces`. */
export function isNetworkTrace(x: unknown): x is NetworkTrace {
  return REGISTRY.has(x as object); // WeakSet.has is false, not an error, for a non-object
}

/** Throws unless `x` was built by the validating constructor; hand-built look-alikes are refused. */
export function requireNetworkTrace(x: unknown): asserts x is NetworkTrace {
  if (!isNetworkTrace(x)) fail('not a NetworkTrace: build traces with createNetworkTrace, readTouchstone or parseNetworkTraceJson');
}

function isRecord(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

function finiteNumber(name: string, x: unknown): number {
  if (typeof x !== 'number' || !Number.isFinite(x)) fail(`${name} must be a finite number, got ${String(x)}`);
  return x;
}

/** True when a requested frequency matches a grid frequency within the relative tolerance. */
export function frequenciesMatch(requestedHz: number, gridHz: number): boolean {
  return Math.abs(requestedHz - gridHz) <= FREQUENCY_MATCH_RELATIVE_TOLERANCE * Math.max(Math.abs(requestedHz), Math.abs(gridHz));
}

/**
 * Builds a trace from untrusted input and validates everything: finite numbers only (NaN and Infinity rejected),
 * matching lengths, frequencies finite, >= 0, not negative zero, strictly increasing and not closer than the match
 * tolerance, at most `NETWORK_MAX_POINTS` points, a real positive reference impedance, portCount 1 or 2, a present
 * channel set that matches the supplied arrays and the port count, orientation that agrees with the channel names,
 * validity entries well formed. `channelsDeclared` defaults to false when omitted: only a caller who states that the channels
 * were measured gets true. Data are copied; the result is frozen and registered, so only this constructor can make a
 * trace that the other functions accept. Throws `RftkDomainError`.
 */
export function createNetworkTrace(input: NetworkTraceInput): NetworkTrace {
  const raw: unknown = input;
  if (!isRecord(raw)) fail('input must be an object');
  const freqIn = raw.frequenciesHz;
  if (!Array.isArray(freqIn)) fail('frequenciesHz must be an array');
  const n = freqIn.length;
  if (n === 0) fail('at least one frequency point is required');
  if (n > NETWORK_MAX_POINTS) fail(`${n} points exceeds the limit of ${NETWORK_MAX_POINTS}`);
  const frequenciesHz: number[] = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const f = finiteNumber(`frequenciesHz[${i}]`, freqIn[i]);
    if (f < 0) fail(`frequenciesHz[${i}] = ${f} must be >= 0`);
    if (Object.is(f, -0)) fail(`frequenciesHz[${i}] is negative zero`);
    if (i > 0) {
      const prev = frequenciesHz[i - 1] as number;
      if (!(f > prev)) fail(`frequencies must be strictly increasing: index ${i} is ${f} after ${prev}`);
      if (f - prev <= 4 * FREQUENCY_MATCH_RELATIVE_TOLERANCE * f) fail(`frequencies ${prev} and ${f} are closer than the match tolerance`);
    }
    frequenciesHz[i] = f;
  }

  const referenceOhms = finiteNumber('referenceOhms', raw.referenceOhms);
  if (!(referenceOhms > 0)) fail(`referenceOhms = ${referenceOhms} must be > 0`);
  const portCount = raw.portCount;
  if (portCount !== 1 && portCount !== 2) fail(`portCount must be 1 or 2, got ${String(portCount)}`);

  const listed = raw.presentChannels;
  if (!Array.isArray(listed)) fail('presentChannels must be an array');
  const listedSet = new Set<string>();
  for (const c of listed) {
    if (typeof c !== 'string' || !(CHANNELS as readonly string[]).includes(c)) fail(`unknown channel ${String(c)}`);
    if (listedSet.has(c)) fail(`channel ${c} is listed twice`);
    listedSet.add(c);
  }
  const chIn = raw.channels;
  if (!isRecord(chIn)) fail('channels must be an object');
  for (const key of Object.keys(chIn)) {
    if (!(CHANNELS as readonly string[]).includes(key)) fail(`unknown channel key ${key}`);
    if (!listedSet.has(key)) fail(`channel ${key} has data but is not in presentChannels`);
  }
  const presentChannels: Channel[] = [];
  const channels: { [C in Channel]?: readonly Complex[] } = {};
  const orientation: { [C in Channel]?: DrivenPort } = {};
  const orientIn = raw.orientation;
  if (orientIn !== undefined && !isRecord(orientIn)) fail('orientation must be an object');
  for (const c of CHANNELS) {
    if (!listedSet.has(c)) {
      if (orientIn !== undefined && (orientIn as Record<string, unknown>)[c] !== undefined)
        fail(`orientation given for absent channel ${c}`);
      continue;
    }
    if (portCount === 1 && c !== 's11') fail(`a one-port trace cannot hold channel ${c}`);
    const arr = chIn[c];
    if (!Array.isArray(arr)) fail(`channel ${c} is listed as present but has no array`);
    if (arr.length !== n) fail(`channel ${c} has ${arr.length} values for ${n} frequencies`);
    const out: Complex[] = new Array<Complex>(n);
    for (let i = 0; i < n; i++) {
      const v: unknown = arr[i];
      if (!isRecord(v)) fail(`${c}[${i}] must be an object {re, im}`);
      out[i] = { re: finiteNumber(`${c}[${i}].re`, v.re), im: finiteNumber(`${c}[${i}].im`, v.im) };
    }
    channels[c] = Object.freeze(out);
    presentChannels.push(c);
    const given = orientIn === undefined ? undefined : (orientIn as Record<string, unknown>)[c];
    if (given !== undefined && given !== DRIVEN[c]) fail(`orientation of ${c} must be port ${DRIVEN[c]}, got ${String(given)}`);
    orientation[c] = DRIVEN[c];
  }
  if (presentChannels.length === 0) fail('at least one channel must be present');

  const validityIn = raw.validity;
  const validity: PointValidity[] = new Array<PointValidity>(n);
  if (validityIn === undefined) {
    for (let i = 0; i < n; i++) validity[i] = Object.freeze({ valid: true as const });
  } else {
    if (!Array.isArray(validityIn)) fail('validity must be an array');
    if (validityIn.length !== n) fail(`validity has ${validityIn.length} entries for ${n} frequencies`);
    for (let i = 0; i < n; i++) {
      const v: unknown = validityIn[i];
      if (!isRecord(v) || typeof v.valid !== 'boolean') fail(`validity[${i}] must be {valid: boolean}`);
      if (v.valid) {
        validity[i] = Object.freeze({ valid: true as const });
      } else {
        const reason = v.reason;
        if (typeof reason !== 'string' || reason.length === 0) fail(`validity[${i}] is invalid and needs a non-empty reason`);
        if (reason.length > NETWORK_MAX_REASON_LENGTH) fail(`validity[${i}] reason is longer than ${NETWORK_MAX_REASON_LENGTH}`);
        validity[i] = Object.freeze({ valid: false as const, reason });
      }
    }
  }

  const declared = raw.channelsDeclared;
  if (declared !== undefined && typeof declared !== 'boolean') fail('channelsDeclared must be a boolean');

  const trace: NetworkTrace = Object.freeze({
    frequenciesHz: Object.freeze(frequenciesHz),
    referenceOhms,
    portCount,
    presentChannels: Object.freeze(presentChannels),
    channels: Object.freeze(channels),
    validity: Object.freeze(validity),
    orientation: Object.freeze(orientation),
    channelsDeclared: (declared as boolean | undefined) ?? false,
  });
  REGISTRY.add(trace);
  return trace;
}
