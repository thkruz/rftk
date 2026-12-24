// Packs the package, installs the tarball into a throwaway project and checks ESM + CJS entry points and a benchmark value.
import { execSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const out = mkdtempSync(join(tmpdir(), 'rftk-pack-'));
try {
  const tgz = execSync(`pnpm pack --pack-destination "${out}"`, { cwd: root }).toString().trim().split('\n').pop();
  writeFileSync(join(out, 'package.json'), '{"name":"t","private":true,"type":"module"}');
  execSync(`npm install --no-audit --no-fund "${tgz}"`, { cwd: out, stdio: 'ignore' });
  writeFileSync(
    join(out, 'e.mjs'),
    "import {freeSpacePathLossDb} from '@thkruz/rftk'; import {ReceiverFrontend} from '@thkruz/rftk/rx-frontend'; if(typeof ReceiverFrontend!=='function') throw new Error('rx-frontend'); const v=freeSpacePathLossDb({distanceM:35786000,frequencyHz:4e9}); if(Math.abs(v-195.5632462003662)>1e-9) throw new Error(v); console.log('esm ok', v);",
  );
  writeFileSync(
    join(out, 'c.cjs'),
    "const {rainAttenuationP618}=require('@thkruz/rftk'); if(typeof rainAttenuationP618!=='function') throw new Error('cjs'); console.log('cjs ok');",
  );
  console.log(execSync('node e.mjs && node c.cjs', { cwd: out }).toString().trim());
} finally {
  rmSync(out, { recursive: true, force: true });
}
