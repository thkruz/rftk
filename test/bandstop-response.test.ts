import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  besselBandstopPowerRatio,
  butterworthBandstopAttenuationDb,
  butterworthBandstopPowerRatio,
  chebyshevBandstopPowerRatio,
  chebyshevIIBandstopPowerRatio,
  ellipticBandstopPowerRatio,
  RftkDomainError,
} from '../src';

interface Point {
  f: string;
  power: string;
  published_power?: string;
  published_abs_diff?: string;
}
interface Case {
  name: string;
  family: 'butterworth' | 'chebyshev1' | 'chebyshev2' | 'elliptic' | 'bessel';
  centre: string;
  bandwidth: string;
  order: number;
  params: { rippleDb?: string; stopbandDb?: string; normalization?: 'phase' | 'delay' };
  points: Point[];
  publishedPoints: Point[];
  abcd?: Point[];
}
const reference = JSON.parse(
  readFileSync(new URL('../validation/reference/bandstop-response-reference.json', import.meta.url), 'utf8'),
) as {
  cases: Case[];
};

function power(c: Case, f: number): number {
  const base = { frequencyHz: f, centreHz: Number(c.centre), bandwidthHz: Number(c.bandwidth), order: c.order };
  switch (c.family) {
    case 'butterworth':
      return butterworthBandstopPowerRatio(base);
    case 'chebyshev1':
      return chebyshevBandstopPowerRatio({ ...base, rippleDb: Number(c.params.rippleDb) });
    case 'chebyshev2':
      return chebyshevIIBandstopPowerRatio({ ...base, stopbandDb: Number(c.params.stopbandDb) });
    case 'elliptic':
      return ellipticBandstopPowerRatio({ ...base, rippleDb: Number(c.params.rippleDb), stopbandDb: Number(c.params.stopbandDb) });
    case 'bessel':
      return besselBandstopPowerRatio({ ...base, normalization: c.params.normalization as 'phase' | 'delay' });
  }
}

// Tolerances are those of the existing low-pass and band-pass rows of each family, unchanged:
// Butterworth rel 1e-11 (bandpass row); Chebyshev I abs 1e-12 (bandpass row); Chebyshev II rel 1e-10 + abs 1e-14 near zeros;
// Bessel rel 1e-10; elliptic rel 1e-9 (the abs 1e-14 floor of the Chebyshev II row covers the exact transmission zeros).
const TOL = {
  butterworth: { rel: 1e-11, abs: 1e-14 },
  chebyshev1: { rel: 0, abs: 1e-12 },
  chebyshev2: { rel: 1e-10, abs: 1e-14 },
  bessel: { rel: 1e-10, abs: 1e-14 },
  elliptic: { rel: 1e-9, abs: 1e-14 },
} as const;

function expectClose(got: number, want: number, family: keyof typeof TOL, label: string): void {
  const t = TOL[family];
  const err = Math.abs(got - want);
  expect(err <= Math.max(t.rel * Math.abs(want), t.abs), `${label}: got ${got}, want ${want}, err ${err}`).toBe(true);
}

function checkFamily(family: Case['family']): void {
  const cases = reference.cases.filter((c) => c.family === family);
  expect(cases.length).toBeGreaterThan(0);
  for (const c of cases) {
    for (const p of [...c.points, ...c.publishedPoints]) expectClose(power(c, Number(p.f)), Number(p.power), family, `${c.name} f=${p.f}`);
  }
}

describe('Band-stop magnitude response, low-pass to band-stop mapping [analytical]', () => {
  it('Butterworth matches the exact 60-digit design and the Chatterjee Example 8.6 ABCD ladder', () => {
    checkFamily('butterworth');
    const ex = reference.cases.find((c) => c.name === 'butterworth n=4 Chatterjee 8.6') as Case;
    for (const p of ex.abcd as Point[]) expectClose(power(ex, Number(p.f)), Number(p.power), 'butterworth', `ABCD f=${p.f}`);
  });

  it('Chebyshev I matches the exact 60-digit design at the SciPy example (order 5, 0.9 dB, 210 and 310) and three more designs', () => {
    checkFamily('chebyshev1');
  });

  it('Chebyshev II matches the exact 60-digit design at the SciPy example (order 5, 20 dB, 2010 and 2100) and three more designs', () => {
    checkFamily('chebyshev2');
  });

  it('elliptic matches the exact 60-digit design at the SciPy example (order 5, 1 dB, 40 dB, 201 and 240) and four more designs', () => {
    checkFamily('elliptic');
  });

  it('Bessel matches the exact 60-digit design at the gsignal example (order 5, phase normalisation, 1 and 2) and four more', () => {
    checkFamily('bessel');
  });

  it('every family hits its published edge value exactly at both edges (Butterworth 1/2, Chebyshev I 10^(-Rp/10), Chebyshev II 10^(-Rs/10), elliptic 10^(-Rp/10))', () => {
    const edges = (c0: number, bw: number) => {
      const mid = Math.sqrt(c0 * c0 + (bw / 2) ** 2);
      return [mid - bw / 2, mid + bw / 2];
    };
    for (const f of edges(900e6, 5e6))
      expect(Math.abs(butterworthBandstopPowerRatio({ frequencyHz: f, centreHz: 900e6, bandwidthHz: 5e6, order: 4 }) - 0.5)).toBeLessThan(
        1e-11,
      );
    const sc = (e1: number, e2: number) => ({ centreHz: Math.sqrt(e1 * e2), bandwidthHz: e2 - e1 });
    for (const f of [210, 310]) {
      const got = chebyshevBandstopPowerRatio({ ...sc(210, 310), frequencyHz: f, order: 5, rippleDb: 0.9 });
      expect(Math.abs(got - 10 ** -0.09)).toBeLessThan(1e-12);
    }
    for (const f of [2010, 2100]) {
      const got = chebyshevIIBandstopPowerRatio({ ...sc(2010, 2100), frequencyHz: f, order: 5, stopbandDb: 20 });
      expect(Math.abs(got / 0.01 - 1)).toBeLessThan(1e-10);
    }
    for (const f of [201, 240]) {
      const got = ellipticBandstopPowerRatio({ ...sc(201, 240), frequencyHz: f, order: 5, rippleDb: 1, stopbandDb: 40 });
      expect(Math.abs(got / 10 ** -0.1 - 1)).toBeLessThan(1e-9);
    }
  });

  it('agrees with the printed 16-digit SciPy coefficients to within the rounding sensitivity of those printed arrays, recorded per family', () => {
    // The printed arrays are rounded to 16 significant digits. Evaluated at 60 digits they differ from the exact design by the
    // recorded published_abs_diff (Chebyshev II 3.2e-9 at the stop-band edge, because the edge value 0.01 is the small difference
    // of coefficients near 1e33). rftk is held to the exact design above at the standard tolerance; here it is held to the printed
    // coefficients only within that recorded sensitivity, so the disagreement is shown to belong to the printed arrays.
    for (const c of reference.cases) {
      for (const p of c.publishedPoints) {
        if (p.published_power === undefined) continue;
        const sens = Number(p.published_abs_diff);
        const got = power(c, Number(p.f));
        expect(Math.abs(got - Number(p.published_power)), `${c.name} f=${p.f}`).toBeLessThanOrEqual(
          sens + TOL[c.family].abs + TOL[c.family].rel * Number(p.power),
        );
      }
    }
  });

  it('has the limit of the prototype at exactly the centre and the DC gain at f = 0 and far away', () => {
    expect(butterworthBandstopPowerRatio({ frequencyHz: 100, centreHz: 100, bandwidthHz: 20, order: 3 })).toBe(0);
    expect(butterworthBandstopAttenuationDb({ frequencyHz: 100, centreHz: 100, bandwidthHz: 20, order: 3 })).toBe(Number.POSITIVE_INFINITY);
    expect(butterworthBandstopPowerRatio({ frequencyHz: 0, centreHz: 100, bandwidthHz: 20, order: 3 })).toBe(1);
    expect(chebyshevBandstopPowerRatio({ frequencyHz: 100, centreHz: 100, bandwidthHz: 20, order: 3, rippleDb: 1 })).toBe(0);
    // even-order Chebyshev I and elliptic have ripple minimum 10^(-Rp/10) at DC
    expect(
      Math.abs(chebyshevBandstopPowerRatio({ frequencyHz: 0, centreHz: 100, bandwidthHz: 20, order: 4, rippleDb: 1 }) - 10 ** -0.1),
    ).toBeLessThan(1e-12);
    expect(
      Math.abs(
        ellipticBandstopPowerRatio({ frequencyHz: 0, centreHz: 100, bandwidthHz: 20, order: 4, rippleDb: 1, stopbandDb: 40 }) - 10 ** -0.1,
      ),
    ).toBeLessThan(1e-12);
    expect(chebyshevIIBandstopPowerRatio({ frequencyHz: 0, centreHz: 100, bandwidthHz: 20, order: 4, stopbandDb: 40 })).toBe(1);
    // Chebyshev II even order: finite limit 10^(-Rs/10) at the centre; odd order 0
    expect(
      Math.abs(chebyshevIIBandstopPowerRatio({ frequencyHz: 100, centreHz: 100, bandwidthHz: 20, order: 4, stopbandDb: 40 }) / 1e-4 - 1),
    ).toBeLessThan(1e-10);
    expect(chebyshevIIBandstopPowerRatio({ frequencyHz: 100, centreHz: 100, bandwidthHz: 20, order: 3, stopbandDb: 40 })).toBeLessThan(
      1e-30,
    );
  });

  it('Butterworth attenuation in dB equals -10 log10 of the exact power', () => {
    for (const c of reference.cases.filter((k) => k.family === 'butterworth')) {
      for (const p of c.points) {
        const want = -10 * Math.log10(Number(p.power));
        if (!(Number(p.power) > 1e-300)) continue;
        const got = butterworthBandstopAttenuationDb({
          frequencyHz: Number(p.f),
          centreHz: Number(c.centre),
          bandwidthHz: Number(c.bandwidth),
          order: c.order,
        });
        expect(Math.abs(got - want) <= 1e-9, `${c.name} f=${p.f}: got ${got}, want ${want}`).toBe(true);
      }
    }
  });

  it('rejects invalid input', () => {
    expect(() => butterworthBandstopPowerRatio({ frequencyHz: -1, centreHz: 100, bandwidthHz: 20, order: 3 })).toThrow(RftkDomainError);
    expect(() => butterworthBandstopPowerRatio({ frequencyHz: 90, centreHz: 0, bandwidthHz: 20, order: 3 })).toThrow(RftkDomainError);
    expect(() => butterworthBandstopPowerRatio({ frequencyHz: 90, centreHz: 100, bandwidthHz: 0, order: 3 })).toThrow(RftkDomainError);
    expect(() => butterworthBandstopPowerRatio({ frequencyHz: 90, centreHz: 100, bandwidthHz: 20, order: 2.5 })).toThrow(RftkDomainError);
    expect(() => chebyshevBandstopPowerRatio({ frequencyHz: 90, centreHz: 100, bandwidthHz: 20, order: 3, rippleDb: 0 })).toThrow(
      RftkDomainError,
    );
    expect(() => chebyshevIIBandstopPowerRatio({ frequencyHz: 90, centreHz: 100, bandwidthHz: 20, order: 3, stopbandDb: -1 })).toThrow(
      RftkDomainError,
    );
    expect(() =>
      ellipticBandstopPowerRatio({ frequencyHz: 90, centreHz: 100, bandwidthHz: 20, order: 3, rippleDb: 1, stopbandDb: 1 }),
    ).toThrow(RftkDomainError);
    expect(() => besselBandstopPowerRatio({ frequencyHz: 90, centreHz: 100, bandwidthHz: 20, order: 21, normalization: 'phase' })).toThrow(
      RftkDomainError,
    );
  });
});
