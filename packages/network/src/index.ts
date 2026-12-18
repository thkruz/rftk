/** @rftk/network (Experimental): offline network-analyzer data. Pure data and maths; no I/O of any kind. */
export type { TwoPortSSample } from './bridge';
export { cascadeTraces, twoPortSAt } from './bridge';
export type {
  ImpedanceResult,
  InsertionLoss,
  RatioChange,
  ReflectionView,
  ReturnLossResult,
  SwrResult,
  ToneResult,
  TwoToneResult,
} from './measure';
export {
  applyMatchedTone,
  applyTwoTones,
  channelsAllZero,
  exactSampleIndex,
  insertionLoss,
  insertionLossAt,
  reflectionView,
  reflectionViewAt,
  sampleAt,
} from './measure';
export { NETWORK_TRACE_SCHEMA, parseNetworkTraceJson, serializeNetworkTrace } from './native-json';
export type { TouchstoneFormat, TouchstoneReadOptions, TouchstoneUnit, TouchstoneWriteOptions } from './touchstone';
export { readTouchstone, writeTouchstone } from './touchstone';
export {
  createNetworkTrace,
  FREQUENCY_MATCH_RELATIVE_TOLERANCE,
  frequenciesMatch,
  isNetworkTrace,
  NETWORK_MAX_POINTS,
  NETWORK_MAX_REASON_LENGTH,
  NETWORK_MAX_TEXT_BYTES,
} from './trace';
export type { Channel, Complex, DrivenPort, NetworkTrace, NetworkTraceInput, PointValidity } from './types';
export { CHANNELS } from './types';
