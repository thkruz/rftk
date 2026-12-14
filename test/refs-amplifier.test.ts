import { describe, expect, it } from 'vitest';
import {
  type AmplifierModel,
  compressionDb,
  envelopeResponse,
  inputBackoffFromLinearInterceptDb,
  inputBackoffFromLinearInterceptForOutputBackoffDb,
  inputBackoffFromSaturationDb,
  inputBackoffFromSaturationForOutputBackoffDb,
  inputForOutputBackoffFromSaturationDb,
  inputForOutputDbm,
  linearInterceptInputDbm,
  outputBackoffFromP1dbDb,
  outputBackoffFromSaturationDb,
  outputPowerDbm,
  p1dbBelowPsatDb,
  p1dbDbm,
  rappAmplitude,
  rappSmoothnessForGap,
  salehAmplitude,
  salehPhaseRad,
  salehSaturationInputDbm,
} from '../src';

// Expected values: validation/benchmarks/amplifier-refs.py (mpmath, 40 digits), written from the printed equations of
// C. Rapp, ESA SP-332 (1991), eqs. (11)-(16), p. 180-181; characteristic points are root-found on the curves.
// Generated literals; do not edit by hand, rerun the script. Derivations: docs/validation/derivations.md.
const rel = (a: number, e: number, tol = 1e-12) => expect(Math.abs(a - e) / Math.abs(e)).toBeLessThan(tol);
const SALEH_PHASE = { alphaPhi: 1.04, betaPhi: 1 };
const saleh = (gainDb: number, psatDbm: number): AmplifierModel => ({ kind: 'saleh', gainDb, psatDbm, smoothness: 1, amPm: SALEH_PHASE });
const rapp = (gainDb: number, psatDbm: number, smoothness: number): AmplifierModel => ({ kind: 'rapp', gainDb, psatDbm, smoothness });

describe('Rapp 1991 Saleh AM/AM and AM/PM, eqs. (11)-(13)', () => {
  it('salehAmplitude: eq. (11) with the paper TWT parameters aA = 1.00, bA = 0.25 at A = 0.1, 0.5, 1, 2, 3.162, 4', () => {
    rel(salehAmplitude(1, 1, 0.25), 0.8);
    rel(salehAmplitude(2, 1, 0.25), 1);
    rel(salehAmplitude(4, 1, 0.25), 0.8);
    rel(salehAmplitude(0.1, 1, 0.25), 0.09975062344139651);
    rel(salehAmplitude(0.5, 1, 0.25), 0.47058823529411764);
    rel(salehAmplitude(3.1622776601683795, 1, 0.25), 0.9035079029052512);
  });

  it('salehPhaseRad: eq. (12) with aPhi = 0.26, bPhi = 0.25 at A = 0.1, 0.5, 1, 2, 3.162, 4', () => {
    rel(salehPhaseRad(1, 0.26, 0.25), 0.208);
    rel(salehPhaseRad(2, 0.26, 0.25), 0.52);
    rel(salehPhaseRad(4, 0.26, 0.25), 0.832);
    rel(salehPhaseRad(0.1, 0.26, 0.25), 0.0025935162094763093);
    rel(salehPhaseRad(0.5, 0.26, 0.25), 0.0611764705882353);
    rel(salehPhaseRad(3.1622776601683795, 0.26, 0.25), 0.7428571428571429);
  });

  it('salehPhaseRad: radians are consistent with Fig. 1, 42.56 degrees at +10 dB input and a 59.59 degree asymptote', () => {
    rel((salehPhaseRad(Math.sqrt(10), 0.26, 0.25) * 180) / Math.PI, 42.562579066861154);
    rel(((0.26 / 0.25) * 180) / Math.PI, 59.58761069360561);
  });

  it('salehAmplitude: the paper TWT curve peaks at 1 for A = 2 (aA / (2 sqrt(bA)))', () => {
    rel(salehAmplitude(2, 1, 0.25), 1);
  });
});

describe('Rapp 1991 SSPA AM/AM, eq. (14) and limit (15)', () => {
  it('rappAmplitude: eq. (14) for v, A0, p = (1, 1, 1), (1, 1, 2), (1, 1, 3), (1, 1, 10) and (2, 0.7, 1.5) at A = 0.1 to 4', () => {
    rel(rappAmplitude(0.1, 1, 1, 1), 0.09950371902099892);
    rel(rappAmplitude(0.25, 1, 1, 1), 0.24253562503633297);
    rel(rappAmplitude(0.5, 1, 1, 1), 0.4472135954999579);
    rel(rappAmplitude(1, 1, 1, 1), 0.7071067811865476);
    rel(rappAmplitude(2, 1, 1, 1), 0.8944271909999159);
    rel(rappAmplitude(4, 1, 1, 1), 0.9701425001453319);
    rel(rappAmplitude(0.1, 1, 1, 2), 0.09999750015623828);
    rel(rappAmplitude(0.25, 1, 1, 2), 0.2497564536807418);
    rel(rappAmplitude(0.5, 1, 1, 2), 0.4924790605054523);
    rel(rappAmplitude(1, 1, 1, 2), 0.8408964152537145);
    rel(rappAmplitude(2, 1, 1, 2), 0.9849581210109046);
    rel(rappAmplitude(4, 1, 1, 2), 0.9990258147229673);
    rel(rappAmplitude(0.1, 1, 1, 3), 0.09999998333334306);
    rel(rappAmplitude(0.25, 1, 1, 3), 0.24998982892242694);
    rel(rappAmplitude(0.5, 1, 1, 3), 0.4987096523225876);
    rel(rappAmplitude(1, 1, 1, 3), 0.8908987181403393);
    rel(rappAmplitude(2, 1, 1, 3), 0.9974193046451753);
    rel(rappAmplitude(4, 1, 1, 3), 0.9999593156897078);
    rel(rappAmplitude(0.1, 1, 1, 10), 0.1);
    rel(rappAmplitude(0.25, 1, 1, 10), 0.24999999999998862);
    rel(rappAmplitude(0.5, 1, 1, 10), 0.499999976158154);
    rel(rappAmplitude(1, 1, 1, 10), 0.9659363289248456);
    rel(rappAmplitude(2, 1, 1, 10), 0.999999952316308);
    rel(rappAmplitude(4, 1, 1, 10), 0.9999999999999545);
    rel(rappAmplitude(0.1, 2, 0.7, 1.5), 0.1984688394653954);
    rel(rappAmplitude(0.25, 2, 0.7, 1.5), 0.4508022690350826);
    rel(rappAmplitude(0.5, 2, 0.7, 1.5), 0.6344626134271095);
    rel(rappAmplitude(1, 2, 0.7, 1.5), 0.690272578552454);
    rel(rappAmplitude(2, 2, 0.7, 1.5), 0.6987539286317375);
    rel(rappAmplitude(4, 2, 0.7, 1.5), 0.6998437546720828);
  });

  it('rappAmplitude: smoothness 200 approaches the envelope limiter of eq. (15)', () => {
    rel(rappAmplitude(3, 1, 1, 200), 1, 1e-10);
    rel(rappAmplitude(0.5, 1, 1, 200), 0.5, 1e-10);
    rel(rappAmplitude(0.9, 1, 1, 200), 0.9, 1e-10);
    rel(rappAmplitude(1.1, 1, 1, 200), 1, 1e-10);
  });
});

describe('rftk parameters against the paper parameters', () => {
  it('envelopeResponse: gain and Psat map to aA = 10^(G/20), bA = (aA / (2 A0))^2, A0 = sqrt(10^(Psat/10)), phase through aP = 1.04 bA, bP = bA', () => {
    {
      const a = Math.sqrt(10 ** (-40 / 10));
      const s = envelopeResponse(saleh(0, 0), a);
      expect(10 * Math.log10(s.amplitude ** 2)).toBeCloseTo(-40.00021714452666, 9);
      expect(s.phase).toBeCloseTo(0.000025999350016249596, 11);
      expect(10 * Math.log10(envelopeResponse(rapp(0, 0, 2), a).amplitude ** 2)).toBeCloseTo(-40.000000021714726, 9);
      expect(10 * Math.log10(envelopeResponse(rapp(0, 0, 3), a).amplitude ** 2)).toBeCloseTo(-40.00000000000145, 9);
    }
    {
      const a = Math.sqrt(10 ** (-20 / 10));
      const s = envelopeResponse(saleh(0, 0), a);
      expect(10 * Math.log10(s.amplitude ** 2)).toBeCloseTo(-20.021687625844397, 9);
      expect(s.phase).toBeCloseTo(0.0025935162094763093, 11);
      expect(10 * Math.log10(envelopeResponse(rapp(0, 0, 2), a).amplitude ** 2)).toBeCloseTo(-20.000217136384315, 9);
      expect(10 * Math.log10(envelopeResponse(rapp(0, 0, 3), a).amplitude ** 2)).toBeCloseTo(-20.00000144764755, 9);
    }
    {
      const a = Math.sqrt(10 ** (-10 / 10));
      const s = envelopeResponse(saleh(0, 0), a);
      expect(10 * Math.log10(s.amplitude ** 2)).toBeCloseTo(-10.214477307835462, 9);
      expect(s.phase).toBeCloseTo(0.025365853658536584, 11);
      expect(10 * Math.log10(envelopeResponse(rapp(0, 0, 2), a).amplitude ** 2)).toBeCloseTo(-10.021606868913214, 9);
      expect(10 * Math.log10(envelopeResponse(rapp(0, 0, 3), a).amplitude ** 2)).toBeCloseTo(-10.001446924931061, 9);
    }
    {
      const a = Math.sqrt(10 ** (0 / 10));
      const s = envelopeResponse(saleh(0, 0), a);
      expect(10 * Math.log10(s.amplitude ** 2)).toBeCloseTo(-1.9382002601611283, 9);
      expect(s.phase).toBeCloseTo(0.208, 11);
      expect(10 * Math.log10(envelopeResponse(rapp(0, 0, 2), a).amplitude ** 2)).toBeCloseTo(-1.505149978319906, 9);
      expect(10 * Math.log10(envelopeResponse(rapp(0, 0, 3), a).amplitude ** 2)).toBeCloseTo(-1.0034333188799374, 9);
    }
    {
      const a = Math.sqrt(10 ** (10 / 10));
      const s = envelopeResponse(saleh(0, 0), a);
      expect(10 * Math.log10(s.amplitude ** 2)).toBeCloseTo(-0.8813608870055127, 9);
      expect(s.phase).toBeCloseTo(0.7428571428571429, 11);
      expect(10 * Math.log10(envelopeResponse(rapp(0, 0, 2), a).amplitude ** 2)).toBeCloseTo(-0.02160686891321287, 9);
      expect(10 * Math.log10(envelopeResponse(rapp(0, 0, 3), a).amplitude ** 2)).toBeCloseTo(-0.0014469249310621356, 9);
    }
    {
      const a = Math.sqrt(10 ** (-40 / 10));
      const s = envelopeResponse(saleh(20, 30), a);
      expect(10 * Math.log10(s.amplitude ** 2)).toBeCloseTo(-20.000021714696953, 9);
      expect(s.phase).toBeCloseTo(0.00000259999350001625, 11);
      expect(10 * Math.log10(envelopeResponse(rapp(20, 30, 2), a).amplitude ** 2)).toBeCloseTo(-20.000000000217145, 9);
      expect(10 * Math.log10(envelopeResponse(rapp(20, 30, 3), a).amplitude ** 2)).toBeCloseTo(-20, 9);
    }
    {
      const a = Math.sqrt(10 ** (-20 / 10));
      const s = envelopeResponse(saleh(20, 30), a);
      expect(10 * Math.log10(s.amplitude ** 2)).toBeCloseTo(-0.0021712010206955974, 9);
      expect(s.phase).toBeCloseTo(0.0002599350162459385, 11);
      expect(10 * Math.log10(envelopeResponse(rapp(20, 30, 2), a).amplitude ** 2)).toBeCloseTo(-0.000002171471323780778, 9);
      expect(10 * Math.log10(envelopeResponse(rapp(20, 30, 3), a).amplitude ** 2)).toBeCloseTo(-1.4476482722870152e-9, 9);
    }
    {
      const a = Math.sqrt(10 ** (-10 / 10));
      const s = envelopeResponse(saleh(20, 30), a);
      expect(10 * Math.log10(s.amplitude ** 2)).toBeCloseTo(9.978312374155601, 9);
      expect(s.phase).toBeCloseTo(0.0025935162094763093, 11);
      expect(10 * Math.log10(envelopeResponse(rapp(20, 30, 2), a).amplitude ** 2)).toBeCloseTo(9.999782863615687, 9);
      expect(10 * Math.log10(envelopeResponse(rapp(20, 30, 3), a).amplitude ** 2)).toBeCloseTo(9.999998552352451, 9);
    }
    {
      const a = Math.sqrt(10 ** (0 / 10));
      const s = envelopeResponse(saleh(20, 30), a);
      expect(10 * Math.log10(s.amplitude ** 2)).toBeCloseTo(19.785522692164538, 9);
      expect(s.phase).toBeCloseTo(0.025365853658536584, 11);
      expect(10 * Math.log10(envelopeResponse(rapp(20, 30, 2), a).amplitude ** 2)).toBeCloseTo(19.978393131086786, 9);
      expect(10 * Math.log10(envelopeResponse(rapp(20, 30, 3), a).amplitude ** 2)).toBeCloseTo(19.998553075068937, 9);
    }
    {
      const a = Math.sqrt(10 ** (10 / 10));
      const s = envelopeResponse(saleh(20, 30), a);
      expect(10 * Math.log10(s.amplitude ** 2)).toBeCloseTo(28.06179973983887, 9);
      expect(s.phase).toBeCloseTo(0.208, 11);
      expect(10 * Math.log10(envelopeResponse(rapp(20, 30, 2), a).amplitude ** 2)).toBeCloseTo(28.494850021680094, 9);
      expect(10 * Math.log10(envelopeResponse(rapp(20, 30, 3), a).amplitude ** 2)).toBeCloseTo(28.99656668112006, 9);
    }
    {
      const a = Math.sqrt(10 ** (-40 / 10));
      const s = envelopeResponse(saleh(-3, 10), a);
      expect(10 * Math.log10(s.amplitude ** 2)).toBeCloseTo(-43.00001088313568, 9);
      expect(s.phase).toBeCloseTo(0.0000013030851747067733, 11);
      expect(10 * Math.log10(envelopeResponse(rapp(-3, 10, 2), a).amplitude ** 2)).toBeCloseTo(-43.00000000005455, 9);
      expect(10 * Math.log10(envelopeResponse(rapp(-3, 10, 3), a).amplitude ** 2)).toBeCloseTo(-43, 9);
    }
    {
      const a = Math.sqrt(10 ** (-20 / 10));
      const s = envelopeResponse(saleh(-3, 10), a);
      expect(10 * Math.log10(s.amplitude ** 2)).toBeCloseTo(-23.001088246074367, 9);
      expect(s.phase).toBeCloseTo(0.00013029235552678347, 11);
      expect(10 * Math.log10(envelopeResponse(rapp(-3, 10, 2), a).amplitude ** 2)).toBeCloseTo(-23.00000054544914, 9);
      expect(10 * Math.log10(envelopeResponse(rapp(-3, 10, 3), a).amplitude ** 2)).toBeCloseTo(-23.000000000182247, 9);
    }
    {
      const a = Math.sqrt(10 ** (-10 / 10));
      const s = envelopeResponse(saleh(-3, 10), a);
      expect(10 * Math.log10(s.amplitude ** 2)).toBeCloseTo(-13.010876330073039, 9);
      expect(s.phase).toBeCloseTo(0.0013014561244441643, 11);
      expect(10 * Math.log10(envelopeResponse(rapp(-3, 10, 2), a).amplitude ** 2)).toBeCloseTo(-13.000054544235777, 9);
      expect(10 * Math.log10(envelopeResponse(rapp(-3, 10, 3), a).amplitude ** 2)).toBeCloseTo(-13.000000182248108, 9);
    }
    {
      const a = Math.sqrt(10 ** (0 / 10));
      const s = envelopeResponse(saleh(-3, 10), a);
      expect(10 * Math.log10(s.amplitude ** 2)).toBeCloseTo(-3.1081552557369947, 9);
      expect(s.phase).toBeCloseTo(0.012869615894607483, 11);
      expect(10 * Math.log10(envelopeResponse(rapp(-3, 10, 2), a).amplitude ** 2)).toBeCloseTo(-3.0054476529998064, 9);
      expect(10 * Math.log10(envelopeResponse(rapp(-3, 10, 3), a).amplitude ** 2)).toBeCloseTo(-3.000182236648947, 9);
    }
    {
      const a = Math.sqrt(10 ** (10 / 10));
      const s = envelopeResponse(saleh(-3, 10), a);
      expect(10 * Math.log10(s.amplitude ** 2)).toBeCloseTo(5.974658257681126, 9);
      expect(s.phase).toBeCloseTo(0.11579938712132339, 11);
      expect(10 * Math.log10(envelopeResponse(rapp(-3, 10, 2), a).amplitude ** 2)).toBeCloseTo(6.513386031456522, 9);
      expect(10 * Math.log10(envelopeResponse(rapp(-3, 10, 3), a).amplitude ** 2)).toBeCloseTo(6.828343526582566, 9);
    }
  });

  it('envelopeResponse: the Saleh peak amplitude equals the saturation amplitude, aA / (2 sqrt(bA)) = A0, for three gain and Psat pairs', () => {
    rel(envelopeResponse(saleh(0, 0), 1 / Math.sqrt(0.25)).amplitude, 1, 1e-9);
    rel(envelopeResponse(saleh(20, 30), 1 / Math.sqrt(0.025)).amplitude, 31.622776601683793, 1e-9);
    rel(envelopeResponse(saleh(-3, 10), 1 / Math.sqrt(0.012529680840681807)).amplitude, 3.162277660168379, 1e-9);
  });
});

describe('amplifier dependent functions against root-found curve characteristics (gain 30 dB, Psat 40 dBm)', () => {
  const S = saleh(30, 40);
  const R = rapp(30, 40, 2);
  it('p1dbBelowPsatDb: root-found 1 dB compression gaps are 4.1151 dB (Saleh) and 6.8683, 2.1646, 1.0069, 0.3302 dB (Rapp s = 1, 2, 3, 5)', () => {
    rel(p1dbBelowPsatDb('saleh'), 4.115144895103403, 1e-10);
    rel(p1dbBelowPsatDb('rapp', 1), 6.868253243801155, 1e-10);
    rel(p1dbBelowPsatDb('rapp', 2), 2.1646171666812415, 1e-10);
    rel(p1dbBelowPsatDb('rapp', 3), 1.0068747997610015, 1e-10);
    rel(p1dbBelowPsatDb('rapp', 5), 0.3301770772535394, 1e-10);
  });

  it('p1dbDbm: output P1dB of the 30 dB, 40 dBm models is 35.884855 dBm (Saleh) and 37.835383 dBm (Rapp s = 2)', () => {
    rel(p1dbDbm(S), 35.884855104896594, 1e-10);
    rel(p1dbDbm(R), 37.83538283331876, 1e-10);
  });

  it('rappSmoothnessForGap: P1dB gaps of 3 dB and 1.5 dB need smoothness 1.660069 and 2.442468', () => {
    rel(rappSmoothnessForGap(3), 1.660069315149623, 1e-9);
    rel(rappSmoothnessForGap(1.5), 2.4424684688401133, 1e-9);
  });

  it('compressionDb: small-signal gain minus actual gain at -40, -20, -10, -5 and 0 dBm input', () => {
    expect(compressionDb(S, -40)).toBeCloseTo(0.00002171469695180271, 9);
    expect(compressionDb(R, -40)).toBeCloseTo(2.1714724094076854e-10, 9);
    expect(compressionDb(S, -20)).toBeCloseTo(0.0021712010206955974, 9);
    expect(compressionDb(R, -20)).toBeCloseTo(0.000002171471323780778, 9);
    expect(compressionDb(S, -10)).toBeCloseTo(0.02168762584439832, 9);
    expect(compressionDb(R, -10)).toBeCloseTo(0.0002171363843133482, 9);
    expect(compressionDb(S, -5)).toBeCloseTo(0.06839797500570534, 9);
    expect(compressionDb(R, -5)).toBeCloseTo(0.0021703873965932033, 9);
    expect(compressionDb(S, 0)).toBeCloseTo(0.21447730783546207, 9);
    expect(compressionDb(R, 0)).toBeCloseTo(0.02160686891321287, 9);
  });

  it('outputPowerDbm: 10 log10 of the squared eq. (11) and (14) amplitude at -40, -20, -10, -5 and 0 dBm input', () => {
    expect(outputPowerDbm(S, -40)).toBeCloseTo(-10.000021714696953, 9);
    expect(outputPowerDbm(R, -40)).toBeCloseTo(-10.000000000217147, 9);
    expect(outputPowerDbm(S, -20)).toBeCloseTo(9.997828798979304, 9);
    expect(outputPowerDbm(R, -20)).toBeCloseTo(9.999997828528675, 9);
    expect(outputPowerDbm(S, -10)).toBeCloseTo(19.978312374155603, 9);
    expect(outputPowerDbm(R, -10)).toBeCloseTo(19.999782863615685, 9);
    expect(outputPowerDbm(S, -5)).toBeCloseTo(24.931602024994294, 9);
    expect(outputPowerDbm(R, -5)).toBeCloseTo(24.997829612603407, 9);
    expect(outputPowerDbm(S, 0)).toBeCloseTo(29.785522692164538, 9);
    expect(outputPowerDbm(R, 0)).toBeCloseTo(29.978393131086786, 9);
  });

  it('outputBackoffFromSaturationDb: Psat - Pout, eq. (16) with P0 = Psat, at -40 to 0 dBm input', () => {
    expect(outputBackoffFromSaturationDb(S, -40)).toBeCloseTo(50.00002171469695, 9);
    expect(outputBackoffFromSaturationDb(R, -40)).toBeCloseTo(50.00000000021715, 9);
    expect(outputBackoffFromSaturationDb(S, -20)).toBeCloseTo(30.002171201020698, 9);
    expect(outputBackoffFromSaturationDb(R, -20)).toBeCloseTo(30.000002171471323, 9);
    expect(outputBackoffFromSaturationDb(S, -10)).toBeCloseTo(20.021687625844397, 9);
    expect(outputBackoffFromSaturationDb(R, -10)).toBeCloseTo(20.000217136384315, 9);
    expect(outputBackoffFromSaturationDb(S, -5)).toBeCloseTo(15.068397975005706, 9);
    expect(outputBackoffFromSaturationDb(R, -5)).toBeCloseTo(15.002170387396593, 9);
    expect(outputBackoffFromSaturationDb(S, 0)).toBeCloseTo(10.214477307835462, 9);
    expect(outputBackoffFromSaturationDb(R, 0)).toBeCloseTo(10.021606868913214, 9);
  });

  it('outputBackoffFromP1dbDb: root-found P1dB minus Pout at -40 to 0 dBm input', () => {
    expect(outputBackoffFromP1dbDb(S, -40)).toBeCloseTo(45.88487681959355, 9);
    expect(outputBackoffFromP1dbDb(R, -40)).toBeCloseTo(47.8353828335359, 9);
    expect(outputBackoffFromP1dbDb(S, -20)).toBeCloseTo(25.887026305917292, 9);
    expect(outputBackoffFromP1dbDb(R, -20)).toBeCloseTo(27.835385004790083, 9);
    expect(outputBackoffFromP1dbDb(S, -10)).toBeCloseTo(15.906542730740995, 9);
    expect(outputBackoffFromP1dbDb(R, -10)).toBeCloseTo(17.835599969703072, 9);
    expect(outputBackoffFromP1dbDb(S, -5)).toBeCloseTo(10.953253079902302, 9);
    expect(outputBackoffFromP1dbDb(R, -5)).toBeCloseTo(12.837553220715352, 9);
    expect(outputBackoffFromP1dbDb(S, 0)).toBeCloseTo(6.09933241273206, 9);
    expect(outputBackoffFromP1dbDb(R, 0)).toBeCloseTo(7.856989702231972, 9);
  });

  it('salehSaturationInputDbm and linearInterceptInputDbm: peak input found as the root of dA/dr, and Psat - G', () => {
    expect(salehSaturationInputDbm(S)).toBeCloseTo(16.020599913279625, 9);
    expect(linearInterceptInputDbm(S)).toBeCloseTo(10, 12);
    expect(linearInterceptInputDbm(R)).toBeCloseTo(10, 12);
  });

  it('inputBackoffFromSaturationDb and inputBackoffFromLinearInterceptDb: reference input minus drive at -40 to 0 dBm', () => {
    expect(inputBackoffFromSaturationDb(S, -40)).toBeCloseTo(56.020599913279625, 9);
    expect(inputBackoffFromLinearInterceptDb(S, -40)).toBeCloseTo(50, 9);
    expect(inputBackoffFromLinearInterceptDb(R, -40)).toBeCloseTo(50, 9);
    expect(inputBackoffFromSaturationDb(S, -20)).toBeCloseTo(36.020599913279625, 9);
    expect(inputBackoffFromLinearInterceptDb(S, -20)).toBeCloseTo(30, 9);
    expect(inputBackoffFromLinearInterceptDb(R, -20)).toBeCloseTo(30, 9);
    expect(inputBackoffFromSaturationDb(S, -10)).toBeCloseTo(26.020599913279625, 9);
    expect(inputBackoffFromLinearInterceptDb(S, -10)).toBeCloseTo(20, 9);
    expect(inputBackoffFromLinearInterceptDb(R, -10)).toBeCloseTo(20, 9);
    expect(inputBackoffFromSaturationDb(S, -5)).toBeCloseTo(21.020599913279625, 9);
    expect(inputBackoffFromLinearInterceptDb(S, -5)).toBeCloseTo(15, 9);
    expect(inputBackoffFromLinearInterceptDb(R, -5)).toBeCloseTo(15, 9);
    expect(inputBackoffFromSaturationDb(S, 0)).toBeCloseTo(16.020599913279625, 9);
    expect(inputBackoffFromLinearInterceptDb(S, 0)).toBeCloseTo(10, 9);
    expect(inputBackoffFromLinearInterceptDb(R, 0)).toBeCloseTo(10, 9);
  });

  it('inputForOutputDbm and inputForOutputBackoffFromSaturationDb: root-found input for outputs 0, 10, 20, 30 and 38 dBm', () => {
    expect(inputForOutputDbm(S, 0)).toBeCloseTo(-29.999782844615574, 8);
    expect(inputForOutputDbm(R, 0)).toBeCloseTo(-29.999999978285278, 8);
    expect(inputForOutputBackoffFromSaturationDb(S, 40)).toBeCloseTo(-29.999782844615574, 8);
    expect(inputForOutputBackoffFromSaturationDb(R, 40)).toBeCloseTo(-29.999999978285278, 8);
    expect(inputForOutputDbm(S, 10)).toBeCloseTo(-19.997827712835644, 8);
    expect(inputForOutputDbm(R, 10)).toBeCloseTo(-19.999997828526507, 8);
    expect(inputForOutputBackoffFromSaturationDb(S, 30)).toBeCloseTo(-19.997827712835644, 8);
    expect(inputForOutputBackoffFromSaturationDb(R, 30)).toBeCloseTo(-19.999997828526507, 8);
    expect(inputForOutputDbm(S, 20)).toBeCloseTo(-9.978203390309046, 8);
    expect(inputForOutputDbm(R, 20)).toBeCloseTo(-9.999782841900963, 8);
    expect(inputForOutputBackoffFromSaturationDb(S, 20)).toBeCloseTo(-9.978203390309046, 8);
    expect(inputForOutputBackoffFromSaturationDb(R, 20)).toBeCloseTo(-9.999782841900963, 8);
    expect(inputForOutputDbm(S, 30)).toBeCloseTo(0.22577465565975977, 8);
    expect(inputForOutputDbm(R, 30)).toBeCloseTo(0.021824027012250422, 8);
    expect(inputForOutputBackoffFromSaturationDb(S, 10)).toBeCloseTo(0.22577465565975977, 8);
    expect(inputForOutputBackoffFromSaturationDb(R, 10)).toBeCloseTo(0.021824027012250422, 8);
    expect(inputForOutputDbm(S, 38)).toBeCloseTo(9.897640739547706, 8);
    expect(inputForOutputDbm(R, 38)).toBeCloseTo(9.102404152709543, 8);
    expect(inputForOutputBackoffFromSaturationDb(S, 2)).toBeCloseTo(9.897640739547706, 8);
    expect(inputForOutputBackoffFromSaturationDb(R, 2)).toBeCloseTo(9.102404152709543, 8);
  });

  it('inputBackoffFromSaturationForOutputBackoffDb and inputBackoffFromLinearInterceptForOutputBackoffDb: reference input minus the root-found input', () => {
    expect(inputBackoffFromSaturationForOutputBackoffDb(S, 40)).toBeCloseTo(46.0203827578952, 8);
    expect(inputBackoffFromLinearInterceptForOutputBackoffDb(S, 40)).toBeCloseTo(39.999782844615574, 8);
    expect(inputBackoffFromLinearInterceptForOutputBackoffDb(R, 40)).toBeCloseTo(39.999999978285274, 8);
    expect(inputBackoffFromSaturationForOutputBackoffDb(S, 30)).toBeCloseTo(36.01842762611527, 8);
    expect(inputBackoffFromLinearInterceptForOutputBackoffDb(S, 30)).toBeCloseTo(29.997827712835644, 8);
    expect(inputBackoffFromLinearInterceptForOutputBackoffDb(R, 30)).toBeCloseTo(29.999997828526507, 8);
    expect(inputBackoffFromSaturationForOutputBackoffDb(S, 20)).toBeCloseTo(25.998803303588673, 8);
    expect(inputBackoffFromLinearInterceptForOutputBackoffDb(S, 20)).toBeCloseTo(19.978203390309048, 8);
    expect(inputBackoffFromLinearInterceptForOutputBackoffDb(R, 20)).toBeCloseTo(19.999782841900963, 8);
    expect(inputBackoffFromSaturationForOutputBackoffDb(S, 10)).toBeCloseTo(15.794825257619864, 8);
    expect(inputBackoffFromLinearInterceptForOutputBackoffDb(S, 10)).toBeCloseTo(9.77422534434024, 8);
    expect(inputBackoffFromLinearInterceptForOutputBackoffDb(R, 10)).toBeCloseTo(9.97817597298775, 8);
    expect(inputBackoffFromSaturationForOutputBackoffDb(S, 2)).toBeCloseTo(6.122959173731919, 8);
    expect(inputBackoffFromLinearInterceptForOutputBackoffDb(S, 2)).toBeCloseTo(0.10235926045229427, 8);
    expect(inputBackoffFromLinearInterceptForOutputBackoffDb(R, 2)).toBeCloseTo(0.8975958472904573, 8);
  });
});
