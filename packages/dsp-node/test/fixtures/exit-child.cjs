// Child process for exit.test.ts: loads the raw addon, streams frames through a pipeline and lets the process end on its own.
// argv: addon path, mode (drained | undisposed | pending-async | disposed).
const addon = require(process.argv[2]);
const mode = process.argv[3];
const frameBytes = 4 * 400000;
const p = new addon.NativePipeline({
  format: 'cs16',
  sampleRateHz: 8e6,
  mixHz: 0,
  taps: [1],
  decimation: 1,
  fftSize: 256,
  window: 'hann',
  averages: 1,
  blockSamples: 65536,
});
const frame = Buffer.alloc(frameBytes, 7);
let spectra = 0;
for (let i = 0; i < 40; i++) {
  p.process(frame, BigInt(i) * 400000n);
  if (mode !== 'undisposed' || i % 2 === 0) spectra += p.drain().length;
}
addon.convert('cs16', frame.subarray(0, 4096));
p.segments();
p.counters();
p.endReport();
p.decimated();
if (mode === 'pending-async') {
  // Leave the promise unawaited; the process must still end cleanly once the pool work completes.
  p.processAsync(frame, 40n * 400000n).then(() => {});
}
if (mode === 'disposed') p.dispose();
console.log(JSON.stringify({ mode, spectra }));
