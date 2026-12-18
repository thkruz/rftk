/**
 * Round 2 plan printer. Prints the measurement plan in ROUND2.md and the safety verdict for every point. It opens no port, spawns no
 * program and sends nothing to any device: the live runner was retired (last present in commit f7dd0b3).
 *
 *   pnpm hw:round2 -- --attenuation-db 60 [--only <text>] [--dry-run]
 *
 * --attenuation-db is required: the total attenuation in line as declared by the operator (a claim, not a measurement).
 * --only selects points whose id contains the text. --dry-run is accepted and changes nothing. The old --port, --rtl-sdr, --out and
 * --settle-ms options are refused.
 */
import { printPlan } from './round2.js';

const r = printPlan(process.argv.slice(2));
for (const l of r.stdout) console.log(l);
for (const l of r.stderr) console.error(l);
process.exit(r.code);
