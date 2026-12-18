# HackRF One receive-only guard: mutation record

Scope: `src/hackrf-webusb.ts`, tests in `test/hackrf-webusb.test.ts`, `test/hackrf-receive-only.test.ts` and `test/hackrf-survivors.test.ts`, all against the scriptable fake USB device in `test/hackrf-fake.ts` (no hardware, no device API reachable).

## Hand-seeded mutations

Each was applied alone to a copy of the package outside the worktree (the package copied, node_modules linked) and the whole package test suite run against it. 52 mutations; 51 killed, 1 equivalent. The first run of this set left H2, H30 and H39 alive; H30 and H39 were killed by tests added afterwards ("stop waits for the start in progress to finish before it returns" and "the amp-off request stalls"), H2 is equivalent.

| Id | Mutation | Result | Failing tests |
|---|---|---|---|
| H1 | allow mode transmit: drop the mode value check | killed | 1 |
| H2 | mode check as value > MODE_RECEIVE | equivalent (proof below) | 0 |
| H3 | drop the amp value check | killed | 1 |
| H4 | add request 24 to the OUT allow-list | killed | 3 |
| H5 | OUT allow-list default returns instead of throwing | killed | 2 |
| H6 | IN allow-list default returns instead of throwing | killed | 1 |
| H7 | add request 21 (TX VGA gain) to the IN allow-list | killed | 1 |
| H8 | out() does not call the guard | killed | 1 |
| H9 | inn() does not call the guard | killed | 1 |
| H10 | no OFF write at attach | killed | 23 |
| H11 | OFF written after antenna off instead of first | killed | 22 |
| H12 | idle read-back skipped, reported verified | killed | 8 |
| H13 | receive read-back skipped, reported verified | killed | 6 |
| H14 | unreadable mode reported as verified | killed | 1 |
| H15 | no timeout while waiting for the mode | killed | 3 |
| H16 | transmit seen on the way to receive is ignored | killed | 1 |
| H17 | a transmit mode accepted as the target | killed | 4 |
| H18 | no antenna off before receive | killed | 6 |
| H19 | no antenna off after receive | killed | 5 |
| H20 | a failed antenna write is not recorded as failed | killed | 3 |
| H21 | antenna power reported verified | killed | 2 |
| H22 | shutdown skips OFF | killed | 20 |
| H23 | shutdown skips antenna off | killed | 4 |
| H24 | shutdown skips the release | killed | 21 |
| H25 | read-loop error does not shut the radio down | killed | 2 |
| H26 | a failed OFF at exit is reported as commanded | killed | 3 |
| H27 | start not refused while starting | killed | 1 |
| H28 | start not refused while stopping | killed | 1 |
| H29 | cancellation check never fires | killed | 3 |
| H30 | stop does not wait for a start in progress | killed | 1 |
| H31 | stop does not cancel a start in progress | killed | 3 |
| H32 | unknown board ids accepted | killed | 7 |
| H33 | board id 5 added to the accepted list | killed | 1 |
| H34 | required serial not checked | killed | 2 |
| H35 | bias option value changed to the all-direction value | killed | 16 |
| H36 | bias option sent without a USB API check | killed | 2 |
| H37 | old firmware not recognised (mode read always required) | killed | 2 |
| H38 | amp-off write removed | killed | 5 |
| H39 | amp reported commanded without waiting for failure record | killed | 1 |
| H40 | sample rate divider unchecked in the guard | killed | 1 |
| H41 | baseband filter list unchecked in the guard | killed | 1 |
| H42 | frequency remainder unchecked in the guard | killed | 1 |
| H43 | integer fields: upper bound dropped | killed | 1 |
| H44 | integer fields: lower bound dropped | killed | 1 |
| H45 | integer fields: fractions allowed | killed | 1 |
| H46 | data type unchecked in the guard | killed | 1 |
| H47 | LNA gain step unchecked | killed | 1 |
| H48 | VGA gain upper range unchecked | killed | 1 |
| H49 | gain value field unchecked | killed | 1 |
| H50 | configuration not selected when another is active | killed | 1 |
| H51 | antenna write value 1 allowed | killed | 1 |
| H52 | swap value and index of the filter request | killed | 51 |

### Equivalence proof, H2

H2 rewrites the mode check in `assertHackrfReceiveOnlyWrite` from `value !== 0 && value !== 1` to `value > 1`. The first statement of the function refuses any `value` that is not an integer in 0..65535, so when the mode check runs `value` is an integer and not negative. For such values `value !== 0 && value !== 1` is true exactly when `value >= 2`, which is `value > 1`. The two conditions refuse the same set.

## Scoped Stryker run

Config: `research/mutation/stryker.hackrf.config.json` (mutates `src/hackrf-webusb.ts` only; the report goes to `research/mutation/out/hackrf-report.json`, which is not committed). Run through run-bounded with `pnpm exec stryker run research/mutation/stryker.hackrf.config.json`, about 5.5 minutes.

Final run: 940 mutants generated; 757 killed, 16 timed out (counted as detected), 158 survived, 8 with no test coverage, 1 runtime error (not scored). Score 773 / 939 = 82.3 percent. The first run on the same file scored 78.8 percent (212 survived); the difference is the tests added from the first run's survivor list.

### Triage of survivors

Not killed and not reachable: every survivor in the guard, attach, stop and exit paths is listed here by kind. Each was either killed by a test added after the first Stryker run (`test/hackrf-survivors.test.ts`) or falls in one of these groups.

1. **Message text.** Mutants that replace an error message string or template with an empty string. The refusal itself, its error class and the receive-only suffix are pinned; the wording of a diagnostic is not behaviour. The two arithmetic mutants inside the baseband-filter message (`index * 65536 - value`, `index / 65536`) are the same kind: they only change the number printed.
2. **Defence in depth in `isU16` (`true`, `< 0xffff`) and in the read guard's own integer check.** Every case after the integer check compares a field to an exact value or a closed set (values 0 and 1, request numbers, list membership, `index % 8`), and a non-integer or out-of-range number fails each of those comparisons. The integer check duplicates them, so removing or weakening it changes no accepted request. The one value that differs, 65535 for a field the list allows only at smaller numbers, is refused by the list. This is argued by case, not by a test; the integer check stays in the code as the first line of defence.
3. **`case REQ_AMP_ENABLE` falling through to the antenna case.** Both call `plain(name, 0)`; only the name in the message differs.
4. **Cancellation checks (`this.chk(g)`) that another check follows before any vendor OUT.** Between open and the first OFF write, after the amp write (only gain reads follow), after the antenna-off that follows RECEIVE (the mode read that follows checks first), and in the two places inside `confirmMode`: the next check, at most one read or one poll interval later, cancels. A removed check changes how many reads happen after a stop, not any write. The checks in front of every OUT that could reprogram or start the radio are pinned by "stop at any request cancels before the next write".
5. **Counters and drain.** Mutants on the counter-poll and drain code (`draining` initial value, the drain-wait and read after drain, `counterReadFailures`, the `polling` re-entry branch in `pollCounters`, the `bytes & 1` truncation counter) are the counters feature, outside the receive-only guarantee. Not triaged.
6. **Equivalent by invariant.** `gen--` for `gen++` (only inequality of the token is used); `this.starting === p` always true because a second start is refused while one is in progress; `if (this.starting)` and `if (this.running)` in the stop path (every effect behind them is already guarded by `claimed` or a null check); `loop?.` (the loop exists whenever running is true); the final `if (this.claimed)` in the stop path (claimed is false by then on every reachable path, and `shutdownQuietly` checks it too); `Date.now() >= deadline` against `>` (differs only when the clock equals the deadline to the millisecond, and the next poll then gives the same result); `resolveDone` passed as the loop's success handler (stop calls it as well).
7. **The 1 s stop wait for a pending read** (`STOP_WAIT_MS` race). In the fake, releasing the interface cancels the pending read, so the timeout never decides the outcome. A real device that does not cancel is a question for a live test.
8. **Firmware string trailing NULs** (two regex mutants) and the automatic baseband filter choice. Diagnostic and tuner arithmetic. Not triaged.
