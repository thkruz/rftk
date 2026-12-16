# Capture recipe: RTL-SDR recordings in cu8

For the person (or a later session) with receive-only access to an RTL-SDR dongle. Nothing here transmits, and the harness never
touches hardware: it reads files. Round 1 needs two kinds of recording: a terminated input (noise floor) and a strong broadcast FM
station.

## Tool and settings

Tool: `rtl_sdr` from the RTL-SDR tools, assumed already installed with its driver. Output is unsigned 8-bit interleaved I,Q (cu8):
byte 127.5 is zero, and the harness decodes `(byte - 127.5) / 127.5`.

```
rtl_sdr -f <centre_hz> -s 2048000 -g <gain_db> -p <ppm> -n 20480000 <name>.cu8
```

| Setting | Value | Why |
| --- | --- | --- |
| Sample rate `-s` | 2048000 | 2.048 MS/s is a rate the RTL2832U supports without sample drops on USB 2.0. |
| Gain `-g` | A fixed non-zero value in dB | `-g 0` selects automatic gain, which changes the scale during the recording. `rtl_sdr` prints `Tuner gain set to ... dB`; write that printed value into the metadata. |
| PPM `-p` | The correction you know for the dongle, else omit and write `unknown` in the metadata | Only the carrier frequency offset metric depends on it. |
| Samples `-n` | 20480000 (10 s) | 10 s gives about 2500 Welch averages of 4096 samples; a shorter file only widens the statistical tolerances. |
| Bias tee | Off | Never power the antenna port for these recordings. |

Let the dongle warm up for at least 5 minutes before the first recording (tuner drift changes the gain), then record. Keep every
setting except the one under test identical between recordings, and do not change the USB port or cable between them.

## Recording 1: terminated input, at least two gains

1. Disconnect the antenna and fit a 50-ohm terminator on the dongle input.
2. Use the same centre frequency as the FM recording below. The terminated input then shows the receiver noise floor and the
   RTL-specific artefacts (DC spike, IQ imbalance) at the settings used for FM.
3. Record one file per gain, at least two gains (for example 20.7 dB and 36.4 dB; use gains the tuner reports):

```
rtl_sdr -f <centre_hz> -s 2048000 -g 20.7 -n 20480000 noise-g20.cu8
rtl_sdr -f <centre_hz> -s 2048000 -g 36.4 -n 20480000 noise-g36.cu8
```

The harness checks that a higher gain does not lower the noise floor, and reports the slope.

## Recording 2: strong broadcast FM

1. Pick a strong local station. The frequency is a parameter: `<station_hz>`.
2. Tune 250 kHz below the station, `<centre_hz> = <station_hz> - 250000`, so the station sits at +250 kHz and the RTL DC spike
   (at 0 Hz) is outside the 200 kHz channel. The harness takes the station offset from the metadata (`rftk:channel_hz`).
3. Connect the antenna you will describe in the metadata. Choose the gain so the file is not clipped: fewer than 0.1 % of the
   bytes equal 0 or 255. Check with:

```
node -e "const b=require('fs').readFileSync(process.argv[1]);let c=0;for(const v of b)if(v===0||v===255)c++;console.log(c/b.length)" fm.cu8
```

4. Record:

```
rtl_sdr -f <centre_hz> -s 2048000 -g <gain_db> -p <ppm> -n 20480000 fm.cu8
```

## SigMF metadata

Rename `x.cu8` to `x.sigmf-data` and write `x.sigmf-meta` beside it (SigMF 1.0). Fields the harness reads are marked with an
asterisk; the rest are for the record.

```json
{
  "global": {
    "core:datatype": "cu8",                       // *
    "core:sample_rate": 2048000,                  // *  the rate you passed to -s
    "core:version": "1.0.0",
    "core:hw": "RTL-SDR (model, tuner, serial last 4 digits, firmware)",
    "core:description": "Terminated 50 ohm input, tuner gain 20.7 dB, ppm unknown",
    "rftk:kind": "noise",                         // *  "noise" or "fm"
    "rftk:tuner_gain_db": 20.7,                   // *  the gain rtl_sdr printed
    "rftk:ppm": null,                             //    the -p value, or null
    "rftk:termination": "50 ohm terminator on the SMA input, antenna disconnected",
    "rftk:antenna": "none (terminated)",          //    for FM: antenna type, location, orientation
    "rftk:channel_hz": 100000000                  // *  FM only: the station frequency in Hz
  },
  "captures": [{ "core:sample_start": 0, "core:frequency": 99750000, "core:datetime": "2026-01-01T00:00:00Z" }],  // * core:frequency is the tuned centre
  "annotations": []
}
```

(Remove the `//` comments: JSON has none.) `rftk:kind` is `noise` for a terminated input and `fm` for the station. For FM, also
record the station call sign or frequency, the antenna, and the date in `core:description`.

## Run

See the commands in README.md. A report is written per recording; the verdict is the exit code.
