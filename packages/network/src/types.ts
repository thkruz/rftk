/**
 * Plain data types of an offline network-analyzer trace. No provenance, calibration or instrument fields: the
 * consuming application owns those and wraps this type.
 */
import type { Complex } from '../../../src/core/transmission-line';

export type { Complex };

/** The four S-parameter channels. `sXY` is the wave out of port X per wave into port Y (equal real reference impedance). */
export type Channel = 's11' | 's21' | 's12' | 's22';

export const CHANNELS: readonly Channel[] = ['s11', 's21', 's12', 's22'];

/** Which device port was driven (stimulated) for a channel: `s11` and `s21` drive port 1, `s12` and `s22` drive port 2. */
export type DrivenPort = 1 | 2;

/** Validity of one frequency point. An invalid point keeps its data but `sampleAt` and the bridge refuse it. */
export type PointValidity = { readonly valid: true } | { readonly valid: false; readonly reason: string };

export interface NetworkTrace {
  /** Strictly increasing, finite, non-negative, never negative zero; Hz. */
  readonly frequenciesHz: readonly number[];
  /** Real positive reference impedance of every port, ohm. */
  readonly referenceOhms: number;
  readonly portCount: 1 | 2;
  /** Explicit set of present channels, in canonical order. A channel not listed is absent: never zero-filled. */
  readonly presentChannels: readonly Channel[];
  /** One complex value per frequency for every present channel; absent channels have no key. */
  readonly channels: { readonly [C in Channel]?: readonly Complex[] };
  /** One flag per frequency. */
  readonly validity: readonly PointValidity[];
  /** Driven device port for each present channel (fixed by the S-parameter definition, kept explicit). */
  readonly orientation: { readonly [C in Channel]?: DrivenPort };
  /**
   * True when a caller stated which channels were measured. A Touchstone file read without that statement has
   * `false`: its columns may be filler (for example zeros in S12 and S22 of a forward-only instrument), so a consumer
   * should not trust reverse terms until the channels are declared.
   */
  readonly channelsDeclared: boolean;
}

/** Untrusted input to `createNetworkTrace`; every field is checked at run time. */
export interface NetworkTraceInput {
  frequenciesHz: readonly number[];
  referenceOhms: number;
  portCount: 1 | 2;
  presentChannels: readonly Channel[];
  channels: { [C in Channel]?: readonly Complex[] };
  validity?: readonly PointValidity[];
  orientation?: { [C in Channel]?: DrivenPort };
  channelsDeclared?: boolean;
}
