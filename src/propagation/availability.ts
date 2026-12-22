/**
 * Exceedance probability of a rain fade, the inverse of ITU-R P.618-14 section 2.2.1.1 equation 8.
 *
 * Given a fade margin M, the percentage of an average year p for which the rain attenuation A_p exceeds M is the p that
 * solves A_p = M. Availability against rain is 100 - p. Equation 8 has no closed-form inverse, so the root is found by
 * bisection on ln p inside the method's 0.001 % to 5 % range; the forward model is `rainAttenuationP618`, unchanged.
 */
import { RftkDomainError, requireFinite } from '../core/validate';
import { P618_RAIN_PERCENT_RANGE, type RainAttenuationP618Input, rainAttenuationP618 } from './rain';

export interface RainExceedanceP618Input extends Omit<RainAttenuationP618Input, 'percent'> {
  /** Fade margin, dB: the rain attenuation whose exceedance probability is wanted. */
  marginDb: number;
}

export interface RainExceedanceP618Result {
  /** Percentage of an average year the rain attenuation exceeds the margin (outage), percent. */
  outagePercent: number;
  /** 100 - outagePercent, percent. */
  availabilityPercent: number;
}

/**
 * Percentage of an average year for which P.618-14 rain attenuation exceeds `marginDb`.
 * Defined for margins between A(5 %) and A(0.001 %), the method's percentage range; outside it the function throws
 * RftkDomainError instead of extrapolating. A path with no rain attenuation (R0.01 = 0 or h_R <= h_s) has A_p = 0 for
 * every p, so no margin above zero is exceeded in range and the function throws.
 * A margin is a probability only where A_p falls as p rises. For very deep fades (A_0.01 of about 80 dB or more) eq 8
 * has a maximum inside 0.001-5 %, so one margin matches two percentages; the function checks A_p on a 600-point
 * logarithmic grid and throws RftkDomainError for such inputs rather than pick one root. Margins within 1e-12
 * relative of A(5 %) or A(0.001 %) count as that end (round-off of the forward model).
 */
export function rainExceedanceP618(input: RainExceedanceP618Input): RainExceedanceP618Result {
  const { marginDb, ...rest } = input;
  requireFinite('marginDb', marginDb);
  const [pMin, pMax] = P618_RAIN_PERCENT_RANGE;
  const at = (percent: number): number => rainAttenuationP618({ ...rest, percent }).attenuationDb;
  const aMax = at(pMin);
  const aMin = at(pMax);
  const GRID = 600;
  let previous = aMax;
  for (let i = 1; i <= GRID; i += 1) {
    const current = at(Math.exp(Math.log(pMin) + ((Math.log(pMax) - Math.log(pMin)) * i) / GRID));
    if (!(current < previous)) {
      throw new RftkDomainError(
        'rain attenuation does not fall monotonically with p for these inputs (eq 8 has a maximum); exceedance is ambiguous',
      );
    }
    previous = current;
  }
  const slack = 1e-12;
  if (!(marginDb >= aMin * (1 - slack) && marginDb <= aMax * (1 + slack))) {
    throw new RftkDomainError(
      `marginDb = ${marginDb} dB is outside the rain attenuation range [${aMin}, ${aMax}] dB between ${pMax} % and ${pMin} %`,
    );
  }
  let lo = Math.log(pMin);
  let hi = Math.log(pMax);
  if (marginDb >= aMax) return { outagePercent: pMin, availabilityPercent: 100 - pMin };
  if (marginDb <= aMin) return { outagePercent: pMax, availabilityPercent: 100 - pMax };
  // A_p falls as p rises: A(lo) >= margin >= A(hi). 200 halvings reach the spacing of doubles.
  for (let i = 0; i < 200; i += 1) {
    const mid = 0.5 * (lo + hi);
    if (mid <= lo || mid >= hi) break;
    if (at(Math.exp(mid)) >= marginDb) lo = mid;
    else hi = mid;
  }
  const outagePercent = Math.exp(0.5 * (lo + hi));
  return { outagePercent, availabilityPercent: 100 - outagePercent };
}
