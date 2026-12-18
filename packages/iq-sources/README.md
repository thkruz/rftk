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
