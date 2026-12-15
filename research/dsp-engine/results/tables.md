### Brave worker (Chromium headless), COOP/COEP, dedicated Web Workers

Each cell: real-time factor / p99 processing latency in ms / samples lost (0 or millions). Queue depth 4, 10 s per cell.

| Implementation | Scenario | 2.4 MS/s | 8 MS/s | 20 MS/s |
|---|---|---|---|---|
| TS | chain_u8 | 0.064 / 4.2 / 0 | 0.206 / 47.7 / 0 | 0.710 / 56.0 / 0 |
| TS | chain_i8 | 0.063 / 3.8 / 0 | 0.279 / 25.8 / 0 | 0.610 / 44.7 / 0 |
| TS | full | 0.073 / 11.2 / 0 | 0.313 / 25.9 / 0 | 0.914 / 76.3 / 4.19M |
| TS | wf_chan | 0.122 / 7.5 / 0 | 0.518 / 50.5 / 0 | 2.056 / 150.2 / 100.66M |
| TS | ch4 | 0.240 / 14.4 / 0 | 1.248 / 102.5 / 14.16M | 2.090 / 166.4 / 101.71M |
| TS | ch8 | 0.482 / 32.3 / 0 | 2.526 / 202.4 / 46.66M | 5.296 / 323.3 / 158.33M |
| WASM scalar | chain_u8 | 0.047 / 3.2 / 0 | 0.137 / 11.7 / 0 | 0.223 / 13.1 / 0 |
| WASM scalar | chain_i8 | 0.045 / 3.4 / 0 | 0.136 / 12.1 / 0 | 0.218 / 12.1 / 0 |
| WASM scalar | full | 0.032 / 2.1 / 0 | 0.063 / 7.3 / 0 | 0.142 / 7.9 / 0 |
| WASM scalar | wf_chan | 0.069 / 5.3 / 0 | 0.140 / 9.6 / 0 | 0.401 / 33.0 / 0 |
| WASM scalar | ch4 | 0.166 / 12.5 / 0 | 0.341 / 23.3 / 0 | 1.122 / 79.6 / 18.87M |
| WASM scalar | ch8 | 0.270 / 22.1 / 0 | 0.676 / 47.1 / 0 | 1.654 / 94.4 / 76.55M |
| WASM SIMD | chain_u8 | 0.027 / 2.2 / 0 | 0.061 / 4.3 / 0 | 0.150 / 8.4 / 0 |
| WASM SIMD | chain_i8 | 0.028 / 2.3 / 0 | 0.062 / 4.6 / 0 | 0.156 / 23.2 / 0 |
| WASM SIMD | full | 0.016 / 1.2 / 0 | 0.032 / 2.6 / 0 | 0.070 / 4.2 / 0 |
| WASM SIMD | wf_chan | 0.036 / 3.1 / 0 | 0.096 / 20.5 / 0 | 0.239 / 47.5 / 0 |
| WASM SIMD | ch4 | 0.074 / 5.0 / 0 | 0.341 / 30.6 / 0 | 0.574 / 34.2 / 0 |
| WASM SIMD | ch8 | 0.147 / 8.9 / 0 | 0.566 / 48.0 / 0 | 1.132 / 62.1 / 20.97M |

### Node 24 worker_threads

Each cell: real-time factor / p99 processing latency in ms / samples lost (0 or millions). Queue depth 4, 10 s per cell.

| Implementation | Scenario | 2.4 MS/s | 8 MS/s | 20 MS/s |
|---|---|---|---|---|
| TS | chain_u8 | 0.624 / 646.7 / 13.76M | 0.789 / 136.7 / 0.52M | 1.019 / 78.2 / 3.15M |
| TS | chain_i8 | 7.162 / 3095.8 / 20.45M | 0.649 / 100.8 / 0 | 1.114 / 174.2 / 69.21M |
| TS | full | 0.692 / 331.9 / 5.77M | 0.377 / 31.0 / 0 | 3.212 / 669.1 / 134.22M |
| TS | wf_chan | 0.955 / 499.9 / 7.08M | 0.855 / 91.9 / 0 | 5.038 / 1052.7 / 155.19M |
| TS | ch4 | 3.359 / 578.5 / 16.52M | 2.865 / 342.5 / 50.33M | 60.116 / 26990.5 / 179.31M |
| TS | ch8 | 2.832 / 852.6 / 14.81M | 4.155 / 495.9 / 61.87M | 18.997 / 1318.2 / 196.08M |
| WASM scalar | chain_u8 | 0.109 / 38.2 / 0 | 0.182 / 13.8 / 0 | 0.447 / 35.6 / 0 |
| WASM scalar | chain_i8 | 0.096 / 29.8 / 0 | 0.197 / 30.4 / 0 | 0.351 / 22.1 / 0 |
| WASM scalar | full | 0.073 / 25.5 / 0 | 0.124 / 13.8 / 0 | 0.238 / 15.8 / 0 |
| WASM scalar | wf_chan | 0.100 / 11.4 / 0 | 0.280 / 23.5 / 0 | 0.539 / 36.6 / 0 |
| WASM scalar | ch4 | 0.266 / 25.5 / 0 | 0.691 / 55.3 / 0 | 1.276 / 83.1 / 39.85M |
| WASM scalar | ch8 | 0.449 / 34.1 / 0 | 1.741 / 238.0 / 33.03M | 2.550 / 171.5 / 118.49M |
| WASM SIMD | chain_u8 | 0.032 / 2.3 / 0 | 0.092 / 8.3 / 0 | 0.225 / 16.0 / 0 |
| WASM SIMD | chain_i8 | 0.034 / 2.6 / 0 | 0.096 / 8.1 / 0 | 0.217 / 15.8 / 0 |
| WASM SIMD | full | 0.016 / 1.1 / 0 | 0.045 / 3.9 / 0 | 0.110 / 7.9 / 0 |
| WASM SIMD | wf_chan | 0.043 / 3.0 / 0 | 0.127 / 11.0 / 0 | 0.290 / 22.0 / 0 |
| WASM SIMD | ch4 | 0.116 / 8.4 / 0 | 0.333 / 30.2 / 0 | 0.798 / 58.6 / 0 |
| WASM SIMD | ch8 | 0.225 / 21.9 / 0 | 0.651 / 59.3 / 0 | 1.547 / 98.0 / 68.16M |

### Native binary (Rust, release, no target-cpu flag)

Each cell: real-time factor / p99 processing latency in ms / samples lost (0 or millions). Queue depth 4, 10 s per cell.

| Implementation | Scenario | 2.4 MS/s | 8 MS/s | 20 MS/s |
|---|---|---|---|---|
| Native | chain_u8 | 0.023 / 1.6 / 0 | 0.047 / 5.3 / 0 | 0.150 / 12.8 / 0 |
| Native | chain_i8 | 0.023 / 1.6 / 0 | 0.054 / 6.2 / 0 | 0.142 / 12.1 / 0 |
| Native | full | 0.010 / 0.7 / 0 | 0.031 / 3.3 / 0 | 0.047 / 5.9 / 0 |
| Native | wf_chan | 0.020 / 2.1 / 0 | 0.082 / 8.7 / 0 | 0.155 / 24.2 / 0 |
| Native | ch4 | 0.051 / 3.1 / 0 | 0.211 / 21.6 / 0 | 0.547 / 46.0 / 0 |
| Native | ch8 | 0.101 / 5.9 / 0 | 0.411 / 39.6 / 0 | 0.889 / 65.0 / 1.05M |

### Kernel throughput, Brave worker

Throughput in MS/s (complex samples per second) of one kernel call on a block of the size used at that rate. FIR63, decim M8 and spectrum4096 are the part-1 definitions.

| Kernel | Impl | 2.4 | 8 | 20 | p99 latency ms at 20 |
|---|---|---|---|---|---|
| iq_u8 | TS | 602 | 363 | 366 | 5.19 |
| iq_u8 | WASM scalar | 1182 | 1175 | 1137 | 1.38 |
| iq_u8 | WASM SIMD | 4464 | 4624 | 4637 | 0.34 |
| iq_i8 | TS | 196 | 201 | 202 | 5.64 |
| iq_i8 | WASM scalar | 1737 | 1962 | 1903 | 0.94 |
| iq_i8 | WASM SIMD | 5037 | 4265 | 4442 | 0.46 |
| nco_recurrence | TS | 480 | 513 | 512 | 2.48 |
| nco_recurrence | WASM scalar | 729 | 623 | 702 | 2.56 |
| nco_recurrence | WASM SIMD | 430 | 577 | 305 | 3.75 |
| nco_exact | TS | 29 | 29 | 29 | 40.31 |
| nco_exact | WASM scalar | 79 | 85 | 88 | 12.50 |
| nco_exact | WASM SIMD | 80 | 83 | 83 | 20.62 |
| fir63 | TS | 14 | 14 | 14 | 76.48 |
| fir63 | WASM scalar | 26 | 25 | 26 | 50.62 |
| fir63 | WASM SIMD | 49 | 46 | 47 | 35.36 |
| decim_m8 | TS | 48 | 50 | 47 | 37.15 |
| decim_m8 | WASM scalar | 91 | 91 | 90 | 14.80 |
| decim_m8 | WASM SIMD | 161 | 158 | 137 | 11.83 |
| fft4096_f32 | TS | 43 | 39 | 42 | 31.45 |
| fft4096_f32 | WASM scalar | 143 | 144 | 140 | 11.20 |
| fft4096_f32 | WASM SIMD | 310 | 296 | 301 | 3.89 |
| fft4096_f64 | TS | 23 | 26 | 26 | 50.98 |
| fft4096_f64 | WASM scalar | 106 | 103 | 105 | 13.66 |
| fft4096_f64 | WASM SIMD | 94 | 99 | 96 | 14.00 |
| spectrum4096 | TS | 24 | 24 | 24 | 59.53 |
| spectrum4096 | WASM scalar | 124 | 126 | 126 | 9.09 |
| spectrum4096 | WASM SIMD | 254 | 260 | 263 | 4.37 |

### Kernel throughput, Node worker

Throughput in MS/s (complex samples per second) of one kernel call on a block of the size used at that rate. FIR63, decim M8 and spectrum4096 are the part-1 definitions.

| Kernel | Impl | 2.4 | 8 | 20 | p99 latency ms at 20 |
|---|---|---|---|---|---|
| iq_u8 | TS | 275 | 304 | 363 | 4.37 |
| iq_u8 | WASM scalar | 778 | 785 | 754 | 1.69 |
| iq_u8 | WASM SIMD | 2376 | 2208 | 2133 | 0.65 |
| iq_i8 | TS | 189 | 193 | 193 | 6.44 |
| iq_i8 | WASM scalar | 1195 | 1281 | 1914 | 0.81 |
| iq_i8 | WASM SIMD | 3257 | 2642 | 3440 | 0.48 |
| nco_recurrence | TS | 380 | 374 | 356 | 3.91 |
| nco_recurrence | WASM scalar | 328 | 527 | 287 | 3.81 |
| nco_recurrence | WASM SIMD | 295 | 439 | 285 | 5.42 |
| nco_exact | TS | 33 | 33 | 32 | 35.53 |
| nco_exact | WASM scalar | 63 | 50 | 49 | 25.18 |
| nco_exact | WASM SIMD | 48 | 52 | 49 | 26.85 |
| fir63 | TS | 14 | 10 | 9 | 122.87 |
| fir63 | WASM scalar | 18 | 18 | 18 | 64.70 |
| fir63 | WASM SIMD | 29 | 29 | 29 | 40.09 |
| decim_m8 | TS | 40 | 41 | 35 | 38.92 |
| decim_m8 | WASM scalar | 63 | 62 | 62 | 18.59 |
| decim_m8 | WASM SIMD | 98 | 108 | 95 | 12.37 |
| fft4096_f32 | TS | 32 | 31 | 32 | 38.08 |
| fft4096_f32 | WASM scalar | 85 | 83 | 84 | 15.81 |
| fft4096_f32 | WASM SIMD | 312 | 319 | 309 | 3.91 |
| fft4096_f64 | TS | 17 | 17 | 17 | 73.32 |
| fft4096_f64 | WASM scalar | 72 | 77 | 61 | 33.37 |
| fft4096_f64 | WASM SIMD | 98 | 81 | 61 | 24.21 |
| spectrum4096 | TS | 19 | 25 | 17 | 66.88 |
| spectrum4096 | WASM scalar | 73 | 70 | 67 | 36.81 |
| spectrum4096 | WASM SIMD | 151 | 145 | 155 | 8.88 |

### Call and boundary overhead, Brave worker

| Measure | WASM scalar | WASM SIMD |
|---|---|---|
| raw export, no arguments (ns/call) | 0.24 | 0.23 |
| raw export, 4 integer arguments (ns/call) | 4.24 | 4.15 |
| empty JS function (ns/call) | 1.87 | 1.86 |
| wasm-bindgen export, no arguments (ns/call) | 2.22 | 2.23 |
| wasm-bindgen export, 4 arguments (ns/call) | 4.09 | 4.05 |

IQ u8 to f32 conversion, time per call (ns) by block length:

| n samples | raw ptr (SIMD build) | bindgen ptr | bindgen slices (copy in and out) | TS kernel |
|---|---|---|---|---|
| 64 | 10 | 11 | 92 | 21 |
| 1024 | 119 | 119 | 224 | 539 |
| 16384 | 1745 | 1752 | 4132 | 8500 |
| 262144 | 27876 | 27688 | 88358 | 134387 |

FFT 4096 complex f32, time per call (ns):

| Path | WASM scalar | WASM SIMD |
|---|---|---|
| raw, data already in wasm memory | 27337 | 12611 |
| bindgen, pointer | 28707 | 12906 |
| bindgen, slice argument | 28696 | 13834 |
| TS FFT (same machine) | 90787 | 87964 |

Memory boundary, one block moved or touched (time per operation, ns; SIMD build):

| Block | copy heap to wasm | copy SharedArrayBuffer to wasm | copy wasm out | wasm to wasm copy | create a view | TS kernel on heap | TS kernel on wasm view | TS kernel on SAB |
|---|---|---|---|---|---|---|---|---|
| 64 KiB | 913 | 1248 | 1043 | 972 | 14 | 91087 | 90991 | 96523 |
| 1024 KiB | 16632 | 20976 | 17264 | 51584 | 14 | 1758214 | 1782222 | 1780000 |
| 8192 KiB | 227566 | 266386 | 215192 | 264229 | 15 | 13960000 | 14265000 | 14421667 |

memory.grow detaches existing views: True. SharedArrayBuffer available: True.

### Call and boundary overhead, Node worker

| Measure | WASM scalar | WASM SIMD |
|---|---|---|
| raw export, no arguments (ns/call) | 0.53 | 0.48 |
| raw export, 4 integer arguments (ns/call) | 5.64 | 5.70 |
| empty JS function (ns/call) | 2.98 | 3.54 |
| wasm-bindgen export, no arguments (ns/call) | 4.22 | 4.10 |
| wasm-bindgen export, 4 arguments (ns/call) | 7.33 | 7.18 |

IQ u8 to f32 conversion, time per call (ns) by block length:

| n samples | raw ptr (SIMD build) | bindgen ptr | bindgen slices (copy in and out) | TS kernel |
|---|---|---|---|---|
| 64 | 22 | 20 | 189 | 41 |
| 1024 | 257 | 228 | 454 | 899 |
| 16384 | 3042 | 4433 | 7502 | 17701 |
| 262144 | 74872 | 57922 | 140745 | 327923 |

FFT 4096 complex f32, time per call (ns):

| Path | WASM scalar | WASM SIMD |
|---|---|---|
| raw, data already in wasm memory | 52607 | 23002 |
| bindgen, pointer | 41877 | 20456 |
| bindgen, slice argument | 48867 | 15045 |
| TS FFT (same machine) | 91947 | 105877 |

Memory boundary, one block moved or touched (time per operation, ns; SIMD build):

| Block | copy heap to wasm | copy SharedArrayBuffer to wasm | copy wasm out | wasm to wasm copy | create a view | TS kernel on heap | TS kernel on wasm view | TS kernel on SAB |
|---|---|---|---|---|---|---|---|---|
| 64 KiB | 1006 | 1636 | 1119 | 2099 | 34 | 147727 | 150422 | 145128 |
| 1024 KiB | 21914 | 27726 | 22276 | 59475 | 22 | 710290 | 974484 | 835987 |
| 8192 KiB | 254186 | 309628 | 326541 | 411159 | 32 | 19825350 | 10792214 | 17806125 |

memory.grow detaches existing views: True. SharedArrayBuffer available: True.

### Buffer size and queue depth sweep (Brave worker, wf_chan, 6 s per cell)

Each cell: real-time factor / p99 end-to-end latency ms / samples lost (exact, queue-full). Block size in complex samples; queue depth counts the slot being processed.

| Impl | Rate | Block | Q2 | Q4 | Q8 |
|---|---|---|---|---|---|
| TS | 2.4 | 262144 | 0.13 / 22 / 0 | 0.13 / 25 / 0 | 0.13 / 25 / 0 |
| TS | 2.4 | 524288 | 0.12 / 29 / 0 | 0.13 / 43 / 0 | 0.12 / 36 / 0 |
| TS | 2.4 | 1048576 | 0.12 / 59 / 0 | 0.13 / 74 / 0 | 0.12 / 60 / 0 |
| TS | 8 | 262144 | 0.42 / 33 / 0 | 0.40 / 23 / 0 | 0.39 / 16 / 0 |
| TS | 8 | 524288 | 0.39 / 27 / 0 | 0.41 / 42 / 0 | 0.45 / 73 / 0 |
| TS | 8 | 1048576 | 0.41 / 103 / 0 | 0.40 / 83 / 0 | 0.41 / 78 / 0 |
| TS | 20 | 262144 | 0.99 / 39 / 3.67M | 1.12 / 89 / 12.58M | 1.03 / 131 / 3.41M |
| TS | 20 | 524288 | 1.02 / 60 / 4.19M | 1.22 / 159 / 19.92M | 1.06 / 247 / 3.15M |
| TS | 20 | 1048576 | 1.08 / 122 / 8.39M | 1.14 / 282 / 11.53M | 1.24 / 680 / 16.78M |
| WASM scalar | 2.4 | 262144 | 0.05 / 10 / 0 | 0.05 / 8 / 0 | 0.05 / 10 / 0 |
| WASM scalar | 2.4 | 524288 | 0.05 / 20 / 0 | 0.06 / 20 / 0 | 0.05 / 14 / 0 |
| WASM scalar | 2.4 | 1048576 | 0.05 / 24 / 0 | 0.05 / 23 / 0 | 0.05 / 22 / 0 |
| WASM scalar | 8 | 262144 | 0.16 / 6 / 0 | 0.17 / 10 / 0 | 0.16 / 7 / 0 |
| WASM scalar | 8 | 524288 | 0.16 / 11 / 0 | 0.16 / 11 / 0 | 0.16 / 13 / 0 |
| WASM scalar | 8 | 1048576 | 0.15 / 21 / 0 | 0.16 / 21 / 0 | 0.16 / 35 / 0 |
| WASM scalar | 20 | 262144 | 0.41 / 9 / 0 | 0.45 / 10 / 0 | 0.39 / 7 / 0 |
| WASM scalar | 20 | 524288 | 0.38 / 12 / 0 | 0.38 / 11 / 0 | 0.39 / 18 / 0 |
| WASM scalar | 20 | 1048576 | 0.38 / 21 / 0 | 0.40 / 28 / 0 | 0.42 / 30 / 0 |
| WASM SIMD | 2.4 | 262144 | 0.03 / 4 / 0 | 0.03 / 6 / 0 | 0.03 / 6 / 0 |
| WASM SIMD | 2.4 | 524288 | 0.03 / 8 / 0 | 0.03 / 9 / 0 | 0.03 / 9 / 0 |
| WASM SIMD | 2.4 | 1048576 | 0.03 / 14 / 0 | 0.03 / 24 / 0 | 0.04 / 25 / 0 |
| WASM SIMD | 8 | 262144 | 0.14 / 7 / 0 | 0.10 / 4 / 0 | 0.10 / 5 / 0 |
| WASM SIMD | 8 | 524288 | 0.10 / 9 / 0 | 0.09 / 9 / 0 | 0.09 / 8 / 0 |
| WASM SIMD | 8 | 1048576 | 0.10 / 16 / 0 | 0.09 / 13 / 0 | 0.09 / 15 / 0 |
| WASM SIMD | 20 | 262144 | 0.24 / 4 / 0 | 0.25 / 6 / 0 | 0.24 / 5 / 0 |
| WASM SIMD | 20 | 524288 | 0.24 / 8 / 0 | 0.26 / 13 / 0 | 0.24 / 8 / 0 |
| WASM SIMD | 20 | 1048576 | 0.25 / 18 / 0 | 0.25 / 19 / 0 | 0.24 / 17 / 0 |

### Sustained 10 minute runs (scenario wf_chan: full-bandwidth waterfall plus one selected channel, queue 4)

| Implementation | Rate MS/s | RTF | p50 / p99 / p99.9 / max processing ms | p99 end-to-end ms | Blocks | Samples lost | 30 s window mean proc ms (first, last) |
|---|---|---|---|---|---|---|---|
| Native | 20 | 0.277 | 13.5 / 26.2 / 28.0 / 35.0 | 26.4 | 11445 | 0 | 13.32, 14.50 |
| WASM SIMD, Brave worker | 20 | 0.252 | 12.3 / 24.1 / 26.0 / 33.5 | 24.2 | 11445 | 0 | 12.23, 16.23 |
| Native | 8 | 0.118 | 7.0 / 14.3 / 15.3 / 16.4 | 14.5 | 9156 | 0 | 7.24, 7.02 |
| WASM SIMD, Brave worker | 8 | 0.107 | 6.5 / 13.3 / 14.0 / 14.4 | 13.4 | 9156 | 0 | 8.38, 6.12 |
| TS, Brave worker | 8 | 0.397 | 25.7 / 35.1 / 44.8 / 49.4 | 35.1 | 9156 | 0 | 25.55, 29.50 |

### Accuracy against SciPy float64

Weak signal beside a strong one (strong tone amplitude 0.5 at bin 1000.31 of a 4096-point FFT). Largest absolute level error in dB of the weak tone where the tone is at least 6 dB above both the window leakage and the implementation floor, and the error floor (absolute difference of amplitude from the float64 reference, relative to the strong peak, bins at least 40 away from both tones).

| Window | Impl / precision | Max level error dB | Mean error floor dBc | Max error floor dBc |
|---|---|---|---|---|
| hann | ts/f32 | 0.0033 | -181 | -149 |
| hann | ts/f64 | 0.0000 | -352 | -315 |
| hann | wasm/f32 | 0.0072 | -180 | -146 |
| hann | wasm/f64 | 0.0000 | -352 | -315 |
| hann | wasm-simd/f32 | 0.0072 | -180 | -146 |
| hann | wasm-simd/f64 | 0.0000 | -352 | -315 |
| hann | native/f32 | 0.0072 | -180 | -146 |
| hann | native/f64 | 0.0000 | -352 | -314 |
| bh4 | ts/f32 | 0.0006 | -181 | -146 |
| bh4 | ts/f64 | 0.0000 | -350 | -312 |
| bh4 | wasm/f32 | 0.0012 | -179 | -144 |
| bh4 | wasm/f64 | 0.0000 | -350 | -312 |
| bh4 | wasm-simd/f32 | 0.0012 | -179 | -144 |
| bh4 | wasm-simd/f64 | 0.0000 | -350 | -312 |
| bh4 | native/f32 | 0.0012 | -179 | -144 |
| bh4 | native/f64 | 0.0000 | -350 | -314 |

Weak tone detectability (float64 reference level above the strong-tone leakage at the same bin, dB; tone offset in bins from the strong one; same for every implementation to within 0.01 dB):

| Level dBc | Offset bins | Hann above leakage dB | Blackman-Harris above leakage dB |
|---|---|---|---|
| -80 | 4.37 | -0.0 | -0.4 |
| -80 | 12.37 | 3.2 | 26.1 |
| -80 | 100.37 | 51.2 | 47.2 |
| -100 | 4.37 | -0.0 | -0.1 |
| -100 | 12.37 | -0.1 | 8.1 |
| -100 | 100.37 | 31.3 | 27.2 |
| -120 | 4.37 | -0.0 | -0.0 |
| -120 | 12.37 | -0.0 | -0.4 |
| -120 | 100.37 | 12.3 | 7.9 |
| -140 | 4.37 | -0.0 | -0.0 |
| -140 | 12.37 | -0.0 | -0.0 |
| -140 | 100.37 | 1.5 | 0.6 |
| -160 | 4.37 | -0.0 | -0.0 |
| -160 | 12.37 | -0.0 | -0.0 |
| -160 | 100.37 | -0.1 | 0.1 |

Leakage: highest sidelobe level (dB relative to the tone power) beyond the main lobe for a tone at bin offset 0.25 and 0.5; published values are Hann -31.5 and Blackman-Harris 4-term -92 (Harris 1978, from memory, UNCONFIRMED).

| Window | Impl / precision | Offset 0.25 | Offset 0.5 | On-bin far floor (offset 0) |
|---|---|---|---|---|
| hann | ts/f32 | -32.2 | -32.3 | -147.8 |
| hann | ts/f64 | -32.2 | -32.3 | -167.2 |
| hann | wasm/f32 | -32.2 | -32.3 | -151.5 |
| hann | wasm/f64 | -32.2 | -32.3 | -167.2 |
| hann | wasm-simd/f32 | -32.2 | -32.3 | -151.5 |
| hann | wasm-simd/f64 | -32.2 | -32.3 | -167.2 |
| hann | native/f32 | -32.2 | -32.3 | -151.5 |
| hann | native/f64 | -32.2 | -32.3 | -167.2 |
| hann | float64 reference | -32.2 | -32.3 | -167.2 |
| bh4 | ts/f32 | -95.7 | -92.0 | -154.7 |
| bh4 | ts/f64 | -95.7 | -92.0 | -167.2 |
| bh4 | wasm/f32 | -95.7 | -92.0 | -145.7 |
| bh4 | wasm/f64 | -95.7 | -92.0 | -167.2 |
| bh4 | wasm-simd/f32 | -95.7 | -92.0 | -145.7 |
| bh4 | wasm-simd/f64 | -95.7 | -92.0 | -167.2 |
| bh4 | native/f32 | -95.7 | -92.0 | -145.7 |
| bh4 | native/f64 | -95.7 | -92.0 | -167.2 |
| bh4 | float64 reference | -95.7 | -92.0 | -167.2 |

Noise floor (white noise, 256 frames of 4096 bins). Bias is the dB error of the displayed mean of per-bin dB values against the true noise power per bin, for K frames averaged in power before the log (K=1 is a single frame). Theory is 10 log10 e times (digamma(K) minus ln K).

| Window | Impl | Linear-mean error dB | K=1 bias | K=1 theory | K=4 bias | K=4 theory | K=16 bias | K=16 theory | Worst impl-vs-reference dB |
|---|---|---|---|---|---|---|---|---|---|
| hann | ts/f32 | +0.008 | -2.499 | -2.507 | -0.559 | -0.565 | -0.131 | -0.137 | 2.7e-07 |
| hann | ts/f64 | +0.008 | -2.499 | -2.507 | -0.559 | -0.565 | -0.131 | -0.137 | 0.0e+00 |
| hann | wasm/f32 | +0.008 | -2.499 | -2.507 | -0.559 | -0.565 | -0.131 | -0.137 | 2.7e-07 |
| hann | wasm/f64 | +0.008 | -2.499 | -2.507 | -0.559 | -0.565 | -0.131 | -0.137 | 0.0e+00 |
| hann | wasm-simd/f32 | +0.008 | -2.499 | -2.507 | -0.559 | -0.565 | -0.131 | -0.137 | 2.7e-07 |
| hann | wasm-simd/f64 | +0.008 | -2.499 | -2.507 | -0.559 | -0.565 | -0.131 | -0.137 | 0.0e+00 |
| hann | native/f32 | +0.008 | -2.499 | -2.507 | -0.559 | -0.565 | -0.131 | -0.137 | 2.7e-07 |
| hann | native/f64 | +0.008 | -2.499 | -2.507 | -0.559 | -0.565 | -0.131 | -0.137 | 0.0e+00 |
| bh4 | ts/f32 | +0.011 | -2.492 | -2.507 | -0.556 | -0.565 | -0.129 | -0.137 | 2.8e-07 |
| bh4 | ts/f64 | +0.011 | -2.492 | -2.507 | -0.556 | -0.565 | -0.129 | -0.137 | 3.6e-14 |
| bh4 | wasm/f32 | +0.011 | -2.492 | -2.507 | -0.556 | -0.565 | -0.129 | -0.137 | 2.8e-07 |
| bh4 | wasm/f64 | +0.011 | -2.492 | -2.507 | -0.556 | -0.565 | -0.129 | -0.137 | 3.6e-14 |
| bh4 | wasm-simd/f32 | +0.011 | -2.492 | -2.507 | -0.556 | -0.565 | -0.129 | -0.137 | 2.8e-07 |
| bh4 | wasm-simd/f64 | +0.011 | -2.492 | -2.507 | -0.556 | -0.565 | -0.129 | -0.137 | 3.6e-14 |
| bh4 | native/f32 | +0.011 | -2.492 | -2.507 | -0.556 | -0.565 | -0.129 | -0.137 | 2.8e-07 |
| bh4 | native/f64 | +0.011 | -2.492 | -2.507 | -0.556 | -0.565 | -0.129 | -0.137 | 3.6e-14 |

Integrated channel power (band powers of 64 and 1024 bins beside a strong out-of-band tone; error against the float64 reference and against the analytic value):

| Window | Impl / precision | 64 bins vs ref dB | 1024 bins vs ref dB | 64 bins vs analytic dB | 1024 bins vs analytic dB |
|---|---|---|---|---|---|
| hann | ts/f32 | -7.3e-06 | -3.6e-06 | +0.243 | +0.066 |
| hann | ts/f64 | +2.6e-13 | +2.8e-14 | +0.243 | +0.066 |
| hann | wasm/f32 | -4.4e-05 | -3.4e-06 | +0.242 | +0.066 |
| hann | wasm/f64 | +2.4e-13 | +2.8e-14 | +0.243 | +0.066 |
| hann | wasm-simd/f32 | -4.4e-05 | -3.4e-06 | +0.242 | +0.066 |
| hann | wasm-simd/f64 | +2.4e-13 | +2.8e-14 | +0.243 | +0.066 |
| hann | native/f32 | -4.4e-05 | -3.4e-06 | +0.242 | +0.066 |
| hann | native/f64 | +3.1e-13 | +4.3e-14 | +0.243 | +0.066 |
| bh4 | ts/f32 | -4.4e-05 | -4.9e-06 | +0.322 | +0.077 |
| bh4 | ts/f64 | +2.7e-13 | +2.8e-14 | +0.322 | +0.077 |
| bh4 | wasm/f32 | +4.1e-06 | -1.6e-06 | +0.322 | +0.077 |
| bh4 | wasm/f64 | +3.0e-13 | +2.8e-14 | +0.322 | +0.077 |
| bh4 | wasm-simd/f32 | +4.1e-06 | -1.6e-06 | +0.322 | +0.077 |
| bh4 | wasm-simd/f64 | +3.0e-13 | +2.8e-14 | +0.322 | +0.077 |
| bh4 | native/f32 | +4.1e-06 | -1.6e-06 | +0.322 | +0.077 |
| bh4 | native/f64 | +2.6e-13 | +2.8e-14 | +0.322 | +0.077 |

NCO phase error after N seconds of a 20 MS/s stream (constant input, f = 0.0731 cycles per sample, last 256 samples against the exact rational phase). Largest phase error in radians:

| Impl / mode | 1 s | 10 s | 60 s | 600 s |
|---|---|---|---|---|
| ts/recurrence | 3.9e-08 | 4.1e-08 | 5.2e-08 | 1.7e-07 |
| ts/exact | 3.9e-08 | 4.1e-08 | 5.2e-08 | not run |
| wasm/recurrence | 3.9e-08 | 4.1e-08 | 5.2e-08 | 1.7e-07 |
| wasm/exact | 3.9e-08 | 4.1e-08 | 5.2e-08 | not run |
| wasm-simd/recurrence | 3.9e-08 | 4.1e-08 | 5.2e-08 | 1.7e-07 |
| wasm-simd/exact | 3.9e-08 | 4.1e-08 | 5.2e-08 | not run |
| native/recurrence | 3.9e-08 | 4.1e-08 | 5.2e-08 | 1.7e-07 |
| native/exact | 3.9e-08 | 4.1e-08 | 5.2e-08 | not run |

NCO with a single-precision phase accumulator (native only; the textbook mistake): final phase error after N seconds, radians (wrapped to plus or minus half a cycle):

| 1 s | 10 s | 60 s | 600 s |
|---|---|---|---|
| -1.55 | -2.98 | +0.95 | -3.06 |

FIR state drift: error of the last 64 decimated outputs (128 taps, M=8, periodic input) against the float64 reference, relative to the peak output, after N seconds:

| Impl / accumulator / rate | 1 s | 10 s | 60 s | 600 s |
|---|---|---|---|---|
| ts/acc64/2.4MSps | 4.36e-08 | 4.36e-08 | 4.36e-08 | 4.36e-08 |
| wasm/acc64/2.4MSps | 4.36e-08 | 4.36e-08 | 4.36e-08 | 4.36e-08 |
| wasm/acc32/2.4MSps | 1.62e-07 | 1.62e-07 | 1.62e-07 | 1.62e-07 |
| wasm/acc64/20MSps | 4.36e-08 | 4.36e-08 | 4.36e-08 | 4.36e-08 |
| wasm/acc32/20MSps | 1.62e-07 | 1.62e-07 | 1.62e-07 | 1.62e-07 |
| wasm-simd/acc64/2.4MSps | 4.36e-08 | 4.36e-08 | 4.36e-08 | 4.36e-08 |
| wasm-simd/acc32/2.4MSps | 1.62e-07 | 1.62e-07 | 1.62e-07 | 1.62e-07 |
| wasm-simd/acc64/20MSps | 4.36e-08 | 4.36e-08 | 4.36e-08 | 4.36e-08 |
| wasm-simd/acc32/20MSps | 1.62e-07 | 1.62e-07 | 1.62e-07 | 1.62e-07 |
| native/acc64/2.4MSps | 4.36e-08 | 4.36e-08 | 4.36e-08 | 4.36e-08 |
| native/acc32/2.4MSps | 1.62e-07 | 1.62e-07 | 1.62e-07 | 1.62e-07 |
| native/acc64/20MSps | 4.36e-08 | 4.36e-08 | 4.36e-08 | 4.36e-08 |
| native/acc32/20MSps | 1.62e-07 | 1.62e-07 | 1.62e-07 | 1.62e-07 |

### rustfft against the hand-written FFT, speedup and accuracy (idlebench run, machine loaded, see comparison.md section 9)


##### native

| N | hand f32 p50 us | rustfft f32 p50 us | speedup f32 | speedup f64 | hand dBc f32 | rustfft dBc f32 | hand dBc f64 | rustfft dBc f64 |
|---|---|---|---|---|---|---|---|---|
| 256 | 2.4 | 0.2 | 12.00x | 8.33x | -146.5 | -147.1 | -303.88 | -305.41 |
| 512 | 5.6 | 0.5 | 11.20x | 5.70x | -140.42 | -140.42 | -308.61 | -307.47 |
| 1000 | unsupported (not power of two) | 1.7 | n/a | n/a | n/a | -141.28 | | |
| 1024 | 12.4 | 1.0 | 12.40x | 6.58x | -152.17 | -146.66 | -298.31 | -298.92 |
| 2048 | 25.4 | 2.2 | 11.55x | 5.93x | -146.75 | -140.14 | -301.95 | -301.95 |
| 3000 | unsupported (not power of two) | 5.0 | n/a | n/a | n/a | -148.4 | | |
| 4096 | 59.1 | 5.1 | 11.59x | 5.33x | -138.58 | -150 | -289.15 | -289.18 |
| 6000 | unsupported (not power of two) | 9.8 | n/a | n/a | n/a | -129.27 | | |
| 8192 | 137.7 | 11.7 | 11.77x | 6.91x | -100.1 | -98.5 | -272.99 | -273.5 |
| 10000 | unsupported (not power of two) | 19.0 | n/a | n/a | n/a | -92.94 | | |
| 16384 | 323.0 | 24.3 | 13.29x | 6.69x | -101.78 | -115.19 | -276.03 | -277.54 |
| 32768 | 569.5 | 50.3 | 11.32x | 3.76x | -111.15 | -116.32 | -277.38 | -277.5 |
| 48000 | unsupported (not power of two) | 95.6 | n/a | n/a | n/a | -136.9 | | |
| 65536 | 1319.4 | 150.0 | 8.80x | 6.53x | -101.45 | -106.29 | -271.43 | -271.33 |
| 100000 | unsupported (not power of two) | 274.3 | n/a | n/a | n/a | -95.21 | | |
| 131072 | 3846.9 | 283.9 | 13.55x | 5.04x | -122.2 | -119.71 | -273.01 | -273.8 |
| 262144 | 7483.3 | 770.2 | 9.72x | 5.42x | -112.75 | -116.54 | -275.23 | -275.12 |
| 524288 | 17534.3 | 1885.1 | 9.30x | 5.37x | -98.78 | -97.58 | -263.06 | -262.96 |
| 1048576 | 41183.4 | 4450.0 | 9.25x | 4.29x | -108.62 | -110.6 | -272.36 | -271.91 |

##### wasmscalar

| N | hand f32 p50 us | rustfft f32 p50 us | speedup f32 | speedup f64 | hand dBc f32 | rustfft dBc f32 | hand dBc f64 | rustfft dBc f64 |
|---|---|---|---|---|---|---|---|---|
| 256 | 2.4 | 1.5 | 1.56x | 1.72x | -147.94 | -146.72 | -304.7 | -306.02 |
| 512 | 5.7 | 3.8 | 1.49x | 1.67x | -146.36 | -149.83 | -304 | -306.32 |
| 1000 | unsupported (not power of two) | 13.3 | n/a | n/a | n/a | -145.15 | | |
| 1024 | 11.7 | 8.4 | 1.41x | 1.61x | -140.7 | -142.85 | -305.91 | -302.98 |
| 2048 | 26.9 | 19.0 | 1.41x | 1.61x | -143.07 | -148.93 | -297.1 | -298.83 |
| 3000 | unsupported (not power of two) | 39.7 | n/a | n/a | n/a | -149.29 | | |
| 4096 | 56.8 | 39.3 | 1.44x | 1.65x | -141.59 | -141.16 | -293.92 | -293.45 |
| 6000 | unsupported (not power of two) | 90.6 | n/a | n/a | n/a | -128.69 | | |
| 8192 | 122.2 | 86.5 | 1.41x | 1.59x | -104.56 | -98.59 | -269.94 | -269.66 |
| 10000 | unsupported (not power of two) | 167.9 | n/a | n/a | n/a | -85.22 | | |
| 16384 | 257.2 | 183.8 | 1.40x | 1.64x | -111.09 | -108.65 | -274.7 | -275.88 |
| 32768 | 545.3 | 419.8 | 1.30x | 1.49x | -111.22 | -115.07 | -283.97 | -283.71 |
| 48000 | unsupported (not power of two) | 928.7 | n/a | n/a | n/a | -128.61 | | |
| 65536 | 1558.0 | 1142.0 | 1.36x | 1.15x | -102.39 | -102.44 | -272.05 | -272.18 |
| 100000 | unsupported (not power of two) | 2886.6 | n/a | n/a | n/a | -93.43 | | |
| 131072 | 3159.5 | 2203.1 | 1.43x | 1.25x | -120.66 | -119.57 | -273.09 | -273.54 |
| 262144 | 8962.9 | 7439.3 | 1.20x | 1.53x | -112.67 | -111.47 | -283.05 | -283.41 |
| 524288 | 17053.7 | 14294.4 | 1.19x | 1.67x | -104.89 | -106.63 | -265.67 | -265.75 |
| 1048576 | 62984.2 | 31601.2 | 1.99x | 1.79x | -106.88 | -107.92 | -267 | -266.85 |

##### wasmsimd

| N | hand f32 p50 us | rustfft f32 p50 us | speedup f32 | speedup f64 | hand dBc f32 | rustfft dBc f32 | hand dBc f64 | rustfft dBc f64 |
|---|---|---|---|---|---|---|---|---|
| 256 | 1.2 | 0.7 | 1.62x | 2.60x | -147.94 | -146.72 | -304.7 | -306.42 |
| 512 | 3.1 | 2.1 | 1.50x | 2.19x | -146.36 | -149.83 | -304 | -304 |
| 1000 | unsupported (not power of two) | 12.3 | n/a | n/a | n/a | -146.05 | | |
| 1024 | 6.1 | 4.0 | 1.51x | 2.82x | -140.7 | -142.85 | -305.91 | -303.86 |
| 2048 | 11.7 | 7.3 | 1.60x | 2.53x | -143.07 | -144.45 | -297.1 | -297.1 |
| 3000 | unsupported (not power of two) | 35.0 | n/a | n/a | n/a | -148.6 | | |
| 4096 | 27.4 | 18.4 | 1.49x | 2.70x | -141.59 | -141.16 | -293.92 | -293.85 |
| 6000 | unsupported (not power of two) | 91.5 | n/a | n/a | n/a | -124.37 | | |
| 8192 | 65.5 | 35.0 | 1.87x | 3.20x | -104.56 | -102.22 | -269.94 | -270.09 |
| 10000 | unsupported (not power of two) | 95.8 | n/a | n/a | n/a | -79.87 | | |
| 16384 | 145.1 | 81.5 | 1.78x | 3.61x | -111.09 | -113.62 | -274.7 | -276.38 |
| 32768 | 300.3 | 162.1 | 1.85x | 2.72x | -111.22 | -110.32 | -283.97 | -283.52 |
| 48000 | unsupported (not power of two) | 1011.6 | n/a | n/a | n/a | -128.44 | | |
| 65536 | 680.5 | 344.4 | 1.98x | 3.26x | -102.39 | -102.44 | -272.05 | -272.18 |
| 100000 | unsupported (not power of two) | 2597.7 | n/a | n/a | n/a | -94.1 | | |
| 131072 | 1471.6 | 969.4 | 1.52x | 2.42x | -120.66 | -118.34 | -273.09 | -273.43 |
| 262144 | 3984.3 | 2234.2 | 1.78x | 2.33x | -112.67 | -111.47 | -283.05 | -282.93 |
| 524288 | 9206.7 | 5079.6 | 1.81x | 2.44x | -104.89 | -94.93 | -265.67 | -265.93 |
| 1048576 | 32672.9 | 10230.4 | 3.19x | 3.20x | -106.88 | -105.21 | -267 | -266.85 |


### Full FFT tables, native

| N | backend | f32 exec p50 us | f32 exec p99 us | f32 MS/s | f64 exec p50 us | f64 MS/s | plan f32 p50 us | plan f32 peak heap | retained f32 | retained f64 | f32 err dBc | f64 err dBc |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 256 | hand | 2.4 | 33.2 | 68.78 | 2.5 | 66.94 | 17 | 8.1 KiB | 7.2 KiB | 5.1 KiB | -146.5 | -303.88 |
| 256 | rustfft | 0.2 | 0.3 | 732.34 | 0.3 | 501.27 | 4 | 4.1 KiB | 4.1 KiB | 7.8 KiB | -147.1 | -305.41 |
| 512 | hand | 5.6 | 105.3 | 47.93 | 5.7 | 49.59 | 16 | 16.3 KiB | 14.3 KiB | 10.2 KiB | -140.42 | -308.61 |
| 512 | rustfft | 0.5 | 0.8 | 644.01 | 1.0 | 279.31 | 6 | 8.1 KiB | 8.1 KiB | 15.9 KiB | -140.42 | -307.47 |
| 1000 | hand | unsupported (not a power of two) |||||||||||
| 1000 | rustfft | 1.7 | 5.1 | 335 | 2.8 | 191.69 | 17 | 16.3 KiB | 16.3 KiB | 31.9 KiB | -141.28 | -294.03 |
| 1024 | hand | 12.4 | 147.0 | 49.85 | 12.5 | 59.01 | 32 | 32.3 KiB | 28.3 KiB | 20.2 KiB | -152.17 | -298.31 |
| 1024 | rustfft | 1.0 | 2.7 | 657.84 | 1.9 | 272.51 | 26 | 16.2 KiB | 16.2 KiB | 32.1 KiB | -146.66 | -298.92 |
| 2048 | hand | 25.4 | 178.4 | 44.15 | 25.5 | 43.22 | 94 | 64.3 KiB | 56.3 KiB | 40.2 KiB | -146.75 | -301.95 |
| 2048 | rustfft | 2.2 | 33.9 | 537.75 | 4.3 | 305.96 | 25 | 32.2 KiB | 32.2 KiB | 64.0 KiB | -140.14 | -301.95 |
| 3000 | hand | unsupported (not a power of two) |||||||||||
| 3000 | rustfft | 5.0 | 35.0 | 337.65 | 9.3 | 156.87 | 60 | 47.6 KiB | 47.6 KiB | 94.4 KiB | -148.4 | -297.93 |
| 4096 | hand | 59.1 | 503.9 | 46.45 | 64.5 | 41.1 | 144 | 128.3 KiB | 112.3 KiB | 80.2 KiB | -138.58 | -289.15 |
| 4096 | rustfft | 5.1 | 76.2 | 450.68 | 12.1 | 222.47 | 136 | 64.3 KiB | 64.3 KiB | 128.0 KiB | -150 | -289.18 |
| 6000 | hand | unsupported (not a power of two) |||||||||||
| 6000 | rustfft | 9.8 | 74.6 | 332.47 | 22.1 | 191.47 | 148 | 94.4 KiB | 94.4 KiB | 188.3 KiB | -129.27 | -292.25 |
| 8192 | hand | 137.7 | 1170.0 | 40.57 | 156.8 | 38.81 | 397 | 256.3 KiB | 224.3 KiB | 160.2 KiB | -100.1 | -272.99 |
| 8192 | rustfft | 11.7 | 106.0 | 478.76 | 22.7 | 200.24 | 168 | 128.4 KiB | 128.4 KiB | 256.3 KiB | -98.5 | -273.5 |
| 10000 | hand | unsupported (not a power of two) |||||||||||
| 10000 | rustfft | 19.0 | 87.9 | 401.63 | 38.8 | 201.14 | 197 | 157.1 KiB | 157.1 KiB | 313.3 KiB | -92.94 | -255.43 |
| 16384 | hand | 323.0 | 2163.9 | 37.34 | 315.1 | 40.12 | 648 | 512.3 KiB | 448.3 KiB | 320.2 KiB | -101.78 | -276.03 |
| 16384 | rustfft | 24.3 | 249.8 | 423.78 | 47.1 | 200.12 | 270 | 256.4 KiB | 256.4 KiB | 512.1 KiB | -115.19 | -277.54 |
| 32768 | hand | 569.5 | 2103.0 | 52.17 | 643.6 | 44.96 | 1021 | 1.00 MiB | 896.3 KiB | 640.2 KiB | -111.15 | -277.38 |
| 32768 | rustfft | 50.3 | 316.4 | 445.69 | 171.1 | 133.41 | 525 | 512.4 KiB | 512.4 KiB | 1.00 MiB | -116.32 | -277.5 |
| 48000 | hand | unsupported (not a power of two) |||||||||||
| 48000 | rustfft | 95.6 | 937.3 | 206.14 | 207.0 | 155.34 | 710 | 750.8 KiB | 750.8 KiB | 1.47 MiB | -136.9 | -278.54 |
| 65536 | hand | 1319.4 | 5206.2 | 43.49 | 1813.8 | 31.57 | 3159 | 2.00 MiB | 1.75 MiB | 1.25 MiB | -101.45 | -271.43 |
| 65536 | rustfft | 150.0 | 1257.8 | 298.51 | 277.7 | 117.97 | 1044 | 1.00 MiB | 1.00 MiB | 2.00 MiB | -106.29 | -271.33 |
| 100000 | hand | unsupported (not a power of two) |||||||||||
| 100000 | rustfft | 274.3 | 1662.1 | 248.85 | 593.4 | 125.13 | 1092 | 1.53 MiB | 1.53 MiB | 3.05 MiB | -95.21 | -260.32 |
| 131072 | hand | 3846.9 | 12356.7 | 29.3 | 4338.7 | 26.29 | 5095 | 4.00 MiB | 3.50 MiB | 2.50 MiB | -122.2 | -273.01 |
| 131072 | rustfft | 283.9 | 7192.7 | 182.36 | 861.4 | 84.63 | 3091 | 2.00 MiB | 2.00 MiB | 4.00 MiB | -119.71 | -273.8 |
| 262144 | hand | 7483.3 | 18997.0 | 30.82 | 9515.4 | 23.82 | 11348 | 8.00 MiB | 7.00 MiB | 5.00 MiB | -112.75 | -275.23 |
| 262144 | rustfft | 770.2 | 8907.1 | 250.01 | 1755.7 | 92.97 | 5525 | 4.00 MiB | 4.00 MiB | 8.00 MiB | -116.54 | -275.12 |
| 524288 | hand | 17534.3 | 56903.6 | 23.31 | 21777.8 | 19.27 | 34029 | 16.00 MiB | 14.00 MiB | 10.00 MiB | -98.78 | -263.06 |
| 524288 | rustfft | 1885.1 | 14418.0 | 184.63 | 4052.9 | 79.8 | 10107 | 8.00 MiB | 8.00 MiB | 16.00 MiB | -97.58 | -262.96 |
| 1048576 | hand | 41183.4 | 221541.3 | 18.79 | 55501.8 | 18.15 | 55500 | 32.00 MiB | 28.00 MiB | 20.00 MiB | -108.62 | -272.36 |
| 1048576 | rustfft | 4450.0 | 14831.7 | 176.52 | 12940.7 | 77.61 | 25800 | 16.00 MiB | 16.00 MiB | 32.00 MiB | -110.6 | -271.91 |


### Full FFT tables, WASM scalar

| N | backend | f32 exec p50 us | f32 exec p99 us | f32 MS/s | f64 exec p50 us | f64 MS/s | plan f32 p50 us | plan f32 peak heap | retained f32 | retained f64 | f32 err dBc | f64 err dBc |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 256 | hand | 2.4 | 14.2 | 80.87 | 3.1 | 30.46 | 23 | 8.1 KiB | 7.1 KiB | 5.1 KiB | -147.94 | -304.7 |
| 256 | rustfft | 1.5 | 9.1 | 87.63 | 1.8 | 84.53 | 19 | 4.2 KiB | 4.0 KiB | 7.9 KiB | -146.72 | -306.02 |
| 512 | hand | 5.7 | 64.9 | 51.6 | 6.9 | 44.02 | 37 | 16.1 KiB | 14.2 KiB | 10.1 KiB | -146.36 | -304 |
| 512 | rustfft | 3.8 | 65.3 | 68.13 | 4.2 | 47.25 | 32 | 8.2 KiB | 8.0 KiB | 16.0 KiB | -149.83 | -306.32 |
| 1000 | hand | unsupported (not a power of two) |||||||||||
| 1000 | rustfft | 13.3 | 139.0 | 45.93 | 14.2 | 45.16 | 82 | 15.8 KiB | 15.8 KiB | 31.6 KiB | -145.15 | -306.89 |
| 1024 | hand | 11.7 | 62.9 | 61.67 | 14.7 | 32.04 | 42 | 32.1 KiB | 28.2 KiB | 20.1 KiB | -140.7 | -305.91 |
| 1024 | rustfft | 8.4 | 66.7 | 63.59 | 9.1 | 47.58 | 26 | 16.2 KiB | 16.0 KiB | 31.9 KiB | -142.85 | -302.98 |
| 2048 | hand | 26.9 | 149.2 | 49.27 | 31.2 | 37.07 | 186 | 64.1 KiB | 56.2 KiB | 40.1 KiB | -143.07 | -297.1 |
| 2048 | rustfft | 19.0 | 284.1 | 31.86 | 19.4 | 50.59 | 285 | 32.2 KiB | 32.0 KiB | 64.0 KiB | -148.93 | -298.83 |
| 3000 | hand | unsupported (not a power of two) |||||||||||
| 3000 | rustfft | 39.7 | 269.1 | 52.26 | 42.8 | 47.2 | 77 | 46.9 KiB | 46.9 KiB | 93.8 KiB | -149.29 | -298.56 |
| 4096 | hand | 56.8 | 1274.2 | 33.61 | 69.1 | 27.99 | 105 | 128.1 KiB | 112.2 KiB | 80.1 KiB | -141.59 | -293.92 |
| 4096 | rustfft | 39.3 | 396.0 | 65.65 | 41.8 | 54.58 | 181 | 64.2 KiB | 64.0 KiB | 127.9 KiB | -141.16 | -293.45 |
| 6000 | hand | unsupported (not a power of two) |||||||||||
| 6000 | rustfft | 90.6 | 919.9 | 43.02 | 93.2 | 36.54 | 195 | 93.9 KiB | 93.9 KiB | 187.6 KiB | -128.69 | -293.65 |
| 8192 | hand | 122.2 | 2573.6 | 26.2 | 153.8 | 21.85 | 670 | 256.1 KiB | 224.2 KiB | 160.1 KiB | -104.56 | -269.94 |
| 8192 | rustfft | 86.5 | 407.3 | 60.07 | 96.6 | 39.95 | 697 | 128.2 KiB | 128.0 KiB | 256.0 KiB | -98.59 | -269.66 |
| 10000 | hand | unsupported (not a power of two) |||||||||||
| 10000 | rustfft | 167.9 | 1288.0 | 43.34 | 185.5 | 40.43 | 275 | 156.5 KiB | 156.5 KiB | 312.9 KiB | -85.22 | -254.31 |
| 16384 | hand | 257.2 | 1466.9 | 48.28 | 315.9 | 38.74 | 531 | 512.1 KiB | 448.2 KiB | 320.1 KiB | -111.09 | -274.7 |
| 16384 | rustfft | 183.8 | 1439.1 | 57.82 | 192.6 | 41.12 | 340 | 256.2 KiB | 256.0 KiB | 511.9 KiB | -108.65 | -275.88 |
| 32768 | hand | 545.3 | 1769.5 | 51.28 | 709.3 | 32.46 | 897 | 1.00 MiB | 896.2 KiB | 640.1 KiB | -111.22 | -283.97 |
| 32768 | rustfft | 419.8 | 10101.7 | 37.43 | 474.9 | 27.62 | 854 | 512.2 KiB | 512.0 KiB | 1024.0 KiB | -115.07 | -283.71 |
| 48000 | hand | unsupported (not a power of two) |||||||||||
| 48000 | rustfft | 928.7 | 3636.0 | 42.32 | 1047.6 | 36.41 | 1649 | 750.1 KiB | 750.1 KiB | 1.47 MiB | -128.61 | -294.08 |
| 65536 | hand | 1558.0 | 5492.0 | 36.54 | 1659.4 | 33.98 | 2046 | 2.00 MiB | 1.75 MiB | 1.25 MiB | -102.39 | -272.05 |
| 65536 | rustfft | 1142.0 | 4223.8 | 47.79 | 1439.2 | 37.57 | 1313 | 1.00 MiB | 1024.0 KiB | 2.00 MiB | -102.44 | -272.18 |
| 100000 | hand | unsupported (not a power of two) |||||||||||
| 100000 | rustfft | 2886.6 | 8798.3 | 29.68 | 3541.8 | 25.3 | 2282 | 1.53 MiB | 1.53 MiB | 3.05 MiB | -93.43 | -261.51 |
| 131072 | hand | 3159.5 | 43547.0 | 23.18 | 3893.7 | 25.74 | 4806 | 4.00 MiB | 3.50 MiB | 2.50 MiB | -120.66 | -273.09 |
| 131072 | rustfft | 2203.1 | 6470.5 | 50.07 | 3109.6 | 34.55 | 9632 | 2.00 MiB | 2.00 MiB | 4.00 MiB | -119.57 | -273.54 |
| 262144 | hand | 8962.9 | 27589.6 | 26.59 | 11837.4 | 19.47 | 8402 | 8.00 MiB | 7.00 MiB | 5.00 MiB | -112.67 | -283.05 |
| 262144 | rustfft | 7439.3 | 19560.8 | 32.25 | 7747.0 | 32.34 | 8985 | 4.00 MiB | 4.00 MiB | 8.00 MiB | -111.47 | -283.41 |
| 524288 | hand | 17053.7 | 32222.8 | 30.31 | 26517.4 | 19.28 | 19649 | 16.00 MiB | 14.00 MiB | 10.00 MiB | -104.89 | -265.67 |
| 524288 | rustfft | 14294.4 | 28773.1 | 35.52 | 15880.3 | 27.56 | 12474 | 8.00 MiB | 8.00 MiB | 16.00 MiB | -106.63 | -265.75 |
| 1048576 | hand | 62984.2 | 112728.0 | 15.83 | 67772.6 | 13.87 | 48723 | 32.00 MiB | 28.00 MiB | 20.00 MiB | -106.88 | -267 |
| 1048576 | rustfft | 31601.2 | 57688.5 | 32.5 | 37804.3 | 27.97 | 27809 | 16.00 MiB | 16.00 MiB | 32.00 MiB | -107.92 | -266.85 |


### Full FFT tables, WASM SIMD

| N | backend | f32 exec p50 us | f32 exec p99 us | f32 MS/s | f64 exec p50 us | f64 MS/s | plan f32 p50 us | plan f32 peak heap | retained f32 | retained f64 | f32 err dBc | f64 err dBc |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 256 | hand | 1.2 | 11.3 | 139.71 | 3.4 | 51.2 | 25 | 8.1 KiB | 7.1 KiB | 5.1 KiB | -147.94 | -304.7 |
| 256 | rustfft | 0.7 | 12.3 | 155.97 | 1.3 | 91.29 | 17 | 8.4 KiB | 4.2 KiB | 7.9 KiB | -146.72 | -306.42 |
| 512 | hand | 3.1 | 25.1 | 112.76 | 7.5 | 45.78 | 35 | 16.1 KiB | 14.2 KiB | 10.1 KiB | -146.36 | -304 |
| 512 | rustfft | 2.1 | 21.0 | 160.78 | 3.4 | 96.34 | 32 | 16.7 KiB | 8.3 KiB | 15.9 KiB | -149.83 | -304 |
| 1000 | hand | unsupported (not a power of two) |||||||||||
| 1000 | rustfft | 12.3 | 113.7 | 51.84 | 15.0 | 53.88 | 85 | 17.3 KiB | 17.3 KiB | 33.9 KiB | -146.05 | -305.56 |
| 1024 | hand | 6.1 | 66.3 | 101.54 | 16.2 | 43.06 | 41 | 32.1 KiB | 28.2 KiB | 20.1 KiB | -140.7 | -305.91 |
| 1024 | rustfft | 4.0 | 28.5 | 181.75 | 5.8 | 115.62 | 34 | 32.4 KiB | 16.2 KiB | 31.9 KiB | -142.85 | -303.86 |
| 2048 | hand | 11.7 | 142.4 | 106.33 | 32.8 | 43.94 | 160 | 64.1 KiB | 56.2 KiB | 40.1 KiB | -143.07 | -297.1 |
| 2048 | rustfft | 7.3 | 113.5 | 152.07 | 13.0 | 99.56 | 469 | 64.7 KiB | 32.3 KiB | 63.9 KiB | -144.45 | -297.1 |
| 3000 | hand | unsupported (not a power of two) |||||||||||
| 3000 | rustfft | 35.0 | 206.8 | 68.36 | 44.2 | 48.89 | 81 | 48.8 KiB | 48.8 KiB | 96.6 KiB | -148.6 | -298.56 |
| 4096 | hand | 27.4 | 194.9 | 102.02 | 81.5 | 35.2 | 124 | 128.1 KiB | 112.2 KiB | 80.1 KiB | -141.59 | -293.92 |
| 4096 | rustfft | 18.4 | 103.4 | 165.44 | 30.2 | 97.31 | 156 | 128.4 KiB | 64.2 KiB | 127.9 KiB | -141.16 | -293.85 |
| 6000 | hand | unsupported (not a power of two) |||||||||||
| 6000 | rustfft | 91.5 | 572.6 | 48.35 | 111.2 | 32.59 | 165 | 95.9 KiB | 95.9 KiB | 191.1 KiB | -124.37 | -293.09 |
| 8192 | hand | 65.5 | 518.4 | 82.77 | 187.7 | 28.33 | 1176 | 256.1 KiB | 224.2 KiB | 160.1 KiB | -104.56 | -269.94 |
| 8192 | rustfft | 35.0 | 463.0 | 135.89 | 58.7 | 90.44 | 327 | 256.7 KiB | 128.3 KiB | 255.9 KiB | -102.22 | -270.09 |
| 10000 | hand | unsupported (not a power of two) |||||||||||
| 10000 | rustfft | 95.8 | 705.5 | 68.23 | 143.6 | 50.67 | 203 | 157.3 KiB | 157.3 KiB | 314.3 KiB | -79.87 | -253.77 |
| 16384 | hand | 145.1 | 1369.4 | 76.8 | 496.8 | 24.53 | 745 | 512.1 KiB | 448.2 KiB | 320.1 KiB | -111.09 | -274.7 |
| 16384 | rustfft | 81.5 | 899.6 | 100.77 | 137.7 | 83.55 | 303 | 512.4 KiB | 256.2 KiB | 511.9 KiB | -113.62 | -276.38 |
| 32768 | hand | 300.3 | 6181.6 | 54.22 | 812.5 | 29.89 | 1450 | 1.00 MiB | 896.2 KiB | 640.1 KiB | -111.22 | -283.97 |
| 32768 | rustfft | 162.1 | 891.9 | 156.61 | 299.1 | 84.66 | 3214 | 1.00 MiB | 512.3 KiB | 1023.9 KiB | -110.32 | -283.52 |
| 48000 | hand | unsupported (not a power of two) |||||||||||
| 48000 | rustfft | 1011.6 | 4938.3 | 38.44 | 1436.4 | 27.66 | 1078 | 755.9 KiB | 755.9 KiB | 1.48 MiB | -128.44 | -291.07 |
| 65536 | hand | 680.5 | 2555.9 | 82.64 | 2143.8 | 27.18 | 2472 | 2.00 MiB | 1.75 MiB | 1.25 MiB | -102.39 | -272.05 |
| 65536 | rustfft | 344.4 | 1843.7 | 146.23 | 658.6 | 82.96 | 1469 | 2.00 MiB | 1.00 MiB | 2.00 MiB | -102.44 | -272.18 |
| 100000 | hand | unsupported (not a power of two) |||||||||||
| 100000 | rustfft | 2597.7 | 7801.9 | 34.24 | 3842.5 | 22.9 | 2226 | 1.55 MiB | 1.55 MiB | 3.10 MiB | -94.1 | -261.12 |
| 131072 | hand | 1471.6 | 9926.1 | 66.96 | 4314.2 | 27.39 | 3773 | 4.00 MiB | 3.50 MiB | 2.50 MiB | -120.66 | -273.09 |
| 131072 | rustfft | 969.4 | 4005.9 | 99.08 | 1781.8 | 61.69 | 2483 | 4.00 MiB | 2.00 MiB | 4.00 MiB | -118.34 | -273.43 |
| 262144 | hand | 3984.3 | 13975.8 | 58.13 | 9016.7 | 28.4 | 10687 | 8.00 MiB | 7.00 MiB | 5.00 MiB | -112.67 | -283.05 |
| 262144 | rustfft | 2234.2 | 9135.0 | 103.27 | 3861.8 | 62 | 6890 | 8.00 MiB | 4.00 MiB | 8.00 MiB | -111.47 | -282.93 |
| 524288 | hand | 9206.7 | 16166.0 | 55.2 | 22557.4 | 22.66 | 19051 | 16.00 MiB | 14.00 MiB | 10.00 MiB | -104.89 | -265.67 |
| 524288 | rustfft | 5079.6 | 25172.6 | 82.49 | 9229.0 | 51.08 | 21541 | 16.00 MiB | 8.00 MiB | 16.00 MiB | -94.93 | -265.93 |
| 1048576 | hand | 32672.9 | 78675.1 | 26.87 | 70622.7 | 14.5 | 41718 | 32.00 MiB | 28.00 MiB | 20.00 MiB | -106.88 | -267 |
| 1048576 | rustfft | 10230.4 | 40235.9 | 77.31 | 22097.0 | 33.78 | 28792 | 32.00 MiB | 16.00 MiB | 32.00 MiB | -105.21 | -266.85 |


### Latency and block size sweep (idlebench run, machine loaded)


#### 2.4 MS/s wf_chan (queue 4). e2e = ring wait + processing; first-sample latency = e2e + block fill time

| path | block | fill ms | RTF | e2e p50 | e2e p99 | e2e max | first-sample p50 | first-sample p99 | lost |
|---|---|---|---|---|---|---|---|---|---|
| brave ts | 131072 | 54.61 | 0.292 | 14.94 | 35.73 | 53.24 | 69.55 | 90.34 | 0 |
| brave ts | 32768 | 13.65 | 0.346 | 3.82 | 28.64 | 48.74 | 17.47 | 42.29 | 0 |
| brave ts | 8192 | 3.41 | 0.369 | 0.97 | 13.95 | 44.05 | 4.38 | 17.36 | 450560 |
| brave ts | 4096 | 1.71 | 0.351 | 0.50 | 7.91 | 47.68 | 2.21 | 9.61 | 540672 |
| brave wasm-simd | 131072 | 54.61 | 0.055 | 2.97 | 5.90 | 6.62 | 57.58 | 60.51 | 0 |
| brave wasm-simd | 32768 | 13.65 | 0.064 | 0.86 | 2.80 | 9.25 | 14.52 | 16.46 | 0 |
| brave wasm-simd | 8192 | 3.41 | 0.106 | 0.30 | 3.42 | 12.06 | 3.71 | 6.83 | 0 |
| brave wasm-simd | 4096 | 1.71 | 0.134 | 0.19 | 2.99 | 8.98 | 1.90 | 4.69 | 106496 |
| native rustfft | 131072 | 54.61 | 0.048 | 2.20 | 7.13 | 7.61 | 56.81 | 61.75 | 0 |
| native rustfft | 32768 | 13.65 | 0.062 | 0.68 | 6.01 | 19.37 | 14.33 | 19.66 | 0 |
| native rustfft | 8192 | 3.41 | 0.083 | 0.22 | 3.49 | 7.47 | 3.63 | 6.91 | 8192 |
| native rustfft | 4096 | 1.71 | 0.103 | 0.13 | 3.94 | 13.27 | 1.83 | 5.64 | 73728 |

#### 8 MS/s wf_chan (queue 4). e2e = ring wait + processing; first-sample latency = e2e + block fill time

| path | block | fill ms | RTF | e2e p50 | e2e p99 | e2e max | first-sample p50 | first-sample p99 | lost |
|---|---|---|---|---|---|---|---|---|---|
| brave ts | 524288 | 65.54 | 2.811 | 701.31 | 1004.30 | 1004.30 | 766.85 | 1069.84 | 40370176 |
| brave ts | 131072 | 16.38 | 3.857 | 232.43 | 605.13 | 654.22 | 248.81 | 621.51 | 47579136 |
| brave ts | 32768 | 4.10 | 5.601 | 63.20 | 267.73 | 293.52 | 67.29 | 271.82 | 52625408 |
| brave ts | 8192 | 1.02 | 1.218 | 3.07 | 12.23 | 200.56 | 4.09 | 13.25 | 13500416 |
| brave ts | 4096 | 0.51 | 1.080 | 1.04 | 5.98 | 17.73 | 1.55 | 6.49 | 8740864 |
| brave wasm-simd | 524288 | 65.54 | 0.202 | 12.45 | 23.43 | 28.72 | 77.99 | 88.97 | 0 |
| brave wasm-simd | 131072 | 16.38 | 0.177 | 2.88 | 5.81 | 12.01 | 19.27 | 22.19 | 0 |
| brave wasm-simd | 32768 | 4.10 | 0.188 | 0.77 | 2.73 | 9.33 | 4.87 | 6.83 | 0 |
| brave wasm-simd | 8192 | 1.02 | 0.335 | 0.27 | 3.57 | 15.96 | 1.30 | 4.59 | 1122304 |
| brave wasm-simd | 4096 | 0.51 | 0.316 | 0.17 | 2.43 | 10.98 | 0.68 | 2.94 | 3743744 |
| native rustfft | 524288 | 65.54 | 0.143 | 8.53 | 21.34 | 21.34 | 74.07 | 86.88 | 0 |
| native rustfft | 131072 | 16.38 | 0.156 | 2.28 | 7.08 | 10.92 | 18.66 | 23.47 | 0 |
| native rustfft | 32768 | 4.10 | 0.177 | 0.60 | 5.44 | 12.20 | 4.70 | 9.54 | 0 |
| native rustfft | 8192 | 1.02 | 0.228 | 0.18 | 3.39 | 11.47 | 1.20 | 4.41 | 614400 |
| native rustfft | 4096 | 0.51 | 0.277 | 0.11 | 2.49 | 9.72 | 0.62 | 3.00 | 1179648 |

#### 20 MS/s wf_chan (queue 4). e2e = ring wait + processing; first-sample latency = e2e + block fill time

| path | block | fill ms | RTF | e2e p50 | e2e p99 | e2e max | first-sample p50 | first-sample p99 | lost |
|---|---|---|---|---|---|---|---|---|---|
| brave ts | 1048576 | 52.43 | 2.153 | 418.34 | 497.67 | 497.67 | 470.77 | 550.10 | 81788928 |
| brave ts | 262144 | 13.11 | 2.197 | 105.17 | 170.69 | 175.88 | 118.27 | 183.80 | 85983232 |
| brave ts | 65536 | 3.28 | 2.207 | 26.10 | 55.50 | 73.11 | 29.38 | 58.78 | 87293952 |
| brave ts | 16384 | 0.82 | 2.281 | 6.70 | 15.58 | 30.38 | 7.52 | 16.40 | 90095616 |
| brave ts | 4096 | 0.20 | 2.609 | 1.79 | 7.98 | 34.00 | 1.99 | 8.18 | 100020224 |
| brave wasm-simd | 1048576 | 52.43 | 0.461 | 23.96 | 38.50 | 48.86 | 76.38 | 90.93 | 0 |
| brave wasm-simd | 262144 | 13.11 | 0.506 | 6.05 | 20.49 | 38.79 | 19.15 | 33.59 | 0 |
| brave wasm-simd | 65536 | 3.28 | 0.526 | 1.51 | 11.86 | 36.89 | 4.79 | 15.14 | 1769472 |
| brave wasm-simd | 16384 | 0.82 | 0.632 | 0.45 | 4.55 | 13.59 | 1.26 | 5.36 | 4472832 |
| brave wasm-simd | 4096 | 0.20 | 0.866 | 0.17 | 2.28 | 10.94 | 0.37 | 2.49 | 15908864 |
| native rustfft | 1048576 | 52.43 | 0.311 | 15.79 | 27.57 | 33.03 | 68.22 | 80.00 | 0 |
| native rustfft | 262144 | 13.11 | 0.358 | 4.34 | 13.56 | 17.44 | 17.45 | 26.67 | 0 |
| native rustfft | 65536 | 3.28 | 0.394 | 1.10 | 5.99 | 17.05 | 4.37 | 9.27 | 65536 |
| native rustfft | 16384 | 0.82 | 0.458 | 0.32 | 3.33 | 8.46 | 1.13 | 4.14 | 1769472 |
| native rustfft | 4096 | 0.20 | 0.601 | 0.11 | 2.12 | 10.05 | 0.31 | 2.33 | 9072640 |

