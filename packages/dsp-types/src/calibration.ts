/** Calibration records and status (API.md 4.3). Additive to @rftk/dsp-types; the application supplies records, adapters supply identity and gain. */
import type { HardwareSettings, Hz } from './index.js';

export interface CalibrationProvenance {
  method: 'signal-generator' | 'power-meter' | 'calibrated-noise-source' | 'reference-receiver';
  /** Reference equipment, not the operator. */
  instrument: { make?: string; model?: string; serial?: string; calibrationCertificate?: string };
  /** Where dBm is defined, e.g. 'receiver input connector'. */
  referencePlane: string;
  performedUtc: string;
  expiresUtc?: string;
  /** Expanded uncertainty, k = 2, of the offset at the validity point. */
  uncertaintyDb: number;
  coverageFactor: 2;
  conditions: Record<string, number | string>;
  evidenceSha256?: string;
}

export interface CalibrationValidity {
  centerFrequencyHz: { min: Hz; max: Hz };
  sampleRateHz?: { min: Hz; max: Hz };
  /** Exact gain and tuner settings in effect during calibration; any other value revokes validity. */
  hardware: HardwareSettings;
}

/** Supplied by the application. Only `calibrated` can ever produce dBm. */
export type CalibrationInfo =
  | { state: 'uncalibrated' }
  | { state: 'nominal'; note: string }
  | { state: 'calibrated'; offsetDb: number; provenance: CalibrationProvenance; validity: CalibrationValidity };

export type CalibrationOutOfValidityReason =
  'center-frequency' | 'center-unknown' | 'sample-rate' | 'gain-changed' | 'hardware-unknown' | 'expired';

/** Carried on every output. dBm exists on an output only when the state is `applied`. */
export type CalibrationStatus =
  | { state: 'uncalibrated'; note?: string }
  | { state: 'applied'; offsetDb: number; uncertaintyDb: number; provenance: CalibrationProvenance }
  | { state: 'out-of-validity'; reason: CalibrationOutOfValidityReason };
