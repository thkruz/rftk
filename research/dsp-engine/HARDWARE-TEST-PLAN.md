# Hardware test plan (receive only)

Status: plan only. Nothing here has been run. No driver was installed and no device was opened while
writing it. Driver and tool installation steps are listed so they can be done later, by Ted, on a
machine he chooses.

Purpose: confirm that the DSP engine chosen in `results/comparison.md` keeps up with real RTL-SDR and
HackRF One sample streams in the browser (WebUSB, dedicated worker) and natively, and that the
fixture-based accuracy numbers carry over to captured data.

## Safety

- Receive only. Neither the harness nor any adapter written for it may contain a transmit code path:
  no `hackrf_start_tx`, no `rtlsdr` write-side calls beyond tuner and sample-rate setup, no TX
  vendor requests over WebUSB. A grep for `tx`, `transmit` and `start_tx` in the adapter source is a
  gate item (step G1).
- Antenna port: use a receive antenna or a 50 ohm terminator. Never connect a transmitter, signal
  generator or amplifier output to either device. HackRF One RF input damage threshold is about
  -5 dBm; keep any test source well below, and put a 30 dB attenuator ahead of any generator.
- HackRF antenna port power (bias tee) stays off by default. Turn it on only for a powered LNA that
  needs it, and record that it was on.
- Do not connect an active (amplified) antenna to the RTL-SDR bias tee setting without checking the
  antenna draws no more than the device allows.
- No transmission, so no licence question arises. Any external test signal comes from an
  attenuated, licensed or licence-exempt source, outside this plan.

## Devices and their ceilings

| Device | Native sample rate options | Sample format | Notes |
|---|---|---|---|
| RTL-SDR (R820T2 or similar) | up to about 2.4 MS/s sustained (3.2 MS/s with drops) | unsigned 8-bit IQ | Maps to the `u8` fixtures. 2.4 MS/s is the browser requirement. |
| HackRF One | 2 to 20 MS/s | signed 8-bit IQ | Maps to the `i8` fixtures. 8 MS/s is the browser requirement, 20 MS/s the engineering target. |

Both match the fixture formats already benchmarked, so no format conversion path is new.

## Preconditions (deferred, not done)

Do these in order, only when Ted decides to run the hardware phase. None were done for this study.

1. Native, Windows: install the vendor driver for each device only once, using the project's
   documented tool (Zadig for WinUSB on the RTL-SDR bulk interface; HackRF uses its own WinUSB
   driver set from the HackRF tools release). Do not install any other USB driver. Record the
   driver and version in the run log.
2. Native tools to cross-check against (optional): `rtl_test`, `rtl_sdr`, `hackrf_info`,
   `hackrf_transfer` in receive mode only (`-r`). Do not use `hackrf_transfer -t`.
3. Browser: WebUSB needs a Chromium browser, a secure context (localhost counts) and a user gesture
   to pick the device. On Windows, WebUSB can claim a device only when it is bound to WinUSB.
   Brave is the project browser. Brave may restrict WebUSB through its shields or flags; if it does,
   record that and fall back to Chrome or Edge for this phase only.
4. The adapter packages (separate from the DSP engine) are written receive-only; step G1 checks it.

## Test steps

Each step records: date, machine, browser and version, device, firmware, driver, and the raw JSON
results from `bench/` extended with a `source: "hardware"` field.

### G1. Static gate
- grep adapter and harness source for transmit paths; expected zero hits.
- Confirm the harness only requests IN endpoints.

### H1. Device and rate bring-up (native, no DSP)
- RTL-SDR: set 2.4 MS/s; read 60 s; count bytes. Expected 2 x 2.4e6 x 60 = 288 MB; any shortfall is
  USB loss, recorded as lost samples before any DSP is involved.
- HackRF One: set 8 then 20 MS/s; read 60 s; same count. Expected 2 x rate x 60 bytes.
- This separates USB and driver loss from DSP loss. All later loss numbers are reported net of it.

### H2. Capture and replay equivalence
- Capture 10 s of each source to an RFXF file (`u8` for RTL-SDR, `i8` for HackRF).
- Run the chosen engine on the capture offline and compare the spectrum to the SciPy float64
  reference (`reference/reference.py` extended with one function). Expected: same error budget as
  `results/comparison.md`, since the arithmetic is identical.

### H3. Live browser path (WebUSB, dedicated worker)
- Worker reads USB transfers into the SharedArrayBuffer ring, the DSP worker consumes (the same
  split the benchmark uses).
- Run the chain, full-bandwidth spectrum with selected channel (items b to d of the benchmark) at
  2.4 MS/s on the RTL-SDR and 8 MS/s on the HackRF.
- Record: real-time factor, processing and end-to-end latency percentiles, exact queue-full loss,
  transfer count and any USB overrun reported by the browser.
- 20 MS/s on the HackRF in the browser is an engineering target; run it, record, do not gate on it.

### H4. Live native path
- HackRF One at 20 MS/s, the native binary reading through the USB library, ring and chain as in
  the benchmark. Gate: zero queue-full loss over a 10 minute run, with the USB layer's own overrun
  count recorded separately.

### H5. Weak-next-to-strong on real hardware
- Use an FM broadcast or airband signal with a nearby weak signal if available. This is a
  qualitative check only; real front-end dynamic range (8-bit ADC, about 48 dB theoretical) is far
  below the float32 -100 dBc engine error floor, so the hardware, not the DSP, limits it.
  Record the 8-bit ADC ceiling next to the engine numbers so the two are not confused.

### H6. Thermal and sustained
- 10 minute capture at the highest rate each device supports on each path; record CPU use,
  dropped transfers and temperature if reported by the OS.

## Exit criteria

- Zero engine-caused queue-full loss at the required rates (browser 2.4 and 8 MS/s, native
  20 MS/s) with USB loss reported separately.
- Captured-data spectrum error against the float64 reference within the documented float32 budget.
- G1 passes.

## Not covered

- Any transmit work.
- Other SDRs.
- Driver packaging, signing, or Windows installer work.
