import { DspError } from '@rftk/dsp-types';

/** Random access to dataset bytes, from a file path, a Blob or memory. */
export interface ByteSource {
  size(): Promise<number>;
  read(offset: number, length: number): Promise<Uint8Array>;
  /** Streams the whole content through SHA-512 and returns lowercase hex. */
  sha512(): Promise<string>;
  close(): Promise<void>;
}

const hex = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

export function memorySource(bytes: Uint8Array): ByteSource {
  return {
    size: async () => bytes.length,
    read: async (o, l) => bytes.subarray(o, o + l),
    sha512: async () => hex(new Uint8Array(await crypto.subtle.digest('SHA-512', bytes as never))),
    close: async () => {},
  };
}

export function blobSource(blob: Blob): ByteSource {
  return {
    size: async () => blob.size,
    read: async (o, l) => new Uint8Array(await blob.slice(o, o + l).arrayBuffer()),
    sha512: async () => hex(new Uint8Array(await crypto.subtle.digest('SHA-512', await blob.arrayBuffer()))),
    close: async () => {},
  };
}

export function pathSource(path: string | URL): ByteSource {
  let handle: import('node:fs/promises').FileHandle | null = null;
  const open = async () => {
    if (handle === null) {
      const fs = await import('node:fs/promises');
      try {
        handle = await fs.open(path, 'r');
      } catch (e) {
        throw new DspError('SourceFailed', `cannot open ${String(path)}: ${(e as Error).message}`);
      }
    }
    return handle;
  };
  return {
    size: async () => (await (await open()).stat()).size,
    read: async (o, l) => {
      const h = await open();
      const buf = new Uint8Array(l);
      let got = 0;
      while (got < l) {
        const r = await h.read(buf, got, l - got, o + got);
        if (r.bytesRead === 0) break;
        got += r.bytesRead;
      }
      return got === l ? buf : buf.subarray(0, got);
    },
    sha512: async () => {
      const { createHash } = await import('node:crypto');
      const h = await open();
      const hash = createHash('sha512');
      const buf = new Uint8Array(1 << 20);
      for (let pos = 0; ; ) {
        const r = await h.read(buf, 0, buf.length, pos);
        if (r.bytesRead === 0) break;
        hash.update(buf.subarray(0, r.bytesRead));
        pos += r.bytesRead;
      }
      return hash.digest('hex');
    },
    close: async () => {
      const h = handle;
      handle = null;
      await h?.close();
    },
  };
}

export function toByteSource(x: string | URL | Blob | Uint8Array | ByteSource): ByteSource {
  if (typeof x === 'string' || x instanceof URL) return pathSource(x);
  if (x instanceof Uint8Array) return memorySource(x);
  if (typeof Blob !== 'undefined' && x instanceof Blob) return blobSource(x);
  return x as ByteSource;
}
