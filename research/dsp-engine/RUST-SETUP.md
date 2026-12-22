# Rust toolchain for rftk-dsp (needs Ted's approval before anything is installed)

Nothing here has been installed. Disk sizes are estimates from memory of typical installs on Windows x64 and are
UNCONFIRMED; check with `du`/Explorer after install and correct this file.

## What is needed

| Item | Why | Approx disk |
|---|---|---|
| `rustup` + stable toolchain (`x86_64-pc-windows-msvc`) | compiler, cargo, std for native builds | 1.0 to 1.5 GB (in `%USERPROFILE%\.rustup`) |
| `wasm32-unknown-unknown` target | WebAssembly build | 50 to 100 MB |
| `wasm-bindgen-cli` (version must equal the `wasm-bindgen` crate version in Cargo.lock) | JS glue and the bindgen comparison column; the raw-export path does not need it | 20 to 40 MB binary; building it from source adds roughly 0.5 to 1 GB of cargo cache and target files |
| `wasm-pack` (optional alternative to the CLI above) | wrapper that downloads a matching wasm-bindgen | 20 to 40 MB |
| `wasm-opt` from binaryen (optional) | size and speed post-pass; part 2 reports with and without it | 30 to 80 MB |
| MSVC Build Tools | linker for the native target | already installed (Visual Studio Build Tools 2022); needs the "Desktop development with C++" workload (MSVC v143 + Windows 11 SDK). Verify with `where link.exe` in a Developer prompt, or `vswhere -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64`. |
| `napi-rs` CLI (`@napi-rs/cli`, npm) | only if the native Node addon candidate is built; installs via pnpm in the worktree | under 50 MB |

Total: plan for 2 to 3 GB on the drive that holds `%USERPROFILE%` (set `RUSTUP_HOME` and `CARGO_HOME` to `D:\` paths first if C: is tight).

## Install commands (PowerShell)

```powershell
# optional: keep the toolchain off C:
$env:RUSTUP_HOME = 'D:\rust\rustup'; $env:CARGO_HOME = 'D:\rust\cargo'
# 1. rustup and stable (minimal profile avoids docs, about 300 MB less)
winget install --id Rustlang.Rustup -e        # or download rustup-init.exe from https://rustup.rs
rustup default stable
rustup set profile minimal
rustup component add clippy rustfmt            # optional; part 2 lints with both
# 2. WASM target
rustup target add wasm32-unknown-unknown
# 3. wasm-bindgen CLI: pin to the crate version in rftk-dsp/Cargo.lock once part 2 has resolved it
cargo install wasm-bindgen-cli --version <same as Cargo.lock> --locked
#    or: cargo install wasm-pack --locked
# 4. optional post-optimiser
winget install --id WebAssembly.Binaryen -e    # package id to be confirmed; fallback: download a release zip from github.com/WebAssembly/binaryen
# 5. verify
rustc --version; cargo --version; rustup target list --installed
```

Part 2 first commands after approval, from `research/dsp-engine/rust`:

```powershell
cargo build --release                                   # native
cargo build --release --target wasm32-unknown-unknown   # WASM scalar
$env:RUSTFLAGS = '-C target-feature=+simd128'; cargo build --release --target wasm32-unknown-unknown   # WASM SIMD
```

Node 24 (V8 13.6) and current Chromium, Firefox and Safari all run WASM SIMD, so no flag is needed to execute the SIMD build.

## Uninstall

```powershell
rustup self uninstall          # removes rustup, cargo, all toolchains and targets under RUSTUP_HOME/CARGO_HOME
# if wasm-bindgen-cli or wasm-pack were installed with cargo install, they live in CARGO_HOME\bin and go with it
winget uninstall Rustlang.Rustup
winget uninstall WebAssembly.Binaryen          # if installed
Remove-Item -Recurse -Force D:\rust            # only if RUSTUP_HOME/CARGO_HOME were moved there
# project build output
Remove-Item -Recurse -Force research\dsp-engine\rust\target
```

Visual Studio Build Tools stay installed; they were already on the machine.

## Notes

- `rustup` adds `%CARGO_HOME%\bin` to the user PATH; uninstall reverts it.
- No network access is needed after install except `cargo fetch` for `wasm-bindgen` (the only crate dependency, optional feature).
- The skeleton in `rust/` is not compiled; expect part 2 to fix syntax slips first.
