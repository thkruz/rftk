# @rftk/fec

**Tier: Experimental. Verification status: not verified.**

Forward error correction and checksums for digital receivers: any CRC up to 32 bits, Reed-Solomon codes over GF(4) to
GF(256) with erasures, and convolutional codes with a soft-decision Viterbi decoder. Pure functions and small classes over
arrays: no I/O, no device access, no runtime dependencies.

Experimental means the API may change without notice and no entry in rftk's Verified matrix refers to it. The package is
private and not part of the published `@thkruz/rftk` build.

## Use

```ts
import { CCSDS_K7_RATE_HALF, CCSDS_RS_255_223, ccsdsDualToConventional, Crc, ReedSolomon, ViterbiDecoder } from '@rftk/fec';

new Crc('CRC-32/ISO-HDLC').compute(bytes);
// Any other: Mode S / ADS-B. Zero over a whole message means that it is intact
new Crc({ width: 24, polynomial: 0xfff409, init: 0, reflectIn: false, reflectOut: false, xorOut: 0 }).compute(message);

const viterbi = new ViterbiDecoder(CCSDS_K7_RATE_HALF, { start: 'unknown' });
const bits = viterbi.push(soft); // as they become certain; finish() gives the rest

const code = new ReedSolomon(CCSDS_RS_255_223);
const fixed = code.decode(ccsdsDualToConventional(word), doubtfulIndices); // null when it cannot be repaired
```

## Conventions

- **CRC**: the parameter model and names of the [CRC RevEng catalogue](https://reveng.sourceforge.io/crc-catalogue/). Results are
  unsigned. `compute` takes bytes; `computeBits` takes single bits in the order they are sent, for messages that are not
  whole bytes, and ignores `reflectIn`.
- **Reed-Solomon**: systematic; first symbol is the highest power; check symbols last. Roots are
  `a^(rootStep (firstRoot + i))`. Shorter words are the shortened code. `decode` corrects `t` unknown errors and `e`
  erasures when `2t + e <= parity`, never changes its input, and returns null otherwise.
- **CCSDS symbols** are sent in a dual basis: use `ccsdsDualToConventional` first. Some satellites (Meteor-M LRPT) send conventional
  symbols and need no conversion.
- **Convolutional**: the newest bit is the most significant of a polynomial's K bits (171 and 133 octal for K = 7). CCSDS also
  inverts the second output: negate those soft values.
- **Soft values**: positive for 1, negative for 0, about 1 for a clean bit, 0 for an erased or punctured one. Rounded to 1/256
  and limited to +-64.

## Known limits

- With more errors than a code can correct, `decode` usually returns null, but it can return another valid codeword (about 1 in
  t! for random errors, more often as erasures use up check symbols). Use a checksum on top, or codes with many check symbols.
- No tail-biting, recursive or punctured-pattern helpers, no interleavers, no frame synchronisation, no LDPC, turbo or BCH codes.
- Speed on one desktop core (Node.js 22): the K = 7 decoder handles about 3.8 Mbit/s (codes whose outputs do
  not all use the newest and the oldest bit are slower); RS(255,223) with 10 errors takes about
  0.13 ms per word.

## Evidence

`pnpm exec vitest run --root packages/fec`. Expected values never come from this package:

| What | Compared with |
| --- | --- |
| 21 named CRCs | check values printed in the CRC RevEng catalogue |
| CRCs of random parameters, widths 1 to 32 | long division of Python integers, itself checked against `binascii` |
| Mode S CRC | a widely published DF17 message |
| Reed-Solomon check symbols, 8 codes | the Python library galois |
| Reed-Solomon decoding | the undamaged word, for every mix of errors and erasures within the limit |
| CCSDS dual basis | its definition by traces, computed with galois |
| Convolutional encoder | convolution with the taps in NumPy |
| Viterbi decisions, 6 codes | exhaustive search over all 4096 messages of a block, 9 of 72 of them blocks where the most likely message is not the one sent |
| K = 7 bit error rate at Eb/N0 3 dB | the union bound, with weights from listing the code's paths |

Vectors are in `test/vectors/cases.json`, made by `python -I reference/make_fixtures.py` (galois 0.5.1, seeded) and then
`pnpm exec biome format --write packages/fec/test/vectors/cases.json`. All comparisons are exact except the bit error rate, which must
lie between a fifth of the bound and the bound (seeded noise, 400,000 bits).

Mutation testing (`pnpm exec stryker run research/mutation/stryker.fec.config.json`, about 8 minutes) was used to find gaps in the
tests. The survivors left are loops that run one step past the end of a typed array, checks that a later check repeats, the wording of
messages, and the subtraction that keeps path metrics small, which 32-bit wrap-around makes up for in these tests.
