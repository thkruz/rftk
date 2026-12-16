// Spawns the producer and consumer workers around a shared ring and collects one result. Environment-neutral: the caller supplies `spawn`.
export interface WorkerLike { post(m: Record<string, unknown>): void; onMessage(cb: (m: Record<string, any>) => void): void; terminate(): void } // eslint-disable-line @typescript-eslint/no-explicit-any
export type Spawn = () => Promise<WorkerLike>;

const once = (w: WorkerLike, key: string) => new Promise<Record<string, any>>((res) => w.onMessage((m) => { if (m.done === key) res(m); })); // eslint-disable-line @typescript-eslint/no-explicit-any

export interface StreamCfg {
  impl: string; wasm?: ArrayBuffer; scenario: string; rate: number; block: number; queue: number; seconds: number; data: Uint8Array; // data = one block of fixture bytes
}
export async function runStream(spawn: Spawn, c: StreamCfg) {
  const bytes = 2 * c.block;
  const slotsSab = new SharedArrayBuffer(bytes * c.queue);
  const ctlSab = new SharedArrayBuffer(64);
  const arrSab = new SharedArrayBuffer(8 * c.queue);
  const cons = await spawn();
  const prod = await spawn();
  const d1 = once(cons, 'consumer');
  const d2 = once(prod, 'producer');
  const common = { slotsSab, ctlSab, arrSab, rate: c.rate, block: c.block, queue: c.queue, seconds: c.seconds, scenario: c.scenario, data: c.data.buffer.slice(c.data.byteOffset, c.data.byteOffset + bytes) };
  cons.post({ cmd: 'consumer', impl: c.impl, wasm: c.wasm, ...common });
  await new Promise((r) => setTimeout(r, 1500)); // consumer warm-up finishes before the first deadline
  prod.post({ cmd: 'producer', ...common });
  const [cr, pr] = await Promise.all([d1, d2]);
  cons.terminate();
  prod.terminate();
  if (cr.error || pr.error) throw new Error(String(cr.error ?? pr.error));
  const blocksArrived = pr.arrived as number;
  const blocksDropped = pr.dropped as number;
  const { done: _d, ...rest } = cr; void _d;
  return { ...rest, blocksArrived, blocksDropped, samplesLost: blocksDropped * c.block, lossFraction: blocksDropped / blocksArrived };
}

export async function runOnce(spawn: Spawn, key: string, msg: Record<string, unknown>) {
  const w = await spawn();
  const d = once(w, key);
  w.post(msg);
  const r = await d;
  w.terminate();
  if (r.error) throw new Error(String(r.error));
  const { done: _d, ...rest } = r; void _d;
  return rest;
}
