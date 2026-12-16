/**
 * Serial adapter for the tinySA without a dependency. `serialport` is not in the lockfile; installing it is pending the owner's OK, and
 * this adapter is the stand-in: it reads and writes the device node as a plain file (`\\.\COM5` on Windows, `/dev/ttyACM0` on Linux).
 * USB CDC ignores the baud rate. On Linux set raw mode first: `stty -F /dev/ttyACM0 raw -echo`. Not exercised against hardware yet.
 */
import { createReadStream, createWriteStream } from 'node:fs';
import type { SerialLink } from './tinysa.js';

export function openFilePort(path: string): SerialLink {
  const rx = createReadStream(path);
  const tx = createWriteStream(path);
  let buf = '';
  let waiter: (() => void) | null = null;
  let failure: Error | null = null;
  rx.on('data', (d) => {
    buf += d.toString('latin1');
    waiter?.();
  });
  const fail = (e: Error) => {
    failure = e;
    waiter?.();
  };
  rx.on('error', fail);
  tx.on('error', fail);
  return {
    send: (line) =>
      new Promise((resolve, reject) => {
        buf = '';
        tx.write(`${line}\r`, (e) => (e ? reject(e) : resolve()));
      }),
    readUntil: (prompt, timeoutMs) =>
      new Promise((resolve, reject) => {
        const t = setTimeout(() => {
          waiter = null;
          reject(new Error(`timeout after ${timeoutMs} ms waiting for the tinySA prompt`));
        }, timeoutMs);
        const check = () => {
          if (failure) {
            clearTimeout(t);
            reject(failure);
          } else if (buf.includes(prompt)) {
            clearTimeout(t);
            waiter = null;
            const i = buf.indexOf(prompt) + prompt.length;
            const out = buf.slice(0, i);
            buf = buf.slice(i);
            resolve(out);
          }
        };
        waiter = check;
        check();
      }),
    close: () =>
      new Promise((resolve) => {
        rx.destroy();
        tx.end(() => resolve());
      }),
  };
}
