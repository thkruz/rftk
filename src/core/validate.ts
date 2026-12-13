/** Input validation helpers. rftk never clamps inputs to a validated domain: it throws RangeError instead. */

export class RftkDomainError extends RangeError {
  override name = 'RftkDomainError';
}

export function requireFinite(name: string, value: number): void {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new RftkDomainError(`${name} must be a finite number, got ${value}`);
  }
}

export function requireRange(name: string, value: number, min: number, max: number, unit: string): void {
  requireFinite(name, value);
  if (value < min || value > max) {
    throw new RftkDomainError(`${name} = ${value} ${unit} is outside the supported domain [${min}, ${max}] ${unit}`);
  }
}

export function requirePositive(name: string, value: number, unit: string): void {
  requireFinite(name, value);
  if (!(value > 0)) throw new RftkDomainError(`${name} = ${value} ${unit} must be > 0`);
}

export function requireNonNegative(name: string, value: number, unit: string): void {
  requireFinite(name, value);
  if (!(value >= 0)) throw new RftkDomainError(`${name} = ${value} ${unit} must be >= 0`);
}
