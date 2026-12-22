#!/bin/bash
# Scratch dir (build outputs and results): set IDLEBENCH_SCRATCH, default is a temp dir.
SCRATCH=${IDLEBENCH_SCRATCH:-${TMPDIR:-/tmp}/rftk-idlebench-scratch}
HERE="$(cd "$(dirname "$0")" && pwd)"
BIN=$SCRATCH/t-native/release/bench-native.exe
declare -A B=( [b1]=256,512,1024 [b2]=2048,4096 [b3]=8192,16384 [b4]=32768,65536 [b5]=131072,262144,524288,1048576 [np]=1000,3000,6000,10000,48000,100000 )
cd "$SCRATCH"
for band in b1 b2 b3 b4 b5 np; do for be in hand rustfft; do
  $BIN fft --backend $be --sizes ${B[$band]} --seconds 0.7 | tail -1 > fft/native-$band-$be.json
done; done
for fl in scalar simd; do
 M=$SCRATCH/t-w-$fl/wasm32-unknown-unknown/release/rftk_dsp.wasm
 for band in b1 b2 b3 b4 b5 np; do for be in hand rustfft; do
  node "$HERE/../wasm-fft.mjs" $M $be ${B[$band]} 0.7 fft/wasm$fl-$band-$be.json > /dev/null || echo FAIL $fl $band $be
 done; done
done
echo finished
