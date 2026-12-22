/**
 * On-off keyed carrier (CW, Morse) source. Signal synthesis for a simulator only: this class renders numbers into a
 * caller's sample buffer and has no transmit path of any kind.
 *
 * Truth: sample(n) = amplitude e(n) exp(j 2 pi offsetHz n / fs). The keying is a list of key-down intervals
 * [b, c) in whole samples counted from `startSample` (key up before the first and after the last). Each interval
 * contributes g(t) = rise(t - b) fall(t - c), t = n - startSample, with the raised-cosine edges
 *   rise(u) = 0 for u < 0, (1 - cos(pi u / R)) / 2 for 0 <= u < R, 1 for u >= R,
 *   fall(u) = 1 for u < 0, (1 + cos(pi u / F)) / 2 for 0 <= u < F, 0 for u >= F,
 * R, F = rise and fall times in whole samples (round(riseS fs)); 0 gives a hard edge; each is at most CW_MAX_EDGE_S
 * seconds. e(n) is the larger of the contributions of all intervals (those whose fall is still above zero are looked
 * back at, so a fall longer than gap + element + gap is still exact), so an interval shorter than R + F is shaped by the
 * product and an overlap of a fall with the next rise never exceeds 1. For R > 0 the envelope is 0 at sample b and
 * reaches 1 at b + R; for R = 0 it is 1 at sample b (a hard edge). The key-down state of the interval is exactly samples
 * b .. c - 1 (the 50 percent point of a rising edge is R / 2 samples after b). The output is a function of the absolute
 * sample index alone.
 *
 * Looping: the keying repeats with period = its total length, as a steady state: a key-down that continues across the
 * period boundary (the last interval ends at the period and the first begins at 0) is one interval, with no dip, and the
 * fall of the last interval of the previous period is included. A loop whose only interval spans the whole period is a
 * steady carrier. `keyDownIntervals` then lists the joined interval ending beyond `lengthSamples`.
 *
 * Timing: elements given as durations are placed at boundaries round(cumulative seconds * fs); text is placed at
 * round(cumulative units * 1.2 fs / wpm), so every element lands on its sample with no drift (PARIS = 50 units at
 * wpm words per minute, the unit being 1.2 / wpm seconds).
 */

import { addCarrier, requireBigint, validateCarrier } from './am-audio.js';

/** Longest rise or fall time accepted, seconds. */
export const CW_MAX_EDGE_S = 10;

export interface CwKeyedConfig {
  /** Stream sample rate, Hz. Positive integer. */
  sampleRateHz: number;
  /** Carrier offset from the stream centre, Hz. Integer; |offset| < sampleRateHz / 2. */
  offsetHz: number;
  /** Key-down amplitude, full scale = 1. */
  amplitude: number;
  /** Rise time, seconds (default 0.005); 0 is hard keying. */
  riseS?: number;
  /** Fall time, seconds (default 0.005); 0 is hard keying. */
  fallS?: number;
}

/** One keying element: the key down (`on`) or up for `seconds`. */
export interface KeyElement {
  on: boolean;
  seconds: number;
}

const MORSE: Record<string, string> = {
  A: '.-',
  B: '-...',
  C: '-.-.',
  D: '-..',
  E: '.',
  F: '..-.',
  G: '--.',
  H: '....',
  I: '..',
  J: '.---',
  K: '-.-',
  L: '.-..',
  M: '--',
  N: '-.',
  O: '---',
  P: '.--.',
  Q: '--.-',
  R: '.-.',
  S: '...',
  T: '-',
  U: '..-',
  V: '...-',
  W: '.--',
  X: '-..-',
  Y: '-.--',
  Z: '--..',
  '0': '-----',
  '1': '.----',
  '2': '..---',
  '3': '...--',
  '4': '....-',
  '5': '.....',
  '6': '-....',
  '7': '--...',
  '8': '---..',
  '9': '----.',
  '.': '.-.-.-',
  ',': '--..--',
  '?': '..--..',
  '/': '-..-.',
  '=': '-...-',
  '-': '-....-',
  '+': '.-.-.',
  '@': '.--.-.',
};

/** Key-down and key-up lengths in units for a text: letters 1 or 3 on, 1 off inside a letter, 3 between letters, 7 between words. */
export function morseUnits(text: string): { on: boolean; units: number }[] {
  const out: { on: boolean; units: number }[] = [];
  const words = text
    .toUpperCase()
    .split(/\s+/u)
    .filter((w) => w.length > 0);
  words.forEach((word, wi) => {
    if (wi > 0) out.push({ on: false, units: 7 });
    [...word].forEach((ch, ci) => {
      const code = MORSE[ch];
      if (code === undefined) throw new RangeError(`no Morse code for character '${ch}'`);
      if (ci > 0) out.push({ on: false, units: 3 });
      [...code].forEach((el, ei) => {
        if (ei > 0) out.push({ on: false, units: 1 });
        out.push({ on: true, units: el === '.' ? 1 : 3 });
      });
    });
  });
  return out;
}

function validateCw(cfg: CwKeyedConfig): number[] {
  validateCarrier(cfg.sampleRateHz, cfg.offsetHz, cfg.amplitude);
  const edges = [cfg.riseS ?? 0.005, cfg.fallS ?? 0.005];
  for (const e of edges) {
    if (typeof e !== 'number' || !Number.isFinite(e) || e < 0) throw new RangeError('riseS and fallS must be >= 0');
    if (e > CW_MAX_EDGE_S) throw new RangeError(`riseS and fallS must be at most ${CW_MAX_EDGE_S} s`);
  }
  return edges.map((e) => Math.round(e * cfg.sampleRateHz));
}

export class CwKeyedSource {
  private cfg: CwKeyedConfig;
  private rise: number;
  private fall: number;
  private startAt = 0n;
  private loop = false;
  private period = 0;
  private steady = false;
  private b: number[] = [];
  private c: number[] = [];
  private scratch = new Float64Array(0);

  constructor(cfg: CwKeyedConfig) {
    const [r, f] = validateCw(cfg) as [number, number];
    this.cfg = { ...cfg };
    this.rise = r;
    this.fall = f;
  }

  get config(): Readonly<CwKeyedConfig> {
    return this.cfg;
  }

  /** Key-down intervals [start, end) in samples from the keying start (merged where adjacent). */
  get keyDownIntervals(): readonly (readonly [number, number])[] {
    return this.b.map((s, i) => [s, this.c[i] as number] as const);
  }

  /** Length of the keying sequence in samples (the repeat period when looping). */
  get lengthSamples(): number {
    return this.period;
  }

  setOffsetHz(hz: number): void {
    const next = { ...this.cfg, offsetHz: hz };
    validateCw(next);
    this.cfg = next;
  }

  setAmplitude(a: number): void {
    const next = { ...this.cfg, amplitude: a };
    validateCw(next);
    this.cfg = next;
  }

  /**
   * Keying from element durations (seconds, >= 0), starting at IQ sample `startSample`. Boundaries are round(cumulative
   * seconds * sampleRateHz). With `loop` the sequence repeats with period equal to its total length. An empty list
   * clears the keying.
   */
  setKeying(elements: readonly KeyElement[], startSample: bigint, loop: boolean): void {
    requireBigint(startSample, 'startSample');
    const fs = this.cfg.sampleRateHz;
    let cum = 0;
    const bounds = elements.map((e) => {
      if (!Number.isFinite(e.seconds) || e.seconds < 0) throw new RangeError('element seconds must be >= 0');
      cum += e.seconds;
      return Math.round(cum * fs);
    });
    this.place(
      elements.map((e) => e.on),
      bounds,
      startSample,
      loop,
    );
  }

  /** Keying from text in Morse at `wpm` words per minute (PARIS timing); a looped text ends with a 7-unit word gap. */
  setText(text: string, wpm: number, startSample: bigint, loop: boolean): void {
    requireBigint(startSample, 'startSample');
    if (!Number.isFinite(wpm) || wpm <= 0) throw new RangeError('wpm must be positive');
    const fs = this.cfg.sampleRateHz;
    const els = morseUnits(text);
    if (loop && els.length > 0) els.push({ on: false, units: 7 });
    let cum = 0;
    const bounds = els.map((e) => {
      cum += e.units;
      return Math.round((cum * 1.2 * fs) / wpm);
    });
    this.place(
      els.map((e) => e.on),
      bounds,
      startSample,
      loop,
    );
  }

  private place(on: boolean[], bounds: number[], startSample: bigint, loop: boolean): void {
    if (startSample < 0n) throw new RangeError('startSample must be >= 0');
    const b: number[] = [];
    const c: number[] = [];
    let prev = 0;
    on.forEach((isOn, i) => {
      const end = bounds[i] as number;
      if (isOn && end > prev) {
        if (c.length > 0 && c[c.length - 1] === prev) c[c.length - 1] = end;
        else {
          b.push(prev);
          c.push(end);
        }
      }
      prev = end;
    });
    const looping = loop && prev > 0;
    this.steady = false;
    if (looping && b.length > 0 && b[0] === 0 && c[c.length - 1] === prev) {
      if (b.length === 1) this.steady = true;
      else {
        // a key-down continuing across the period boundary is one interval ending beyond the period
        c[c.length - 1] = prev + (c[0] as number);
        b.shift();
        c.shift();
      }
    }
    this.b = b;
    this.c = c;
    this.period = prev;
    this.startAt = startSample;
    this.loop = looping;
  }

  private g(t: number, b: number, c: number): number {
    const u = t - b;
    let r = 1;
    if (u < 0) return 0;
    if (u < this.rise) r = 0.5 * (1 - Math.cos((Math.PI * u) / this.rise));
    const d = t - c;
    let f = 1;
    if (d >= 0) f = d < this.fall ? 0.5 * (1 + Math.cos((Math.PI * d) / this.fall)) : 0;
    return r * f;
  }

  /** Envelope at t (samples since the start, or inside the period when looping); p = last interval with b <= t, or -1. */
  private envelope(t: number, p: number): number {
    const { b, c, period, fall } = this;
    const loop = this.loop;
    const nb = b.length;
    let e = 0;
    let q = p;
    let shift = 0;
    for (;;) {
      if (q < 0) {
        if (!loop) break;
        q = nb - 1;
        shift += period;
      }
      const cc = (c[q] as number) - shift;
      if (cc + fall <= t) break; // this and every earlier fall is over
      e = Math.max(e, this.g(t, (b[q] as number) - shift, cc));
      q--;
    }
    return e;
  }

  /** Adds the signal into `iq` (interleaved I, Q float32) for samples startSample, startSample + 1, ... */
  addTo(iq: Float32Array, startSample: bigint): void {
    requireBigint(startSample, 'startSample');
    const count = iq.length >> 1;
    if (count === 0) return;
    if (startSample < 0n) throw new RangeError('startSample must be >= 0');
    const nb = this.b.length;
    if (nb === 0) return;
    const { sampleRateHz: fs, offsetHz, amplitude } = this.cfg;
    if (this.scratch.length < count) this.scratch = new Float64Array(count);
    const env = this.scratch;
    const { b, c, period, loop } = this;
    const lastEnd = c[nb - 1] as number;
    const tail = lastEnd + this.fall;
    let rel = startSample - this.startAt;
    let i = 0;
    if (rel < 0n) {
      const pre = rel < -BigInt(count) ? count : Number(-rel);
      env.fill(0, 0, pre);
      i = pre;
      rel = 0n;
    }
    if (this.steady) {
      env.fill(amplitude, i, count);
      addCarrier(iq, startSample, count, fs, offsetHz, env, false);
      return;
    }
    // t = sample index inside the current period (loop) or since the start.
    let t = loop ? Number(rel % BigInt(period)) : rel > BigInt(tail) ? tail : Number(rel);
    const findLast = (x: number): number => {
      let lo = 0;
      let hi = nb;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if ((b[mid] as number) <= x) lo = mid + 1;
        else hi = mid;
      }
      return lo - 1;
    };
    let p = findLast(t);
    for (; i < count; i++) {
      while (p + 1 < nb && (b[p + 1] as number) <= t) p++;
      env[i] = amplitude * this.envelope(t, p);
      if (loop) {
        t++;
        if (t >= period) {
          t = 0;
          p = findLast(0);
        }
      } else if (t < tail) t++;
    }
    addCarrier(iq, startSample, count, fs, offsetHz, env, false);
  }
}
