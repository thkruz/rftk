# RTL-SDR receive-only guard: mutation record (Phase 54c)

Scope: `src/rtlsdr-webusb.ts`, tests in `test/rtlsdr-webusb.test.ts`, all against the fake USB device (no hardware).

## Hand-seeded mutations

Each was applied alone to a copy of the package outside the worktree and run against the RTL-SDR test file.

| Id | Mutation | Result | Failing tests |
|---|---|---|---|
| H1 | remove the low-level guard call from `ctlOut` | killed | 1 |
| H2 | invert the GPO bit test in `assertReceiveOnlyWrite` | killed | 8 |
| H3 | the GPO check tests the GPD register instead | killed | 5 |
| H4 | skip the attach read and report `'off'` | killed | 4 |
| H5 | skip the off write when the bias tee is observed on | killed | 3 |
| H6 | `info` reports a constant `'off'` instead of the observed value | killed | 2 |
| H7 | let a GPO write that sets a new high bit through | killed | 1 |
| S269 | Stryker survivor: update the known GPO value on every write | killed after a test was added | 6 |

## Stryker

`research/mutation/stryker.rtlsdr.config.json`, run through `run-bounded` (45 min limit, took about 3.5 min), scoped to the one file.
Final run before the S269 test: 616 killed, 23 timeout, 221 survived, 32 no coverage (892 mutants). After the S269 test one more is killed.

Survivors in the guard (`assertReceiveOnlyWrite`), the attach path (`observeBiasTee`, `forceBiasTeeOff`, `biasTeeObserved`, the `info` bias fields) and the GPO tracking in `ctlOut`: none left. The first run had 11 there (EEPROM and block tests, message strings, error codes, read-back skip, GPO tracking); each was killed by a test.

The remaining survivors are in code this change did not touch: the tuner and PLL port, `info` fields for product, serial and PLL lock, USB request-type strings, and the short-write and failed-read messages in `ctlOut` and `ctlIn` (lines about 337 to 346 of the file). They were not triaged for equivalence and are not claimed equivalent.
