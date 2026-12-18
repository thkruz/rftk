/**
 * Exact-sample lookup, derived per-sample views and matched small-signal tone application. No interpolation, no
 * extrapolation, no group delay, no phase unwrapping, no time-domain functions (deferred).
 *
 * dB conventions: field-ratio dB = 20 log10|x| (`fieldRatioToDb` of the core), insertion loss = -20 log10|S21|,
 * return loss = -20 log10|S11|, SWR = (1 + |S11|) / (1 - |S11|) (`mismatchFromReflection`), input impedance
 * Z = Z0 (1 + S11) / (1 - S11) (`impedanceFromReflectionCoefficient`), all in the trace's reference impedance.
 */
import { fieldRatioToDb, mismatchFromReflection } from '../../../src/core/fundamentals';
import { impedanceFromReflectionCoefficient } from '../../../src/core/transmission-line';
import { RftkDomainError, requireFinite } from '../../../src/core/validate';
import { frequenciesMatch } from './trace';
import type { Channel, Complex, NetworkTrace } from './types';

function fail(message: string): never {
  throw new RftkDomainError(`network: ${message}`);
}

/** Index of the grid point matching `frequencyHz` within the relative tolerance, or throws. */
export function exactSampleIndex(trace: NetworkTrace, frequencyHz: number): number {
  requireFinite('frequencyHz', frequencyHz);
  const f = trace.frequenciesHz;
  const first = f[0] as number;
  const last = f[f.length - 1] as number;
  if (frequencyHz < first && !frequenciesMatch(frequencyHz, first))
    fail(`${frequencyHz} Hz is below the grid (${first} to ${last} Hz); no extrapolation`);
  if (frequencyHz > last && !frequenciesMatch(frequencyHz, last))
    fail(`${frequencyHz} Hz is above the grid (${first} to ${last} Hz); no extrapolation`);
  let lo = 0;
  let hi = f.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((f[mid] as number) < frequencyHz) lo = mid + 1;
    else hi = mid;
  }
  // lo is the first grid point >= frequencyHz; the match is lo or its lower neighbour.
  if (frequenciesMatch(frequencyHz, f[lo] as number)) return lo;
  if (lo > 0 && frequenciesMatch(frequencyHz, f[lo - 1] as number)) return lo - 1;
  return fail(`${frequencyHz} Hz is not a sample of the trace; no interpolation`);
}

/**
 * The exact sample of one channel at one frequency. The frequency must match a grid point within
 * `FREQUENCY_MATCH_RELATIVE_TOLERANCE`; there is no interpolation and no extrapolation. Throws when the frequency is not
 * a sample or lies outside the grid, when the channel is absent, or when the point is flagged invalid.
 */
export function sampleAt(trace: NetworkTrace, channel: Channel, frequencyHz: number): Complex {
  const values = trace.channels[channel];
  if (values === undefined) fail(`channel ${channel} is absent from this trace`);
  const i = exactSampleIndex(trace, frequencyHz);
  const v = trace.validity[i];
  if (v !== undefined && !v.valid) fail(`point ${i} (${trace.frequenciesHz[i]} Hz) is flagged invalid: ${v.reason}`);
  const s = values[i] as Complex;
  return { re: s.re, im: s.im };
}

/** Per present channel: true when every sample is exactly 0 + j0. A warning signal only; the data are never altered. */
export function channelsAllZero(trace: NetworkTrace): { [C in Channel]?: boolean } {
  const out: { [C in Channel]?: boolean } = {};
  for (const c of trace.presentChannels) {
    out[c] = (trace.channels[c] as readonly Complex[]).every((v) => v.re === 0 && v.im === 0);
  }
  return out;
}

/** Insertion loss (loss positive) or the explicit null (|S21| = 0, infinite loss). */
export type InsertionLoss = { readonly kind: 'value'; readonly db: number } | { readonly kind: 'null' };

/** Insertion loss = -20 log10|S21|. |S21| = 0 is reported as `{kind: 'null'}`; a gain gives a negative loss. */
export function insertionLoss(s21: Complex): InsertionLoss {
  requireFinite('s21.re', s21.re);
  requireFinite('s21.im', s21.im);
  const mag = Math.hypot(s21.re, s21.im);
  if (mag === 0) return { kind: 'null' };
  return { kind: 'value', db: -fieldRatioToDb(mag) };
}

export type SwrResult = { readonly kind: 'value'; readonly swr: number } | { readonly kind: 'infinite' } | { readonly kind: 'non-passive' };
export type ReturnLossResult = { readonly kind: 'value'; readonly db: number } | { readonly kind: 'matched' };
export type ImpedanceResult =
  { readonly kind: 'value'; readonly ohms: Complex } | { readonly kind: 'open' } | { readonly kind: 'non-passive' };

export interface ReflectionView {
  /** |S11|. */
  readonly magnitude: number;
  /** True when |S11| > 1: more power returns than was sent. Reported, never clamped. */
  readonly nonPassive: boolean;
  /** -20 log10|S11|; |S11| = 0 is `matched`. Negative when non-passive. */
  readonly returnLoss: ReturnLossResult;
  /** |S11| = 1 is `infinite`; |S11| > 1 is `non-passive`. */
  readonly swr: SwrResult;
  /** Z0 (1 + S11)/(1 - S11); S11 = 1 is `open`; |S11| > 1 is `non-passive`. */
  readonly impedance: ImpedanceResult;
}

/** Derived views of one reflection sample against the reference impedance `z0Ohms`. */
export function reflectionView(s11: Complex, z0Ohms: number): ReflectionView {
  requireFinite('s11.re', s11.re);
  requireFinite('s11.im', s11.im);
  const magnitude = Math.hypot(s11.re, s11.im);
  const returnLoss: ReturnLossResult = magnitude === 0 ? { kind: 'matched' } : { kind: 'value', db: -fieldRatioToDb(magnitude) };
  if (magnitude > 1) {
    return { magnitude, nonPassive: true, returnLoss, swr: { kind: 'non-passive' }, impedance: { kind: 'non-passive' } };
  }
  const vswr = mismatchFromReflection(magnitude).vswr;
  const z = impedanceFromReflectionCoefficient({ gamma: s11, characteristicOhms: z0Ohms });
  return {
    magnitude,
    nonPassive: false,
    returnLoss,
    swr: vswr === Number.POSITIVE_INFINITY ? { kind: 'infinite' } : { kind: 'value', swr: vswr },
    impedance: z.re === Number.POSITIVE_INFINITY ? { kind: 'open' } : { kind: 'value', ohms: z },
  };
}

/** `reflectionView` of the trace's s11 at an exact sample. */
export function reflectionViewAt(trace: NetworkTrace, frequencyHz: number): ReflectionView {
  return reflectionView(sampleAt(trace, 's11', frequencyHz), trace.referenceOhms);
}

/** `insertionLoss` of the trace's s21 at an exact sample. */
export function insertionLossAt(trace: NetworkTrace, frequencyHz: number): InsertionLoss {
  return insertionLoss(sampleAt(trace, 's21', frequencyHz));
}

export type ToneResult =
  { readonly kind: 'value'; readonly outputDbm: number; readonly gainDb: number } | { readonly kind: 'null'; readonly outputDbm: number };

/**
 * Matched small-signal tone application at an exact sample: output dBm = input dBm + 20 log10|S21|. Valid only when
 * the source and the load both equal the trace's reference impedance and the tone is small enough for the device to be
 * linear; mismatch, compression and intermodulation are not modelled. |S21| = 0 gives `{kind: 'null', outputDbm: -Infinity}`.
 */
export function applyMatchedTone(trace: NetworkTrace, params: { frequencyHz: number; inputDbm: number }): ToneResult {
  requireFinite('inputDbm', params.inputDbm);
  const s21 = sampleAt(trace, 's21', params.frequencyHz);
  const mag = Math.hypot(s21.re, s21.im);
  if (mag === 0) return { kind: 'null', outputDbm: Number.NEGATIVE_INFINITY };
  const gainDb = fieldRatioToDb(mag);
  return { kind: 'value', outputDbm: params.inputDbm + gainDb, gainDb };
}

/** Change of the wanted-to-interferer power ratio. This is a level ratio of two tones, not an SNR change. */
export type RatioChange =
  | { readonly kind: 'value'; readonly db: number }
  | { readonly kind: 'interferer-nulled' }
  | { readonly kind: 'wanted-nulled' }
  | { readonly kind: 'both-nulled' };

export interface TwoToneResult {
  readonly wanted: ToneResult;
  readonly interferer: ToneResult;
  /** Output wanted-to-interferer ratio minus input ratio, in dB (positive: the interferer is suppressed more). */
  readonly wantedToInterfererRatioChange: RatioChange;
}

/**
 * Two tones through a trace (see `applyMatchedTone` for the validity limits). The ratio change is
 * (wanted gain dB) - (interferer gain dB); a 2 dB loss on the wanted tone and a 32 dB loss on the interferer is +30 dB
 * while the wanted tone is 2 dB weaker. No noise path is modelled, so this is not a signal-to-noise change.
 */
export function applyTwoTones(
  trace: NetworkTrace,
  params: { wantedHz: number; wantedDbm: number; interfererHz: number; interfererDbm: number },
): TwoToneResult {
  const wanted = applyMatchedTone(trace, { frequencyHz: params.wantedHz, inputDbm: params.wantedDbm });
  const interferer = applyMatchedTone(trace, { frequencyHz: params.interfererHz, inputDbm: params.interfererDbm });
  let change: RatioChange;
  if (wanted.kind === 'null') change = interferer.kind === 'null' ? { kind: 'both-nulled' } : { kind: 'wanted-nulled' };
  else if (interferer.kind === 'null') change = { kind: 'interferer-nulled' };
  else change = { kind: 'value', db: wanted.gainDb - interferer.gainDb };
  return { wanted, interferer, wantedToInterfererRatioChange: change };
}
