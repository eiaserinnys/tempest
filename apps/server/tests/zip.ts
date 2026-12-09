import { expect } from 'vitest';

export type Entry = { name: string; data: Buffer };

export function readZip(zip: Buffer): Entry[] {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  expect(end).toBeGreaterThan(-1);
  const count = zip.readUInt16LE(end + 10); let at = zip.readUInt32LE(end + 16);
  const entries: Entry[] = [];
  for (let index = 0; index < count; index++) {
    expect(zip.readUInt32LE(at)).toBe(0x02014b50);
    const flags = zip.readUInt16LE(at + 8); const method = zip.readUInt16LE(at + 10); const size = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28); const extraLength = zip.readUInt16LE(at + 30); const commentLength = zip.readUInt16LE(at + 32); const local = zip.readUInt32LE(at + 42);
    expect(flags & 0x800).toBe(0x800);
    expect(method).toBe(0);
    const name = zip.subarray(at + 46, at + 46 + nameLength).toString('utf8');
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    entries.push({ name, data: zip.subarray(start, start + size) });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}
