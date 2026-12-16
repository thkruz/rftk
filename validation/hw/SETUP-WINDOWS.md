# Setting up a Windows machine for hardware validation

This is the fast path from a fresh clone to a first validated capture on Windows, with any RTL2832U dongle (RTL-SDR Blog V3/V4,
NooElec NESDR Mini, other `0BDA:2838` devices). Each step reads its result back before the next. An assistant can hand these
commands to the operator in order; the operator runs the admin steps.

Receive only. Nothing here transmits.

## 1. Clone and install (no admin)

```powershell
git clone https://github.com/thkruz/rftk.git; cd rftk; git checkout develop
pnpm install --frozen-lockfile
node packages/dsp-wasm/scripts/build.mjs     # optional: wasm backends
node packages/dsp-node/scripts/build.mjs     # optional: native addon (needs Rust)
```

## 2. Python reference environment (no admin)

```powershell
py -3 -m venv .venv-hw
.venv-hw\Scripts\python.exe -m pip install -r validation/requirements.txt
$env:RFTK_PY = (Resolve-Path .venv-hw\Scripts\python.exe).Path
pnpm hw:selftest        # must exit 0 before any capture is trusted
```

## 3. rtl-sdr tools (no admin)

Download the Windows x64 release zip of the RTL-SDR Blog fork of librtlsdr from its GitHub releases page
(`rtlsdrblog/rtl-sdr-blog`), record its SHA-256 (`Get-FileHash`), and unzip it to a tools folder outside the repository. The
`rtl_sdr.exe`, `rtl_test.exe` and `rtl_power.exe` in it are all the harness needs.

## 4. Driver and Windows Update (admin, one time per machine)

Plug the dongle in, then check the state first. This changes nothing:

```powershell
powershell -ExecutionPolicy Bypass -File validation\hw\setup-windows.ps1 -CheckOnly -RtlSdrDir <tools>\x64
```

Every line should read `ok`. For any `ACTION` line, run the script again from an **elevated** PowerShell without `-CheckOnly`.
It sets the policy that stops Windows Update replacing device drivers; without it, Windows Update can rebind the dongle to the
vendor DVB-T driver (`RTL2832UUSB`) overnight and every open then fails with `usb_open error -12`.

The WinUSB driver itself is installed one of two ways:

* **Zadig** (interactive): Options > List All Devices, pick the dongle (`Bulk-In, Interface (Interface 0)`, or
  `RTL2838UHIDIR` if the vendor driver already took it), check the USB ID reads `0BDA 2838`, target `WinUSB`, Replace Driver.
  Do not pick a webcam or other device with a similar interface name.
* **wdi-simple** (scripted, the libwdi engine behind Zadig): pass a copy you trust and its hash, and the script installs and
  reads the result back:

  ```powershell
  powershell -ExecutionPolicy Bypass -File validation\hw\setup-windows.ps1 `
    -WdiSimple <path>\wdi-simple.exe -WdiSimpleSha256 <sha256> -RtlSdrDir <tools>\x64
  ```

Finish with the `-CheckOnly` run again. Exit code 0 with `rtl_test: Found ... tuner` means the machine is ready.

## 5. First captures

Follow `CAPTURE.md` for the noise (terminated input) and broadcast FM recordings, and record the device, antenna and location
class (not the location) in each `.sigmf-meta` file. A second dongle gives an independent clock error: run `pnpm hw:clockmap`
(`ROUND2.md` section 10) on it and compare with the first device's.

## 6. HackRF One instead of an RTL2832U dongle

The harness reads HackRF One recordings too (SigMF `ci8`). Steps 1 and 2 are the same. Then:

* Tools: `hackrf_info.exe` and `hackrf_transfer.exe` from a HackRF host tools build for Windows, in a tools folder outside the
  repository. Record where they came from and their SHA-256.
* Driver check, receive only (`hackrf_info` reads the board identity and nothing else):

  ```powershell
  powershell -ExecutionPolicy Bypass -File validation\hw\setup-windows.ps1 -CheckOnly -Vid 1D50 -ProductId 6089 -HackRfDir <tools>
  ```

  If the driver line reads `ACTION`, bind WinUSB with Zadig as in step 4, picking the entry whose USB ID reads `1D50 6089`.
* Captures: the HackRF section at the end of `CAPTURE.md`.
