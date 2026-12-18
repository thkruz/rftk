# Hand-seeded mutations: round 2 safety check and no-live-path test

Each mutation was applied alone to a temporary copy of `validation/hw` and `test`, then `test/hw-tinysa.test.ts` and `test/hw-no-live-path.test.ts` were run. No hardware was involved; the copy was removed afterwards.

| Id | Mutation | Result |
| --- | --- | --- |
| G1 | `checkSafety` skips the required-key loop for `attenuationDb` (passes when attenuation is undefined or missing) | killed, 9 tests fail |
| G2 | level comparison `levelDbm > maxLevelDbm` changed to `>=` | killed, 5 tests fail |
| G3 | frequency comparison `freqHz > maxFreqHz` changed to `>=` | killed, 1 test fails |
| G4 | the finiteness check dropped (NaN and Infinity accepted) | killed, 5 tests fail |
| G5 | the child_process allow-list in `test/hw-no-live-path.test.ts` widened to include `round2.ts`, `round2-run.ts`, `tinysa.ts` | killed, 2 tests fail |

A first G5 attempt that replaced the scan with the allow-list itself survived because it made the test a tautology; that is a different change from widening the list and is not counted.
