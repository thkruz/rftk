# HackRF One receive-only guard: mutation record

Scope: `src/hackrf-webusb.ts`, tests in `test/hackrf-webusb.test.ts`, `test/hackrf-receive-only.test.ts` and `test/hackrf-survivors.test.ts`, all against the scriptable fake USB device in `test/hackrf-fake.ts` (no hardware, no device API reachable).

## Hand-seeded mutations

Each was applied alone to a copy of the package outside the worktree (the package copied, sibling packages and node_modules linked) and the three HackRF test files run against it (the other test files do not import this source). 109 mutations: H1 to H52 (the earlier set, re-expressed on the current code), Q1 to Q5 and PC1 to PC5 (the second review's extra mutations: Q4 is a WAIT mode accepted as idle, PC1 to PC5 are the setters sending while start is in progress and `running` set at claim), and N1 to N47 (new in this round: the option value and its bit layout, the option-clear before the first OFF and its API threshold, the antenna-off after each mode confirmation at attach and at exit, the exit statuses, the control-transfer timeouts, the API and board refusals, the setter revert, the exit read-back not rewriting the attach outcome, counter failures at stop). Result of the last full run: 104 killed, 5 equivalent (H2, N41, N42, PC5, N44), 0 alive. First run of this round: H4, N15, N23 and N24 survived and were killed by tests added afterwards (request 24 with no data; an old-firmware exit with an unreadable mode; no timer left after a finished transfer; a mode read-back that hangs at exit).

| Id | Mutation | Result | Failing tests |
|---|---|---|---|
| H1 | allow mode transmit: drop the mode value check | killed | 2 |
| H2 | mode check as value > MODE_RECEIVE | equivalent (proof below) | 0 |
| H3 | drop the amp value check | killed | 1 |
| H4 | add request 24 to the OUT allow-list | killed | 1 |
| H5 | OUT allow-list default returns instead of throwing | killed | 3 |
| H6 | IN allow-list default returns instead of throwing | killed | 2 |
| H7 | add request 21 (TX VGA gain) to the IN allow-list | killed | 2 |
| H8 | out() does not call the guard | killed | 2 |
| H9 | inn() does not call the guard | killed | 2 |
| H10 | no OFF write at attach | killed | 23 |
| H11 | antenna off written before OFF instead of after the confirmation | killed | 24 |
| H12 | idle read-back skipped, reported verified | killed | 14 |
| H13 | receive read-back skipped, reported verified | killed | 15 |
| H14 | unreadable mode reported as verified | killed | 5 |
| H15 | no timeout while waiting for the mode | killed | 0 |
| H16 | transmit seen on the way to receive is ignored | killed | 2 |
| H17 | a transmit mode accepted as the target | killed | 1 |
| H18 | no antenna off after OFF at attach | killed | 5 |
| H19 | no antenna off after receive | killed | 5 |
| H20 | a failed antenna write is not recorded as failed | killed | 2 |
| H21 | antenna power reported verified | killed | 2 |
| H22 | shutdown skips OFF | killed | 21 |
| H23 | shutdown skips antenna off | killed | 8 |
| H24 | shutdown skips the release | killed | 26 |
| H25 | read-loop error does not shut the radio down | killed | 2 |
| H26 | a failed OFF at exit is reported as commanded | killed | 4 |
| H27 | start not refused while starting | killed | 1 |
| H28 | start not refused while stopping | killed | 1 |
| H29 | cancellation check never fires | killed | 5 |
| H30 | stop does not wait for a start in progress | killed | 1 |
| H31 | stop does not cancel a start in progress | killed | 5 |
| H32 | unknown board ids accepted | killed | 8 |
| H33 | board id 5 added to the accepted list | killed | 1 |
| H34 | required serial not checked | killed | 2 |
| H35 | bias option value changed to the old RX-only value 0x30 | killed | 29 |
| H36 | bias option sent without a USB API check (attach) | killed | 5 |
| H37 | API below 1.06 not refused | killed | 2 |
| H38 | amp-off write removed | killed | 6 |
| H39 | amp failure recorded as commanded | killed | 1 |
| H40 | sample rate divider unchecked in the guard | killed | 1 |
| H41 | baseband filter list unchecked in the guard | killed | 1 |
| H42 | frequency remainder unchecked in the guard | killed | 1 |
| H43 | integer fields: upper bound dropped | killed | 1 |
| H44 | integer fields: lower bound dropped | killed | 1 |
| H45 | integer fields: fractions allowed | killed | 1 |
| H46 | data type unchecked in the guard | killed | 1 |
| H47 | LNA gain step unchecked | killed | 2 |
| H48 | VGA gain upper range unchecked | killed | 1 |
| H49 | gain value field unchecked | killed | 1 |
| H50 | configuration not selected when another is active | killed | 1 |
| H51 | antenna write value 1 allowed | killed | 1 |
| H52 | swap value and index of the filter request | killed | 77 |
| Q1 | remove chk(g) before RECEIVE | killed | 2 |
| Q2 | read-loop error leaves running=true | killed | 1 |
| Q3 | TX_START (3) not treated as transmit after RECEIVE | killed | 1 |
| Q4 | WAIT (1) accepted as idle | killed | 1 |
| Q5 | shutdown skips the antenna-off when OFF fails | killed | 2 |
| PC1 | setter gate removed: retune | killed | 1 |
| PC2 | setter gate removed: setSampleRate | killed | 1 |
| PC3 | setter gate removed: setGain | killed | 1 |
| PC4 | running set true at claim, gate removed (the draft PR 98 behaviour) | killed | 1 |
| PC5 | running set true at claim (gate kept) | equivalent (proof below) | 0 |
| N1 | option value 0x1b7 (OFF would be SET) | killed | 29 |
| N2 | option value 0x1f6 (adds a ninth-bit-ignored ... changes RX field) | killed | 29 |
| N3 | option value 0x1b2 (RX not written) | killed | 29 |
| N4 | option-clear removed at attach | killed | 11 |
| N5 | option-clear after OFF instead of before (attach) | killed | 12 |
| N6 | failed option-clear not fatal at attach | killed | 3 |
| N7 | option-clear timeout recorded as failed | killed | 1 |
| N8 | option-clear sent from USB API 1.06 (attach) | killed | 5 |
| N9 | option-clear sent from USB API 1.06 (exit) | killed | 2 |
| N10 | option API threshold 1.09 | killed | 18 |
| N11 | option API threshold 1.07 | killed | 3 |
| N12 | attach antenna-off before the OFF confirmation | killed | 4 |
| N13 | attach antenna-off before the RX confirmation (race B2) | killed | 5 |
| N14 | exit antenna-off always reported commanded | killed | 4 |
| N15 | exit antenna-off on old firmware reported unconfirmed | killed | 1 |
| N16 | exit OFF not read back | killed | 9 |
| N17 | exit OFF read-back failure counted as confirmed | killed | 3 |
| N18 | exit option-clear removed | killed | 4 |
| N19 | exit option-clear after OFF instead of before | killed | 6 |
| N20 | exit option failure recorded as commanded | killed | 2 |
| N21 | exit option on old firmware not marked unsupported | killed | 2 |
| N22 | no control transfer timeout | killed | 0 |
| N23 | timer of a finished transfer not cleared | killed | 1 |
| N24 | mode-read timeout reclassified as an unreadable mode | killed | 1 |
| N25 | release not under the timeout | killed | 1 |
| N26 | unknown USB API accepted | killed | 2 |
| N27 | USB API 1.05 accepted (boundary <=) | killed | 2 |
| N28 | USB API 1.06 refused (boundary) | killed | 3 |
| N29 | refused board still gets exit writes | killed | 8 |
| N30 | refused board flag never set | killed | 8 |
| N31 | exit does not reset modeObserved | killed | 1 |
| N32 | exit confirms OFF even when the OFF write failed | killed | 1 |
| N33 | failed retune keeps the new frequency | killed | 1 |
| N34 | failed rate change keeps the new rate | killed | 1 |
| N35 | failed gain change keeps the new gains | killed | 1 |
| N36 | exit skipped when the interface is not claimed: guard removed | killed | 1 |
| N37 | claimed flag never cleared | killed | 2 |
| N38 | failed start does not shut the radio down | killed | 21 |
| N39 | attach swallows a failed antenna-off | killed | 3 |
| N40 | option guard accepts any value | killed | 1 |
| N41 | LNA guard: negative index check dropped (equivalent, isU16 refuses it) | equivalent (proof below) | 0 |
| N42 | VGA guard: negative index check dropped (equivalent) | equivalent (proof below) | 0 |
| N43 | option write allowed on old firmware (value check kept, attach gate removed) | killed | 5 |
| N44 | running set true before the antenna-off after receive | equivalent (proof below) | 0 |
| N45 | setter gate keyed on running instead of starting | killed | 4 |
| N46 | exit read-back rewrites the attach-time OFF outcome | killed | 1 |
| N47 | counter read failure at stop not counted | killed | 1 |

### Equivalence proof, H2

H2 rewrites the mode check in `assertHackrfReceiveOnlyWrite` from `value !== 0 && value !== 1` to `value > 1`. The first statement of the function refuses any `value` that is not an integer in 0..65535, so when the mode check runs `value` is an integer and not negative. For such values `value !== 0 && value !== 1` is true exactly when `value >= 2`, which is `value > 1`. The two conditions refuse the same set.

### Equivalence proofs, N41 and N42

N41 and N42 drop `index < 0` from the LNA and VGA read checks in `assertHackrfReceiveOnlyRead`. The first statement of that function refuses any `index` that is not an integer in 0..65535 (`isU16`), so `index < 0` is never true when the gain checks run. The two conditions refuse the same set. The check stays as a second line of defence.

### Equivalence proofs, PC5 and N44

PC5 sets `running = true` when the interface is claimed, N44 sets it just before the receive read-back, both with the setter gate in place. Every reader of `running` while a start is in progress is unreachable or inert. The setters throw on `this.starting` before they look at `running`, and `starting` is set synchronously in `start()` and cleared only after `attach` has settled. `start()` itself refuses on `starting` as well. `stop()` awaits `starting` before it looks at `running`. `pollCounters` needs `countersSupported === true`, which is only set after the receive confirmation, and its timer is created after `attach`. `emit` queues events while running, and nothing emits during attach. The read loop is created after `attach`. A failed start sets `running = false` in its catch. So no behaviour differs. The mutants that remove the gate while `running` is set early (PC4) and that remove the gate alone (PC1 to PC3) are killed: the gate is what the tests pin, and it is what the draft's S2 finding asked for.

## Scoped Stryker run

Config: `research/mutation/stryker.hackrf.config.json` (mutates `src/hackrf-webusb.ts` only; the report goes to `research/mutation/out/hackrf-report.json`, which is not committed). Run through run-bounded with `pnpm exec stryker run research/mutation/stryker.hackrf.config.json`, about 5.5 minutes.

Final run (after this round's tests): 1051 mutants generated; 848 killed, 23 timed out (counted as detected), 172 survived, 7 with no test coverage, 1 runtime error (not scored). Score 871 / 1050 = 83.0 percent. Time about 7.5 minutes. The previous run, before the survivors of this round were triaged, was 844 killed, 23 timed out, 174 survived, 9 no coverage (82.6 percent); the difference is the tests for the exit read-back not rewriting the attach outcome and for failing counter reads at stop. No survivor is in the setter code except the message text of the refusal while starting, and none in the option, OFF, mode confirmation, antenna-off ordering or exit status code except the groups below.

### Triage of survivors

Not killed and not reachable: every survivor in the guard, attach, stop and exit paths is listed here by kind. Each was either killed by a test added after the first Stryker run (`test/hackrf-survivors.test.ts`) or falls in one of these groups.

1. **Message text.** Mutants that replace an error message string or template with an empty string. The refusal itself, its error class and the receive-only suffix are pinned; the wording of a diagnostic is not behaviour. The two arithmetic mutants inside the baseband-filter message (`index * 65536 - value`, `index / 65536`) are the same kind: they only change the number printed.
2. **Defence in depth in `isU16` (`true`, `< 0xffff`) and in the read guard's own integer check.** Every case after the integer check compares a field to an exact value or a closed set (values 0 and 1, request numbers, list membership, `index % 8`), and a non-integer or out-of-range number fails each of those comparisons. The integer check duplicates them, so removing or weakening it changes no accepted request. The one value that differs, 65535 for a field the list allows only at smaller numbers, is refused by the list. This is argued by case, not by a test; the integer check stays in the code as the first line of defence.
3. **`case REQ_AMP_ENABLE` falling through to the antenna case.** Both call `plain(name, 0)`; only the name in the message differs.
4. **Cancellation checks (`this.chk(g)`) that another check follows before any vendor OUT.** Between open and the first OFF write, after the amp write (only gain reads follow), after the antenna-off that follows RECEIVE (only the counters probe, a read, follows), between the option-clear and the OFF write and between the OFF write and its read-back (both writes are on the exit path's own list, and the read-back checks after every read), and in the two places inside `confirmMode`: the next check, at most one read or one poll interval later, cancels. A removed check changes how many reads happen after a stop, not any write. The checks in front of every OUT that could reprogram or start the radio are pinned by "stop at any request cancels before the next write".
5. **Counters and drain.** Mutants on the counter-poll and drain code (`draining` initial value, the drain-wait and read after drain, `counterReadFailures`, the `polling` re-entry branch in `pollCounters`, the `bytes & 1` truncation counter, the read loop's transport-failure and short-transfer counters) are the counters feature, outside the receive-only guarantee. Not triaged.
6. **Equivalent by invariant.** `gen--` for `gen++` (only inequality of the token is used); `this.starting === p` always true because a second start is refused while one is in progress; `if (this.starting)` and `if (this.running)` in the stop path (every effect behind them is already guarded by `claimed` or a null check); `loop?.` (the loop exists whenever running is true); the final `if (this.claimed)` in the stop path (claimed is false by then on every reachable path, and `shutdownQuietly` checks it too); `Date.now() >= deadline` against `>` (differs only when the clock equals the deadline to the millisecond, and the next poll then gives the same result); `resolveDone` passed as the loop's success handler (stop calls it as well).
7. **The 1 s stop wait for a pending read** (`STOP_WAIT_MS` race). In the fake, releasing the interface cancels the pending read, so the timeout never decides the outcome. A real device that does not cancel is a question for a live test.
8. **Firmware string trailing NULs** (two regex mutants) and the automatic baseband filter choice. Diagnostic and tuner arithmetic. Not triaged.
