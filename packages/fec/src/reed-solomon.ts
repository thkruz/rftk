export interface ReedSolomonParameters {
  /** m: symbols are 0..2^m - 1 and a full codeword has 2^m - 1 of them. 2..8. */
  readonly symbolBits: number;
  /** Primitive polynomial of GF(2^m) with its x^m term, e.g. 0x11d for x^8 + x^4 + x^3 + x^2 + 1. */
  readonly fieldPolynomial: number;
  /** Check symbols: the generator is the product of (x - a^(rootStep (firstRoot + i))) for i in 0..parity-1. */
  readonly parity: number;
  readonly firstRoot: number;
  /** Default 1. Must have no common factor with 2^m - 1. */
  readonly rootStep?: number;
}

export interface ReedSolomonCorrection {
  /** The repaired word, a copy. */
  readonly word: Uint8Array;
  /** Indices of the symbols that changed, ascending. An erased symbol that was right is not among them. */
  readonly positions: readonly number[];
}

/** RS(255,223), E = 16, of CCSDS 131.0-B, on conventional symbols: see `ccsdsDualToConventional`. */
export const CCSDS_RS_255_223: ReedSolomonParameters = Object.freeze({
  symbolBits: 8,
  fieldPolynomial: 0x187,
  parity: 32,
  firstRoot: 112,
  rootStep: 11,
});

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/**
 * A systematic Reed-Solomon code over GF(2^m). A word is the data followed by the check symbols, first symbol the
 * highest power. Words shorter than 2^m - 1 are the shortened code: the missing leading symbols are zero.
 */
export class ReedSolomon {
  readonly parameters: Required<ReedSolomonParameters>;
  /** 2^m - 1. */
  readonly maxLength: number;
  /** Powers and logarithms to the base b = a^rootStep, so the generator's roots are consecutive powers. */
  private readonly exp: Uint8Array;
  private readonly log: Uint8Array;
  /** Highest power first, without the leading 1. */
  private readonly generator: Uint8Array;

  constructor(parameters: ReedSolomonParameters) {
    const p = { rootStep: 1, ...parameters };
    const { symbolBits: m, fieldPolynomial, parity, firstRoot, rootStep } = p;
    if (!Number.isInteger(m) || m < 2 || m > 8) throw new RangeError(`symbolBits must be an integer in 2..8, got ${m}`);
    const n = 2 ** m - 1;
    if (!Number.isInteger(fieldPolynomial) || fieldPolynomial >> m !== 1) {
      throw new RangeError(`fieldPolynomial must have degree ${m}, got ${fieldPolynomial}`);
    }
    if (!Number.isInteger(parity) || parity < 1 || parity >= n)
      throw new RangeError(`parity must be an integer in 1..${n - 1}, got ${parity}`);
    if (!Number.isInteger(firstRoot) || firstRoot < 0) throw new RangeError(`firstRoot must be a non-negative integer, got ${firstRoot}`);
    if (!Number.isInteger(rootStep) || rootStep < 1 || gcd(rootStep, n) !== 1) {
      throw new RangeError(`rootStep must be a positive integer with no common factor with ${n}, got ${rootStep}`);
    }
    this.parameters = Object.freeze(p);
    this.maxLength = n;

    const powers: number[] = [];
    for (let v = 1; powers.length < n; ) {
      powers.push(v);
      v <<= 1;
      if (v > n) v ^= fieldPolynomial;
      if (v === 0 || (v === 1 && powers.length < n))
        throw new RangeError(`fieldPolynomial 0x${fieldPolynomial.toString(16)} is not primitive`);
    }
    this.exp = Uint8Array.from({ length: 2 * n }, (_, i) => powers[(rootStep * i) % n] as number);
    this.log = new Uint8Array(n + 1);
    for (let i = 0; i < n; i++) this.log[this.exp[i] as number] = i;

    let g = [1];
    for (let i = 0; i < parity; i++) {
      const root = this.power(firstRoot + i);
      // g(x) (x - root)
      g = Array.from({ length: g.length + 1 }, (_, k) => (g[k] ?? 0) ^ this.multiply(g[k - 1] ?? 0, root));
    }
    this.generator = Uint8Array.from(g.slice(1));
  }

  /** The check symbols for `data`. */
  encode(data: ArrayLike<number>): Uint8Array {
    const { parity } = this.parameters;
    if (data.length < 1 || data.length > this.maxLength - parity) {
      throw new RangeError(`data must have 1..${this.maxLength - parity} symbols, got ${data.length}`);
    }
    this.checkSymbols(data);
    const rest = new Uint8Array(parity);
    for (let i = 0; i < data.length; i++) {
      const lead = (data[i] as number) ^ (rest[0] as number);
      rest.copyWithin(0, 1);
      rest[parity - 1] = 0;
      for (let k = 0; k < parity; k++) rest[k] = (rest[k] as number) ^ this.multiply(lead, this.generator[k] as number);
    }
    return rest;
  }

  /**
   * Corrects up to t wrong symbols at unknown places and e erasures (indices of doubtful symbols), 2t + e <= parity.
   * Null when no codeword lies within that distance. A word with more errors than that is usually, not always,
   * refused: it can lie near another codeword, so short codes need a checksum on top.
   */
  decode(word: ArrayLike<number>, erasures: readonly number[] = []): ReedSolomonCorrection | null {
    const { parity, firstRoot } = this.parameters;
    const { exp, log, maxLength: n } = this;
    const length = word.length;
    if (length <= parity || length > n) throw new RangeError(`word must have ${parity + 1}..${n} symbols, got ${length}`);
    this.checkSymbols(word);
    for (const at of erasures) {
      if (!Number.isInteger(at) || at < 0 || at >= length) throw new RangeError(`erasure ${at} is outside the word`);
    }
    if (new Set(erasures).size !== erasures.length) throw new RangeError('erasures must be distinct');
    if (erasures.length > parity) return null;

    const syndromes = new Uint8Array(parity);
    let any = 0;
    for (let i = 0; i < parity; i++) {
      const root = (firstRoot + i) % n;
      let s = 0;
      for (let k = 0; k < length; k++) s = (s ? (exp[(log[s] as number) + root] as number) : 0) ^ (word[k] as number);
      syndromes[i] = s;
      any |= s;
    }
    const out = Uint8Array.from(word);
    if (!any) return { word: out, positions: [] };

    // Berlekamp-Massey, started from the erasure locator. Polynomials are lowest power first.
    let locator = new Uint8Array(parity + 1);
    locator[0] = 1;
    for (const at of erasures) {
      const x = this.power(length - 1 - at);
      for (let i = parity; i > 0; i--) locator[i] = (locator[i] as number) ^ this.multiply(locator[i - 1] as number, x);
    }
    let previous = locator.slice();
    let degree = erasures.length;
    for (let r = erasures.length; r < parity; r++) {
      let gap = 0;
      for (let i = 0; i <= r; i++) gap ^= this.multiply(locator[i] as number, syndromes[r - i] as number);
      const shifted = new Uint8Array(parity + 1);
      shifted.set(previous.subarray(0, parity), 1);
      previous = shifted;
      if (!gap) continue;
      const next = locator.map((v, i) => v ^ this.multiply(gap, shifted[i] as number));
      if (2 * degree <= r + erasures.length) {
        degree = r + erasures.length + 1 - degree;
        const inverse = this.power(n - (log[gap] as number));
        previous = locator.map((v) => this.multiply(v, inverse));
      }
      locator = next;
    }
    if (2 * degree - erasures.length > parity) return null;

    // Chien search over the places the word has, then Forney's formula for the value at each root
    const evaluator = new Uint8Array(parity);
    for (let i = 0; i < parity; i++) {
      for (let k = 0; k <= Math.min(i, degree); k++) {
        evaluator[i] = (evaluator[i] as number) ^ this.multiply(locator[k] as number, syndromes[i - k] as number);
      }
    }
    let roots = 0;
    const positions: number[] = [];
    for (let at = 0; at < length; at++) {
      const place = length - 1 - at;
      const inverse = (n - place) % n;
      let sum = 0;
      let slope = 0; // x times the derivative of the locator: its odd terms
      for (let k = 0; k <= degree; k++) {
        const term = this.multiply(locator[k] as number, this.power(k * inverse));
        sum ^= term;
        if (k & 1) slope ^= term;
      }
      if (sum) continue;
      roots++;
      if (!slope) return null; // a repeated root
      let value = 0;
      for (let k = 0; k < parity; k++) value ^= this.multiply(evaluator[k] as number, this.power(k * inverse));
      value = this.multiply(value, this.power(n - (log[slope] as number) + inverse * firstRoot));
      if (!value) continue;
      out[at] = (out[at] as number) ^ value;
      positions.push(at);
    }
    // Every root must be a place in the word. Fewer means more errors than the code can locate
    return roots === degree ? { word: out, positions } : null;
  }

  private power(i: number): number {
    return this.exp[i % this.maxLength] as number;
  }
  private multiply(a: number, b: number): number {
    return a && b ? (this.exp[(this.log[a] as number) + (this.log[b] as number)] as number) : 0;
  }
  private checkSymbols(symbols: ArrayLike<number>): void {
    for (let i = 0; i < symbols.length; i++) {
      const v = symbols[i] as number;
      if (!Number.isInteger(v) || v < 0 || v > this.maxLength) throw new RangeError(`symbol ${i} is ${v}, outside 0..${this.maxLength}`);
    }
  }
}

/** Rows of the CCSDS conventional-to-dual transformation, for conventional bits u7 (first) to u0. */
const DUAL_ROWS = [0x8d, 0xef, 0xec, 0x86, 0xfa, 0x99, 0xaf, 0x7b];
const TO_DUAL = Uint8Array.from({ length: 256 }, (_, v) => DUAL_ROWS.reduce((sum, row, i) => ((v << i) & 0x80 ? sum ^ row : sum), 0));
const FROM_DUAL = new Uint8Array(256);
TO_DUAL.forEach((dual, v) => {
  FROM_DUAL[dual] = v;
});

/** CCSDS sends symbols in Berlekamp's dual basis. Convert a received word with this, decode it, and convert back if needed. */
export function ccsdsDualToConventional(symbols: Uint8Array): Uint8Array {
  return symbols.map((v) => FROM_DUAL[v] as number);
}
export function ccsdsConventionalToDual(symbols: Uint8Array): Uint8Array {
  return symbols.map((v) => TO_DUAL[v] as number);
}
