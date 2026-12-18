# Capture recipe: RTL-SDR recordings in cu8 (HackRF One in ci8: last section)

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

See the commands in README.md. A report is written per recording; the verdict is the exit code. A verdict of UNFIT means the
recording itself is not stationary (TOLERANCES.md section 11): retake it; its failed checks say nothing about the library.
A recording named marginal keeps the verdict of its checks; retake it if you can.

## HackRF One recordings in ci8

The harness also reads HackRF One recordings. Everything above applies, with these differences.

Tool: `hackrf_transfer` in receive mode (`-r`) from the HackRF host tools. Never pass `-t`. Output is signed 8-bit interleaved
I,Q (SigMF `ci8`, two's complement), and the harness decodes `value / 128`.

```
hackrf_transfer -r <name>.raw.ci8 -f <centre_hz> -s 2048000 -b 1750000 -a 0 -l <lna_db> -g <vga_db> -n 22528000
node -e "const fs=require('fs');fs.writeFileSync(process.argv[2],fs.readFileSync(process.argv[1]).subarray(4096000))" <name>.raw.ci8 <name>.ci8
```

| Setting | Value | Why |
|---|---|---|
| Sample rate `-s` | 2048000 | Same rate as the RTL-SDR recordings, so the harness settings and tolerances are unchanged. |
| Baseband filter `-b` | 1750000 | The narrowest filter the HackRF offers; set it so the tool does not pick one from the sample rate. |
| RF amplifier `-a` | 0 | Keep the front-end amplifier off. Do not enable antenna port power (`-p`). |
| LNA gain `-l` | 0 to 40 in 8 dB steps | Fixed for the recording. |
| VGA gain `-g` | 0 to 62 in 2 dB steps | Fixed for the recording. |
| Samples `-n` | 22528000 (11 s) | The first second is removed (second line above), leaving 10 s as for the RTL-SDR. |

* Start-up transient: a HackRF One recording can start with a burst near full scale (measured on firmware 2018.01.1: the first 100 ms
  held 446 rail samples and read 12 dB above the steady level; a 1 s file failed the noise checks until its start was removed).
  One recording on firmware 2026.01.3 showed no burst. Always remove the first second anyway, and say so in `core:description`.
* Gain: choose it from the spread of the samples, not from the "average power" `hackrf_transfer` prints. The HackRF DC offset
  (about 5 LSB on the board measured) dominates that figure at low gain: at `-l 16 -g 20` the terminated input spanned 0.2 LSB
  rms (3 distinct values) while the tool reported -28 dBFS. Aim for a noise spread of at least 3 LSB rms. Measured on a
  terminated input at `-l 32`: VGA 36 gave 1.2 LSB, VGA 46 gave 3.6 LSB, VGA 56 gave 10.9 LSB. Check a file with:

  ```
  node -e "const b=require('fs').readFileSync(process.argv[1]);let n=b.length/2,s=0,q=0;for(let i=0;i<b.length;i+=2){const v=b[i]<<24>>24;s+=v;q+=v*v}console.log('I: dc',(s/n).toFixed(2),'LSB, rms about dc',Math.sqrt(q/n-(s/n)**2).toFixed(2),'LSB')" <name>.ci8
  ```

* Terminated input: record at least two gains by changing the VGA gain only (for example `-l 32 -g 46` and `-l 32 -g 56`).
* Level change locked to the sample buffers (measured on one HackRF One compatible board, firmware 2026.01.3, 2026-12-16).
  With the antenna indoors next to a soundbar and a TV, near the PC, the level changed for 0.25 to 0.4 ms once every 8192
  samples (16384 bytes). It follows the sample count, not time: at 2.5 MS/s it still repeated every 8192 samples. What was
  measured at 89.7 MHz, LNA 32 dB, VGA 36 dB, power folded over 8192 samples:

  | Antenna | USB port | Station band | Bands beside the station | Harness |
  | --- | --- | --- | --- | --- |
  | by the soundbar and TV | USB 3.1 (first port used) | +0.65 dB | +0.3 to +0.7 dB | 84 pass, 5 fail, unfit |
  | by the soundbar and TV | USB 3.0, two different cables | -0.3 to -1.1 dB | -2.5 to -5 dB | 79 or 80 pass, 9 or 10 fail, unfit |
  | by the soundbar and TV | rear motherboard, two takes | within 0.1 dB | +0.5 to +0.8 dB | 89 pass, 0 fail, marginal (87 and 89 % of one tolerance) |
  | by a window | rear motherboard | within 0.02 dB | within 0.1 dB | 89 pass, 0 fail, fit |
  | none, input terminated | USB 3.1 (first port used) | nothing found | nothing found | 34 pass, 0 fail, fit |

  What follows from the measurements:
  * The change is in what the antenna receives. A terminated input does not show it. At the window the bands beside the
    station were also about 4 dB lower while the station kept its level, so near the soundbar, TV and PC more than half of the
    power in those bands was local interference.
  * It is an added signal, not a gain change: on the USB 3.0 port the bands beside the station dropped 3 to 5 dB while the
    station dropped 0.3 to 1.1 dB, which fits a broadband signal about 11 dB below the station being switched off.
  * Its timing comes from the HackRF or its USB link, because it is locked to the HackRF's own buffers and the USB port
    changes its pattern. A TV or a soundbar cannot know where those buffers start.
  * Not established: where the interfering power comes from. The move to the window took the antenna away from the soundbar,
    the TV and the PC in one step, so these takes cannot tell them apart. Either the HackRF or its USB link radiates it
    (suspected), or a nearby device supplies broadband noise and something buffer-locked in the board changes how much of it
    reaches the samples (suspected). A first antenna move that left it beside the same equipment changed nothing. To tell
    them apart, put the antenna back and record once with the soundbar and TV unplugged at the wall.

  The production Welch segments (4096 samples, no overlap) and the reference segments (8192, half overlapped) weight the
  affected samples differently, so power checks against the reference fail on such a recording. The harness measures this
  and reports the recording as marginal or unfit (TOLERANCES.md section 11). Low-gain recordings hide the change under quantisation
  noise; that is not a fix.
* Working setup on this board for off-air recordings: HackRF on a rear motherboard USB port, antenna by a window and away
  from TVs, soundbars and the PC. Before a session, record ten seconds and run the harness; if it says marginal or unfit, move the antenna
  first and change the USB port second.
* Broadcast FM: tune 250 kHz below the station as above. The HackRF DC spike at 0 Hz is larger than the RTL-SDR's and stays
  outside the 200 kHz channel the same way.
* Clipping check: fewer than 0.1 % of the bytes may sit at the rails, which for signed samples are 127 and 128 (128 is -128):

```
node -e "const b=require('fs').readFileSync(process.argv[1]);let c=0;for(const v of b)if(v===127||v===128)c++;console.log(c/b.length)" fm.ci8
```

Metadata: as above, with `"core:datatype": "ci8"`, `"core:hw": "HackRF One (board revision, serial last 4 digits, firmware)"`
and `"rftk:tuner_gain_db"` set to LNA plus VGA gain in dB (the harness uses it only to order the noise recordings by gain).
Record the two gains separately as `"rftk:lna_gain_db"` and `"rftk:vga_gain_db"`.

## Historical note: generator runner

The TypeScript runner that was written to drive a generator and `rtl_sdr` through the round 2 plan (ROUND2.md) was never run against hardware and has been removed. Recordings in this document are made by hand with the receive commands shown above. `pnpm hw:round2` prints the plan only.
