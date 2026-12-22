// Environment-neutral RFXF v1 parser (Node and browser). Returns typed-array views into `ab`.
export function parseRfxf(ab: ArrayBuffer): Record<string, Uint8Array | Int8Array | Int16Array | Uint32Array | Float32Array | Float64Array> {
  const C = [Uint8Array, Int8Array, Int16Array, Uint32Array, Float32Array, Float64Array] as const;
  const dv = new DataView(ab);
  const out: Record<string, InstanceType<(typeof C)[number]>> = {};
  const count = dv.getUint32(8, true);
  let o = 16;
  for (let i = 0; i < count; i++) {
    const nb = dv.getUint32(o, true);
    const ctor = C[dv.getUint32(o + 4, true)] as (typeof C)[number];
    const n = Number(dv.getBigUint64(o + 8, true));
    const name = new TextDecoder().decode(new Uint8Array(ab, o + 16, nb));
    o += 16 + ((nb + 7) & ~7);
    out[name] = new ctor(ab, o, n) as InstanceType<(typeof C)[number]>;
    o += (n * ctor.BYTES_PER_ELEMENT + 7) & ~7;
  }
  return out;
}
