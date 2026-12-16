"""Builds results/tables.md from the raw JSON in results/raw and the accuracy JSON. Usage: python make-tables.py <resultsDir>"""
import json, sys, os
R = sys.argv[1]
raw = lambda f: json.load(open(os.path.join(R, 'raw', f)))
out = []
w = out.append
IMPLS = ['ts', 'wasm', 'wasm-simd']
SC = ['chain_u8', 'chain_i8', 'full', 'wf_chan', 'ch4', 'ch8']
RATES = [2.4, 8, 20]
NAME = {'ts': 'TS', 'wasm': 'WASM scalar', 'wasm-simd': 'WASM SIMD', 'native': 'Native'}

def cell(r):
    return f"{r['rtf']:.3f} / {r['procMs']['p99']:.1f} / {r['samplesLost']/1e6:.2f}M" if r['samplesLost'] else f"{r['rtf']:.3f} / {r['procMs']['p99']:.1f} / 0"

def matrix(title, rows):
    w(f'### {title}\n')
    w('Each cell: real-time factor / p99 processing latency in ms / samples lost (0 or millions). Queue depth 4, 10 s per cell.\n')
    w('| Implementation | Scenario | 2.4 MS/s | 8 MS/s | 20 MS/s |')
    w('|---|---|---|---|---|')
    for impl, rs in rows:
        for s in SC:
            cs = []
            for rt in RATES:
                m = [r for r in rs if r['scenario'] == s and abs(r['rateMsps'] - rt) < 1e-9]
                cs.append(cell(m[0]) if m else '-')
            w(f"| {NAME[impl]} | {s} | " + ' | '.join(cs) + ' |')
    w('')

b = raw('browser-matrix.json')
matrix('Brave worker (Chromium headless), COOP/COEP, dedicated Web Workers', [(i, [r['result'] for r in b['results'] if r['job']['impl'] == i and 'result' in r]) for i in IMPLS])
matrix('Node 24 worker_threads', [(i, raw(f'node-matrix-{i}.json')['results']) for i in IMPLS])
def nsc(r):
    if r['fullSpectrum']:
        return 'full' if r['channels'] == 0 else 'wf_chan'
    if r['channels'] == 1:
        return 'chain_i8' if r['signed'] else 'chain_u8'
    return 'ch%d' % r['channels']
nat = raw('native-matrix.json')['results']
for r in nat: r['scenario'] = nsc(r)
matrix('Native binary (Rust, release, no target-cpu flag)', [('native', nat)])

# kernels
def kt(rows, title):
    w(f'### {title}\n')
    w('Throughput in MS/s (complex samples per second) of one kernel call on a block of the size used at that rate. FIR63, decim M8 and spectrum4096 are the part-1 definitions.\n')
    names = ['iq_u8', 'iq_i8', 'nco_recurrence', 'nco_exact', 'fir63', 'decim_m8', 'fft4096_f32', 'fft4096_f64', 'spectrum4096']
    w('| Kernel | Impl | 2.4 | 8 | 20 | p99 latency ms at 20 |')
    w('|---|---|---|---|---|---|')
    for n in names:
        for i, k in rows:
            kk = k['kernels'].get(n)
            if not kk: continue
            w(f"| {n} | {NAME[i]} | " + ' | '.join(f"{kk[str(r) if r != 8 and r != 20 else str(int(r))]['throughputMsps']:.0f}" for r in RATES) + f" | {kk['20']['latencyMs']['p99']:.2f} |")
    w('')
bk = json.load(open(os.path.join(R, 'raw', 'browser-kernels.json')))
kt([(r['job']['impl'], r['result']) for r in bk['results'] if r['job']['type'] == 'kernels'], 'Kernel throughput, Brave worker')
nk = raw('node-kernels.json')['results']
kt([(i, nk[i]) for i in IMPLS], 'Kernel throughput, Node worker')

# overhead
def ov(o, title):
    w(f'### {title}\n')
    w('| Measure | WASM scalar | WASM SIMD |')
    w('|---|---|---|')
    a, c = o['wasm'], o['wasm-simd']
    for k, lab in [('rawNoopNs', 'raw export, no arguments (ns/call)'), ('rawArgs4Ns', 'raw export, 4 integer arguments (ns/call)'), ('jsNoopNs', 'empty JS function (ns/call)'), ('bgNoopNs', 'wasm-bindgen export, no arguments (ns/call)'), ('bgArgs4Ns', 'wasm-bindgen export, 4 arguments (ns/call)')]:
        w(f'| {lab} | {a[k]:.2f} | {c[k]:.2f} |')
    w('')
    w('IQ u8 to f32 conversion, time per call (ns) by block length:\n')
    w('| n samples | raw ptr (SIMD build) | bindgen ptr | bindgen slices (copy in and out) | TS kernel |')
    w('|---|---|---|---|---|')
    for x, y in zip(a['iqU8'], c['iqU8']):
        w(f"| {x['n']} | {y['rawPtrNs']:.0f} | {y['bgPtrNs']:.0f} | {y['bgSlicesNs']:.0f} | {y['jsKernelNs']:.0f} |")
    w('')
    w('FFT 4096 complex f32, time per call (ns):\n')
    w('| Path | WASM scalar | WASM SIMD |')
    w('|---|---|---|')
    for k, lab in [('rawPtrNs', 'raw, data already in wasm memory'), ('bgPtrNs', 'bindgen, pointer'), ('bgSliceNs', 'bindgen, slice argument'), ('tsNs', 'TS FFT (same machine)')]:
        w(f"| {lab} | {a['fft4096'][k]:.0f} | {c['fft4096'][k]:.0f} |")
    w('')
    w('Memory boundary, one block moved or touched (time per operation, ns; SIMD build):\n')
    w('| Block | copy heap to wasm | copy SharedArrayBuffer to wasm | copy wasm out | wasm to wasm copy | create a view | TS kernel on heap | TS kernel on wasm view | TS kernel on SAB |')
    w('|---|---|---|---|---|---|---|---|---|')
    for x in c['boundary']:
        w(f"| {x['kib']} KiB | {x['copyIntoWasmNs']:.0f} | {x['copySabIntoWasmNs']:.0f} | {x['copyOutOfWasmNs']:.0f} | {x['wasmToWasmNs']:.0f} | {x['viewCreateNs']:.0f} | {x['tsKernelOnHeapNs']:.0f} | {x['tsKernelOnWasmViewNs']:.0f} | {x['tsKernelOnSabNs']:.0f} |")
    w('')
    w(f"memory.grow detaches existing views: {c['growDetachesViews']}. SharedArrayBuffer available: {c['sabAvailable']}.\n")
o_b = {r['job']['impl']: r['result'] for r in bk['results'] if r['job']['type'] == 'overhead'}
ov(o_b, 'Call and boundary overhead, Brave worker')
ov(raw('node-overhead.json')['results'], 'Call and boundary overhead, Node worker')

# sweep
sw = json.load(open(os.path.join(R, 'raw', 'browser-sweep.json')))
w('### Buffer size and queue depth sweep (Brave worker, wf_chan, 6 s per cell)\n')
w('Each cell: real-time factor / p99 end-to-end latency ms / samples lost (exact, queue-full). Block size in complex samples; queue depth counts the slot being processed.\n')
w('| Impl | Rate | Block | Q2 | Q4 | Q8 |')
w('|---|---|---|---|---|---|')
for i in IMPLS:
    for rt in RATES:
        for blk in (262144, 524288, 1048576):
            cs = []
            for q in (2, 4, 8):
                m = [r['result'] for r in sw['results'] if r['job']['impl'] == i and r['job']['rate'] == rt and r['job']['block'] == blk and r['job']['queue'] == q and 'result' in r]
                cs.append((f"{m[0]['rtf']:.2f} / {m[0]['endToEndMs']['p99']:.0f} / {m[0]['samplesLost']/1e6:.2f}M" if m[0]['samplesLost'] else f"{m[0]['rtf']:.2f} / {m[0]['endToEndMs']['p99']:.0f} / 0") if m else '-')
            w(f"| {NAME[i]} | {rt} | {blk} | " + ' | '.join(cs) + ' |')
w('')

# sustained
w('### Sustained 10 minute runs (scenario wf_chan: full-bandwidth waterfall plus one selected channel, queue 4)\n')
w('| Implementation | Rate MS/s | RTF | p50 / p99 / p99.9 / max processing ms | p99 end-to-end ms | Blocks | Samples lost | 30 s window mean proc ms (first, last) |')
w('|---|---|---|---|---|---|---|---|')
def sus(label, r, rate):
    wd = r['windows']
    w(f"| {label} | {rate} | {r['rtf']:.3f} | {r['procMs']['p50']:.1f} / {r['procMs']['p99']:.1f} / {r['procMs']['p999']:.1f} / {r['procMs']['max']:.1f} | {r['endToEndMs']['p99']:.1f} | {r['blocksProcessed']} | {r['samplesLost']} | {wd[0]['meanProcMs']:.2f}, {wd[-1]['meanProcMs']:.2f} |")
sus('Native', raw('sustained-native-20.json'), 20)
sus('WASM SIMD, Brave worker', raw('sustained-browser-simd-20.json')['results'][0]['result'], 20)
sus('Native', raw('sustained-native-8.json'), 8)
sus('WASM SIMD, Brave worker', raw('sustained-browser-simd-8.json')['results'][0]['result'], 8)
sus('TS, Brave worker', raw('sustained-browser-ts-8.json')['results'][0]['result'], 8)
w('')

# accuracy
a = json.load(open(os.path.join(R, 'raw', 'accuracy.json')))
w('### Accuracy against SciPy float64\n')
w('Weak signal beside a strong one (strong tone amplitude 0.5 at bin 1000.31 of a 4096-point FFT). Largest absolute level error in dB of the weak tone where the tone is at least 6 dB above both the window leakage and the implementation floor, and the error floor (absolute difference of amplitude from the float64 reference, relative to the strong peak, bins at least 40 away from both tones).\n')
w('| Window | Impl / precision | Max level error dB | Mean error floor dBc | Max error floor dBc |')
w('|---|---|---|---|---|')
for win in ('hann', 'bh4'):
    for k, rows in a['weak'][win].items():
        ok = [abs(r['levelErrDb']) for r in rows if r['refWeakAboveLeakDb'] > 6 and r['weakAboveImplFloorDb'] > 6]
        w(f"| {win} | {k} | {max(ok) if ok else float('nan'):.4f} | {max(r['errFloorMeanDbc'] for r in rows):.0f} | {max(r['errFloorMaxDbc'] for r in rows):.0f} |")
w('')
w('Weak tone detectability (float64 reference level above the strong-tone leakage at the same bin, dB; tone offset in bins from the strong one; same for every implementation to within 0.01 dB):\n')
rows = a['weak']['bh4']['native/f32']; rh = a['weak']['hann']['native/f32']
w('| Level dBc | Offset bins | Hann above leakage dB | Blackman-Harris above leakage dB |')
w('|---|---|---|---|')
for x, y in zip(rh, rows):
    w(f"| {x['levelDbc']} | {x['offsetBins']} | {x['refWeakAboveLeakDb']:.1f} | {y['refWeakAboveLeakDb']:.1f} |")
w('')
w('Leakage: highest sidelobe level (dB relative to the tone power) beyond the main lobe for a tone at bin offset 0.25 and 0.5; published values are Hann -31.5 and Blackman-Harris 4-term -92 (Harris 1978, from memory, UNCONFIRMED).\n')
w('| Window | Impl / precision | Offset 0.25 | Offset 0.5 | On-bin far floor (offset 0) |')
w('|---|---|---|---|---|')
for win in ('hann', 'bh4'):
    for k, rr in a['leak'][win].items():
        w(f"| {win} | {k} | {rr[1]['highestSidelobeDbc']:.1f} | {rr[2]['highestSidelobeDbc']:.1f} | {rr[0]['farFloorDbc']:.1f} |")
    w(f"| {win} | float64 reference | {a['leak'][win]['native/f32'][1]['refHighestSidelobeDbc']:.1f} | {a['leak'][win]['native/f32'][2]['refHighestSidelobeDbc']:.1f} | {a['leak'][win]['native/f32'][0]['refHighestSidelobeDbc']:.1f} |")
w('')
w('Noise floor (white noise, 256 frames of 4096 bins). Bias is the dB error of the displayed mean of per-bin dB values against the true noise power per bin, for K frames averaged in power before the log (K=1 is a single frame). Theory is 10 log10 e times (digamma(K) minus ln K).\n')
w('| Window | Impl | Linear-mean error dB | K=1 bias | K=1 theory | K=4 bias | K=4 theory | K=16 bias | K=16 theory | Worst impl-vs-reference dB |')
w('|---|---|---|---|---|---|---|---|---|---|')
for win in ('hann', 'bh4'):
    for k, r in a['noise'][win].items():
        ev = max(abs(r['linearMeanErrVsRefDb']), abs(r['logAvgK1ErrVsRefDb']), abs(r['logAvgK4ErrVsRefDb']), abs(r['logAvgK16ErrVsRefDb']))
        w(f"| {win} | {k} | {r['linearMeanErrVsTruthDb']:+.3f} | {r['logAvgK1BiasDb']:+.3f} | {r['logAvgK1TheoryBiasDb']:+.3f} | {r['logAvgK4BiasDb']:+.3f} | {r['logAvgK4TheoryBiasDb']:+.3f} | {r['logAvgK16BiasDb']:+.3f} | {r['logAvgK16TheoryBiasDb']:+.3f} | {ev:.1e} |")
w('')
w('Integrated channel power (band powers of 64 and 1024 bins beside a strong out-of-band tone; error against the float64 reference and against the analytic value):\n')
w('| Window | Impl / precision | 64 bins vs ref dB | 1024 bins vs ref dB | 64 bins vs analytic dB | 1024 bins vs analytic dB |')
w('|---|---|---|---|---|---|')
for win in ('hann', 'bh4'):
    for k, rr in a['band'][win].items():
        w(f"| {win} | {k} | {rr[0]['errVsRefDb']:+.1e} | {rr[1]['errVsRefDb']:+.1e} | {rr[0]['errVsAnalyticDb']:+.3f} | {rr[1]['errVsAnalyticDb']:+.3f} |")
w('')
w('NCO phase error after N seconds of a 20 MS/s stream (constant input, f = 0.0731 cycles per sample, last 256 samples against the exact rational phase). Largest phase error in radians:\n')
w('| Impl / mode | 1 s | 10 s | 60 s | 600 s |')
w('|---|---|---|---|---|')
for k, v in a['drift']['nco'].items():
    w(f"| {k} | " + ' | '.join(f"{v[s]['maxPhaseErrRad']:.1e}" if s in v else 'not run' for s in ('1s', '10s', '60s', '600s')) + ' |')
w('')
w('NCO with a single-precision phase accumulator (native only; the textbook mistake): final phase error after N seconds, radians (wrapped to plus or minus half a cycle):\n')
w('| 1 s | 10 s | 60 s | 600 s |')
w('|---|---|---|---|')
w(' | '.join([''] + [f"{a['drift']['ncoF32Phase'][s]['native']['finalPhaseErrRad']:+.2f}" for s in ('1s', '10s', '60s', '600s')] + ['']).strip())
w('')
w('FIR state drift: error of the last 64 decimated outputs (128 taps, M=8, periodic input) against the float64 reference, relative to the peak output, after N seconds:\n')
w('| Impl / accumulator / rate | 1 s | 10 s | 60 s | 600 s |')
w('|---|---|---|---|---|')
for k, v in a['drift']['fir'].items():
    w(f"| {k} | " + ' | '.join(f"{v[s]['relToPeak']:.2e}" if s in v else '-' for s in ('1s', '10s', '60s', '600s')) + ' |')
w('')

# idle-machine package (2026-12-14): FFT backend comparison and latency sweep, pre-rendered by bench/idlebench/*.mjs
ib = os.path.join(R, 'raw', 'idlebench')
for title, f in (('rustfft against the hand-written FFT, speedup and accuracy (idlebench run, machine loaded, see comparison.md section 9)', 'fft-ratio.md'),
                 ('Full FFT tables, native', 'fft-full-native.md'), ('Full FFT tables, WASM scalar', 'fft-full-wasmscalar.md'), ('Full FFT tables, WASM SIMD', 'fft-full-wasmsimd.md'),
                 ('Latency and block size sweep (idlebench run, machine loaded)', 'lat-tables.md')):
    if os.path.exists(os.path.join(ib, f)):
        w(f'### {title}\n'); w(open(os.path.join(ib, f), encoding='utf8').read().replace('\n#### ', '\n##### ').replace('\n### ', '\n#### ')); w('')
open(os.path.join(R, 'tables.md'), 'w', encoding='utf8').write('\n'.join(out))
print('tables.md', len(out), 'lines')
