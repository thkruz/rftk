import { describe, expect, it } from 'vitest';
import {
  applyMatchedTone,
  applyTwoTones,
  createNetworkTrace,
  insertionLoss,
  insertionLossAt,
  reflectionView,
  reflectionViewAt,
} from '../src';
import { c, forwardOnly, twoPort } from './helpers';

describe('insertion loss', () => {
  it('is -20 log10|S21|: |S21| = 0.1 is 20 dB, not 10 dB', () => {
    expect(insertionLoss(c(0.1))).toEqual({ kind: 'value', db: 20 });
    expect((insertionLoss(c(0, 0.5)) as any).db).toBeCloseTo(6.020599913279624, 13);
    expect((insertionLoss(c(0.3, 0.4)) as any).db).toBeCloseTo(6.020599913279624, 13);
  });
  it('a gain is a negative loss; unity is 0', () => {
    expect((insertionLoss(c(10)) as any).db).toBeCloseTo(-20, 13);
    expect((insertionLoss(c(1)) as any).db + 0).toBe(0);
  });
  it('a transmission null is an explicit null result, not NaN, not clamped, not thrown', () => {
    expect(insertionLoss(c(0))).toEqual({ kind: 'null' });
    expect(insertionLoss(c(-0, -0))).toEqual({ kind: 'null' });
  });
  it('tiny and huge magnitudes stay finite and exact in dB', () => {
    expect((insertionLoss(c(1e-300)) as any).db).toBeCloseTo(6000, 9);
    expect((insertionLoss(c(5e-324)) as any).db).toBeCloseTo(-20 * Math.log10(5e-324), 9);
    expect((insertionLoss(c(1e300)) as any).db).toBeCloseTo(-6000, 9);
    expect((insertionLoss(c(3e-170, 4e-170)) as any).db).toBeCloseTo(-20 * Math.log10(5e-170), 9);
    expect((insertionLoss(c(3e200, 4e200)) as any).db).toBeCloseTo(-20 * Math.log10(5e200), 9);
  });
  it('rejects non-finite input', () => {
    expect(() => insertionLoss(c(Number.NaN))).toThrow(/finite/);
    expect(() => insertionLoss(c(0, Number.POSITIVE_INFINITY))).toThrow(/finite/);
  });
  it('insertionLossAt reads s21 at an exact sample and refuses elsewhere', () => {
    const t = twoPort([1e6, 2e6], { s11: c(0), s21: c(0.01), s12: c(0.01), s22: c(0) });
    expect(insertionLossAt(t, 2e6)).toEqual({ kind: 'value', db: 40 });
    expect(() => insertionLossAt(t, 1.5e6)).toThrow(/not a sample/);
    const noS21 = createNetworkTrace({
      frequenciesHz: [1e6],
      referenceOhms: 50,
      portCount: 1,
      presentChannels: ['s11'],
      channels: { s11: [c(0)] },
    });
    expect(() => insertionLossAt(noS21, 1e6)).toThrow(/s21 is absent/);
  });
});

describe('reflection view', () => {
  it('matched load: return loss is the explicit matched result, SWR 1, Z = Z0', () => {
    const v = reflectionView(c(0), 50);
    expect(v).toMatchObject({ magnitude: 0, nonPassive: false, returnLoss: { kind: 'matched' }, swr: { kind: 'value', swr: 1 } });
    expect(v.impedance).toEqual({ kind: 'value', ohms: { re: 50, im: 0 } });
  });
  it('|S11| = 1 exactly: infinite SWR reported explicitly, 0 dB return loss, not non-passive', () => {
    const v = reflectionView(c(0, -1), 50);
    expect(v.nonPassive).toBe(false);
    expect(v.swr).toEqual({ kind: 'infinite' });
    expect((v.returnLoss as any).db + 0).toBe(0);
    expect(v.impedance.kind).toBe('value'); // a reactive load, not an open
    expect((v.impedance as any).ohms.re).toBeCloseTo(0, 10);
    expect((v.impedance as any).ohms.im).toBeCloseTo(-50, 10); // Z = 50 (1 - j)/(1 + j) = -j50
  });
  it('S11 = +1 is an open circuit, S11 = -1 a short', () => {
    expect(reflectionView(c(1), 50).impedance).toEqual({ kind: 'open' });
    expect(reflectionView(c(-1), 50).impedance).toEqual({ kind: 'value', ohms: { re: 0, im: 0 } });
  });
  it('|S11| slightly above 1 is flagged non-passive and never clamped', () => {
    const above = 1 + 2 ** -52;
    const v = reflectionView(c(above), 50);
    expect(v.nonPassive).toBe(true);
    expect(v.magnitude).toBe(above);
    expect(v.swr).toEqual({ kind: 'non-passive' });
    expect(v.impedance).toEqual({ kind: 'non-passive' });
    expect((v.returnLoss as any).db).toBeLessThan(0);
    expect((v.returnLoss as any).db).toBeCloseTo(-20 * Math.log10(above), 15);
    expect(reflectionView(c(1.5, 0), 50).nonPassive).toBe(true);
    expect(reflectionView(c(1 - 2 ** -53), 50).nonPassive).toBe(false);
  });
  it('|S11| just below 1 has a large finite SWR', () => {
    const v = reflectionView(c(1 - 1e-9), 50);
    expect((v.swr as any).swr).toBeCloseTo(2e9, -3);
  });
  it('known values: S11 = 1/3 gives SWR 2, RL 9.54 dB, Z = 100 ohm', () => {
    const v = reflectionView(c(1 / 3), 50);
    expect((v.swr as any).swr).toBeCloseTo(2, 13);
    expect((v.returnLoss as any).db).toBeCloseTo(9.542425094393248, 13);
    expect((v.impedance as any).ohms.re).toBeCloseTo(100, 11);
  });
  it('uses the reference impedance of the trace', () => {
    const t = createNetworkTrace({
      frequenciesHz: [1e6],
      referenceOhms: 75,
      portCount: 1,
      presentChannels: ['s11'],
      channels: { s11: [c(0)] },
    });
    expect((reflectionViewAt(t, 1e6).impedance as any).ohms.re).toBe(75);
  });
  it('rejects non-finite input and refuses invalid points through sampleAt', () => {
    expect(() => reflectionView(c(Number.NaN), 50)).toThrow(/finite/);
    expect(() => reflectionView(c(0, Number.NaN), 50)).toThrow(/finite/);
    expect(() => reflectionView(c(0), 0)).toThrow();
    const t = createNetworkTrace({
      frequenciesHz: [1e6],
      referenceOhms: 50,
      portCount: 1,
      presentChannels: ['s11'],
      channels: { s11: [c(0)] },
      validity: [{ valid: false, reason: 'saturated' }],
    });
    expect(() => reflectionViewAt(t, 1e6)).toThrow(/saturated/);
  });
});

describe('matched tone application', () => {
  const t = createNetworkTrace({
    frequenciesHz: [1e6, 2e6, 3e6],
    referenceOhms: 50,
    portCount: 2,
    presentChannels: ['s11', 's21'],
    channels: { s11: [c(0), c(0), c(0)], s21: [c(0.1), c(0), c(10)] },
  });
  it('output = input + 20 log10|S21|', () => {
    expect(applyMatchedTone(t, { frequencyHz: 1e6, inputDbm: -10 })).toEqual({ kind: 'value', outputDbm: -30, gainDb: -20 });
    expect(applyMatchedTone(t, { frequencyHz: 3e6, inputDbm: -10 })).toMatchObject({ kind: 'value', gainDb: 20 });
    expect((applyMatchedTone(t, { frequencyHz: 3e6, inputDbm: -10 }) as any).outputDbm).toBeCloseTo(10, 13);
  });
  it('a null is an explicit result with -Infinity dBm', () => {
    expect(applyMatchedTone(t, { frequencyHz: 2e6, inputDbm: -10 })).toEqual({ kind: 'null', outputDbm: Number.NEGATIVE_INFINITY });
  });
  it('refuses a frequency that is not a sample and a non-finite level', () => {
    expect(() => applyMatchedTone(t, { frequencyHz: 1.5e6, inputDbm: 0 })).toThrow(/not a sample/);
    expect(() => applyMatchedTone(t, { frequencyHz: 1e6, inputDbm: Number.NaN })).toThrow(/finite/);
  });
  it('two tones: the ratio change is wanted gain minus interferer gain', () => {
    const r = applyTwoTones(t, { wantedHz: 1e6, wantedDbm: -40, interfererHz: 3e6, interfererDbm: -50 });
    expect((r.wantedToInterfererRatioChange as any).db).toBeCloseTo(-40, 12); // wanted -20 dB, interferer +20 dB
    const swapped = applyTwoTones(t, { wantedHz: 3e6, wantedDbm: -40, interfererHz: 1e6, interfererDbm: -50 });
    expect((swapped.wantedToInterfererRatioChange as any).db).toBeCloseTo(40, 12);
  });
  it('nulled tones are named, not NaN', () => {
    expect(
      applyTwoTones(t, { wantedHz: 1e6, wantedDbm: -40, interfererHz: 2e6, interfererDbm: -50 }).wantedToInterfererRatioChange,
    ).toEqual({ kind: 'interferer-nulled' });
    expect(
      applyTwoTones(t, { wantedHz: 2e6, wantedDbm: -40, interfererHz: 1e6, interfererDbm: -50 }).wantedToInterfererRatioChange,
    ).toEqual({ kind: 'wanted-nulled' });
    expect(
      applyTwoTones(t, { wantedHz: 2e6, wantedDbm: -40, interfererHz: 2e6, interfererDbm: -50 }).wantedToInterfererRatioChange,
    ).toEqual({ kind: 'both-nulled' });
  });
  it('works on a partial forward-only trace', () => {
    const f = forwardOnly([1e6, 2e6], c(0), c(0.5));
    expect((applyMatchedTone(f, { frequencyHz: 2e6, inputDbm: 0 }) as any).outputDbm).toBeCloseTo(-6.020599913279624, 13);
  });
});
