import { createHash, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { Sha256 } from './sha256';

const encode = (text: string) => new TextEncoder().encode(text);
const reference = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

describe('Sha256', () => {
  it.each([
    ['', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
    ['abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
    ['abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq', '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1'],
    ['abcdefghbcdefghicdefghijdefghijkefghijklfghijklmghijklmnhijklmnoijklmnopjklmnopqklmnopqrlmnopqrsmnopqrstnopqrstu', 'cf5b16a778af8380036ce59e7b0492370b249b11e8f07a51afac45037afee9d1'],
  ])('matches the published vector for %j', (text, digest) => {
    expect(new Sha256().update(encode(text)).hex()).toBe(digest);
  });

  it('matches one million a characters fed in uneven pieces', () => {
    const hash = new Sha256(); const piece = encode('a'.repeat(997)); let left = 1_000_000;
    while (left > 0) { const n = Math.min(left, piece.length); hash.update(piece.subarray(0, n)); left -= n; }
    expect(hash.hex()).toBe('cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0');
  });

  it.each([[1], [3], [55], [56], [63], [64], [65], [4096], [1_000_000]])('matches node:crypto when split every %i bytes', (step) => {
    const bytes = new Uint8Array(randomBytes(300_001)); const hash = new Sha256();
    for (let offset = 0; offset < bytes.length; offset += step) hash.update(bytes.subarray(offset, offset + step));
    expect(hash.hex()).toBe(reference(bytes));
  });

  it.each([0, 1, 55, 56, 63, 64, 119, 120, 128])('matches node:crypto for %i bytes', (length) => {
    const bytes = new Uint8Array(randomBytes(length));
    expect(new Sha256().update(bytes).hex()).toBe(reference(bytes));
  });
});
