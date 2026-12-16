import { WasmBackend, type WasmPipeline } from '@rftk/dsp-wasm';
import type { FromWorker, ToWorker, WorkerInit } from './protocol.js';
import { RingConsumer } from './ring.js';

/** What a Worker global (or a worker_threads port wrapped by the caller) provides. */
export interface WorkerPort {
  postMessage(msg: FromWorker, transfer?: Transferable[]): void;
  onmessage: ((ev: { data: ToWorker }) => void) | null;
}

/**
 * Dedicated-Worker side of the transport. In 'sab' mode it drains the shared ring with a non-blocking wait so that 'stop' and
 * the abort flag are both honoured; in 'transfer' mode frames arrive as messages and the buffer goes back to the pool.
 */
export function runWorker(port: WorkerPort, isolated: boolean): void {
  let pipe: WasmPipeline | null = null;
  let init: WorkerInit | null = null;
  let ring: RingConsumer | null = null;
  let outSeq = 0;
  let processedFrames = 0;
  let processedSamples = 0n;
  let stopping = false;
  let stopped = false;
  let aborting = false;
  let queue: Promise<void> = Promise.resolve();
  const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

  const finish = (reason: 'stop' | 'abort' | 'closed' | 'error', message?: string) => {
    if (stopped) return;
    stopped = true;
    pipe?.dispose();
    pipe = null;
    port.postMessage({
      type: 'stopped',
      reason,
      processedFrames,
      processedSamples: processedSamples.toString(),
      ...(message ? { message } : {}),
    });
  };

  const handle = async (bytes: Uint8Array, start: bigint, samples: number) => {
    if (!pipe || !init) return;
    if (init.debug?.delayMs) await sleep(init.debug.delayMs);
    pipe.process(bytes, start);
    processedFrames++;
    processedSamples += BigInt(samples);
    for (const f of pipe.drain()) {
      const seq = outSeq++;
      const skip = init.debug?.skipOutputEvery;
      if (skip && (seq + 1) % skip === 0) continue; // fault injection: output produced but never delivered
      port.postMessage(
        {
          type: 'spectrum',
          outSeq: seq,
          segment: f.segment.toString(),
          first: f.firstSample.toString(),
          last: f.lastSample.toString(),
          framesAveraged: f.framesAveraged,
          dbfs: f.dbfs.buffer as ArrayBuffer,
        },
        [f.dbfs.buffer],
      );
    }
    const crash = init.debug?.crashAfterFrames;
    if (crash && processedFrames >= crash) throw new Error('injected worker crash');
  };

  const ringLoop = async () => {
    const r = ring!;
    for (;;) {
      if (r.aborted) return finish('abort');
      const f = r.read();
      if (f) {
        await handle(f.bytes, f.startSample, f.sampleCount);
        continue;
      }
      if (stopping) return finish('stop');
      const w = await r.waitAsync(100);
      if (w === 'abort') return finish('abort');
      if (w === 'closed' && r.queued() === 0) return finish('closed');
    }
  };

  port.onmessage = (ev) => {
    const m = ev.data;
    void (async () => {
      try {
        if (m.type === 'init') {
          init = m.init;
          const be = await WasmBackend.load(
            init.variant,
            new Uint8Array(init.wasmBytes),
            init.expectedSha256 ? { expectedSha256: init.expectedSha256 } : {},
          );
          pipe = be.createPipeline({ ...init.pipeline, blockSamples: 4096 });
          if (init.mode === 'sab') {
            if (!init.ring) throw new Error("mode 'sab' needs a ring");
            ring = new RingConsumer(init.ring);
          }
          port.postMessage({
            type: 'ready',
            abi: be.capabilities.abi,
            variant: be.variant,
            simd: be.simd,
            buildInfo: be.buildInfo,
            sha256: be.sha256,
            isolated,
          });
          if (ring) void ringLoop().catch((e) => finish('error', String(e)));
        } else if (m.type === 'iq') {
          if (!pipe || !init) return;
          const bytes = new Uint8Array(m.buf, 0, m.bytes);
          // Frames are processed strictly in arrival order even when a handler awaits (fault-injected delay).
          const run = queue.then(async () => {
            if (stopped || aborting) return;
            try {
              await handle(bytes, BigInt(m.start), m.samples);
            } finally {
              port.postMessage({ type: 'recycle', id: m.id, buf: m.buf }, [m.buf]);
            }
          });
          queue = run.catch(() => undefined);
          await run;
        } else if (m.type === 'abort') {
          aborting = true;
          queue = queue.then(() => finish('abort'));
        } else if (m.type === 'stop') {
          stopping = true;
          if (!ring) {
            queue = queue.then(() => finish('stop'));
          } else Atomics.notify(new Int32Array(init!.ring!, 0, 16), 0);
        }
      } catch (e) {
        const code = (e as { code?: string }).code ?? 'InternalError';
        if (!pipe) port.postMessage({ type: 'init-error', code, message: String((e as Error).message ?? e) });
        else {
          port.postMessage({ type: 'error', code, message: String((e as Error).message ?? e) });
          finish('error', String((e as Error).message ?? e));
        }
      }
    })();
  };
}
