# RTL-SDR receive-only guard: mutation record (Phase 54c)

Scope: `src/rtlsdr-webusb.ts`, tests in `test/rtlsdr-webusb.test.ts`, all against the fake USB device (no hardware, no device API reachable).

## Hand-seeded mutations

Each was applied alone to a copy of the package outside the worktree (a temp workspace with the package copied and the
siblings linked read-only) and run against the RTL-SDR test file. H1 to H7 were run against the first version of the
change; H8 to H11 against the fixed version (51 tests).

| Id | Mutation | Result | Failing tests |
|---|---|---|---|
| H1 | remove the low-level guard call from `ctlOut` | killed | 1 |
| H2 | invert the GPO bit test in `assertReceiveOnlyWrite` | killed | 8 |
| H3 | the GPO check tests the GPD register instead | killed | 5 |
| H4 | skip the attach read and report `'off'` | killed | 4 |
| H5 | skip the off write when the bias tee is observed on | killed | 3 |
| H6 | `info` reports a constant `'off'` instead of the observed value | killed | 2 |
| H7 | let a GPO write that sets a new high bit through | killed | 1 |
| H8 | remove the wValue, wIndex and data-byte range checks from the guard | killed | 2 |
| H9 | the off write clears all bits (`writeReg(GPO, 0)` instead of `gpo & ~1`) | killed | 4 |
| H10 | a failed read-back is reported as `'verified'` and the start continues | killed | 4 |
| H11 | the tracked GPO value is not forgotten after a failed start | killed | 1 |
| S269 | Stryker survivor of the first version: update the known GPO value on every write | killed after a test was added | 6 |

## Stryker

`research/mutation/stryker.rtlsdr.config.json`, scoped to the one file, run through `run-bounded` (45 minute limit; each
run took about 3 minutes) on the final source and tests of this change:

1009 mutants: 742 killed, 24 timeout, 213 survived, 30 no coverage. Score (killed + timeout) / all = 75.9 percent.
The report artifact (`research/mutation/out/rtlsdr-report.json`, not committed) comes from this source.

Three runs were made on the fixed code. The first showed 11 survivors in the guard, the GPO tracking in `ctlOut`, the
short-write check in `ctlOut` and the bias tee check; each was killed by a test or by simplifying code whose mutants were
equivalent (the system-block range test, null checks on the tracked registers). The third run, the numbers above, has
none left in those four areas except one equivalent mutant:

| Area | Survivors on the final run |
|---|---|
| guard (`assertReceiveOnlyWrite`) | 0 |
| attach, observe and off-write (`readGpio`, `settleBiasTee`, `forceBiasTeeOff`, `resetBiasState`, `forgetGpioState`, the start and stop calls, the `info` bias fields) | 0 |
| GPO, GPOE and GPD tracking in `ctlOut` | 0 |
| short-write and status check in `ctlOut` (acknowledgement) | 0 |
| equivalent, not killable | 1: the initial value `biasSettled = false` of the field; it is reset at every start before it is read |

The other 242 survivors and no-coverage mutants (212 survived, 30 no coverage) are in code this change did not touch: the
tuner and PLL port, `info` fields for product, serial and PLL lock, USB request-type strings, the `ctlIn` failure
messages and similar. They are untriaged: not examined one by one, not claimed equivalent.
