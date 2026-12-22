# Inventory

`inventory.json` is the SignalRange migration map: which SignalRange calculation moves to which rftk function, with
the SignalRange source locations. It is kept for that purpose and is not deleted. It is **not** the validation
record. Status, sources, evidence and tolerances for rftk functions live in `docs/validation/matrix.json`, which
supersedes this inventory wherever the two overlap (statuses here are stale). `downlink-trace.md` is a
SignalRange downlink code trace; it refers to inventory ids.
