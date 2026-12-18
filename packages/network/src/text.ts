/** Small text helpers shared by the readers. Pure string functions. */
import { RftkDomainError } from '../../../src/core/validate';
import { NETWORK_MAX_TEXT_BYTES } from './trace';

/** Exact UTF-8 length of a string without allocating a byte array (lone surrogates count as 3 bytes, as U+FFFD). */
export function utf8Length(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) bytes += 1;
    else if (c < 0x800) bytes += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length && (text.charCodeAt(i + 1) & 0xfc00) === 0xdc00) {
      bytes += 4;
      i++;
    } else bytes += 3;
  }
  return bytes;
}

/**
 * Rejects non-strings and oversized text before anything is parsed or allocated. UTF-16 length is a lower bound on the
 * UTF-8 length, so a text longer than the limit in code units is refused without scanning it.
 */
export function requireBoundedText(what: string, text: unknown): string {
  if (typeof text !== 'string') throw new RftkDomainError(`${what}: input must be a string`);
  if (text.length > NETWORK_MAX_TEXT_BYTES || utf8Length(text) > NETWORK_MAX_TEXT_BYTES) {
    throw new RftkDomainError(`${what}: input is larger than ${NETWORK_MAX_TEXT_BYTES} bytes`);
  }
  return text;
}
