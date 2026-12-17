# @rftk/rf-env

**Tier: Experimental. Verification status: not verified.**

Contracts for a composable RF environment: receiver sources, calibration and level reference, sample continuity,
content assets, virtual transmitters, propagation, frequency reservations, composition rules and session records,
with the rules that validate and resolve them.

What Experimental means here:

- The types and rules may change without notice. Nothing outside this repository should depend on them yet.
- No entry in rftk's Verified matrix refers to this package, and nothing in it is an accuracy claim.
- It holds no signal processing. The rules are bookkeeping: geometry of reservations, lookups, verdicts.
- Blocks that implement these contracts need a reference implementation and test fixtures before production use,
  and results from unverified processing must not be treated as authoritative.

The package is private and is not part of the published `rftk` build.

Run its checks:

```bash
pnpm exec vitest run --root packages/rf-env
```
