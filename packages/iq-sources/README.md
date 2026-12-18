# @rftk/iq-sources

IQ sources: deterministic synthetic, raw file, SigMF v1.2.6 reader, and the WebUSB radios (HackRF, RTL-SDR). Experimental.

## RTL-SDR over WebUSB (`RtlsdrWebusbSource`): receive-only

The driver can never turn on the bias tee (RTL2832U GPIO 0 on an RTL-SDR Blog V3), drive a GPIO high or write the EEPROM. All control writes pass `assertReceiveOnlyWrite`; the full list of what is refused is in its doc comment and in `CHANGELOG.md`.

- At start the driver reads the GPO register and sets `info.hardware.biasTeeObserved` (`'off' | 'on' | 'unknown'`) and `biasTeeForcedOff` (`'not-checked' | 'not-needed' | 'verified' | 'unverified' | 'still-on'`). If bit 0 reads high it clears only that bit and reads it back. If the state cannot be read, or the read-back fails or still shows the bit high, the start fails and the message says to unplug the radio. This also holds for a start that fails for another reason (for example an unsupported tuner): the failure path still attempts the check and reports it.
- What is reported is the GPO register latch, not the voltage on the antenna connector. Dongles with an always-on or hard-wired bias tee carry DC whatever the register says.
- Known limitation: because GPIO output control is removed, the KerberosSDR noise source and GPIO-switched features on other dongles are not available through this driver.
- `forceBiasTeeOff()` throws `UnsupportedOperation` while the source is stopped.
- Verified against a fake USB device only. No real radio has been used; whether GPO can be read before baseband init on real hardware is unknown.
- Mutation record: `MUTATIONS.md`.

## HackRF One over WebUSB (`HackrfWebusbSource`): receive-only

What the driver guarantees, and what it only commands:

- **Guarded transfers.** Every control transfer OUT passes `assertHackrfReceiveOnlyWrite` (exported): a closed allow-list of vendor requests, each limited to its receive-safe values: transceiver mode OFF or RECEIVE only, RF amp 0, antenna power 0, one user bias tee option value (RX direction cleared), the plain set-frequency request in range, sample rate 1 to 20 MS/s with divider 1, and the 16 baseband filter widths. Every control transfer IN passes `assertHackrfReceiveOnlyRead`: board id, version, state, and the LNA and VGA gain requests (gain rides in the index field, so range and step are checked there). Nothing else is reachable: no transmit, sweep or CPLD-update mode, no TX VGA gain, no explicit-frequency, flash, register, clock, Opera Cake or reset request, and no bulk OUT. Every field must be an integer from 0 to 65535; nothing is wrapped.
- **OFF first, then read back.** The first write after the interface is claimed is mode OFF, then antenna power off. The firmware applies a mode request asynchronously, so the driver reads the firmware's active mode (request 41, USB API 1.06 or later) until it is idle before it changes the sample rate, filter or frequency. A radio that never reports idle makes start fail with the radio left in OFF. After RECEIVE the mode is read back again; a transmit mode there fails the start and turns the radio off. On firmware too old to report the mode, start continues after the OFF is acknowledged and `safety.modeOffOutcome` is `'unverified'`. On firmware that should report it, a mode that cannot be read makes start fail.
- **Antenna power (bias tee) is commanded, never observed.** The firmware has no read for it. The driver sends antenna power 0 after OFF and before receive, again right after RECEIVE, and again at stop. The firmware's per-direction user option (request 48, USB API 1.08 or later, firmware `user_config.c`) can make entering receive switch the port on. On 1.08 or later the driver writes the receive option to CLEAR first. That option is RAM in the firmware (lost at power-off), but it is a setting other programs also see until the board is replugged. On earlier firmware, and in case the option write fails, a brief powered interval between RECEIVE and the second antenna-off write cannot be excluded. `safety.antennaPowerOff` is `'commanded'` or `'failed'`, and `safety.antennaPowerVerified` is always `false`.
- **Amp** is commanded off before receive on every start (`safety.ampOff`, `ampVerified: false`); the firmware has no read for it either. `info.hardware.ampEnabled` is kept for compatibility and only says the driver never enables the amp.
- **Exits.** stop, a failed start and a read-loop error all send OFF, antenna off and release the interface, each attempted whatever the others did; `safety.lastExitOff`, `lastExitAntennaOff` and `lastExitRelease` say what was accepted. Start and stop are serialised: a stop during start cancels it and waits for it, a second start while starting or stopping is refused.
- **Identity.** Only board ids 2 and 4 (HackRF One) are accepted. `requiredSerial` makes start refuse a device with another serial before anything is sent; `serial` exposes the serial.
- `safety` reports device state as far as the firmware reveals it, not the voltage on any connector. A PortaPack or other attached hardware that transmits on its own is outside what a USB driver can control.
- Verified against a fake USB device only (a scriptable model of the mode, antenna and option behaviour). No real radio has been used. Mutation record: `MUTATIONS-hackrf.md`.
