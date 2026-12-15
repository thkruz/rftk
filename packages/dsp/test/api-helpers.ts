import type { IqFrame } from '@rftk/dsp-types';
import type { Source } from '../src/index.js';

/** Wraps a source and lets a test edit or replace individual frames. */
export function tamper(src: Source, edit: (f: IqFrame, index: number) => IqFrame | null): Source {
  return {
    info: src.info,
    identity: src.identity,
    ...(src.inputSha256 ? { inputSha256: src.inputSha256 } : {}),
    frames(signal) {
      return (async function* () {
        let i = 0;
        for await (const f of src.frames(signal)) {
          const g = edit(f, i++);
          if (g) yield g;
        }
      })();
    },
  };
}
