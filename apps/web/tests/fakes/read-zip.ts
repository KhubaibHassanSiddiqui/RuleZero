// TEST ONLY. Reads a ZIP of stored entries through its central directory, as an unzip tool does,
// and checks every size, offset and checksum on the way.
import { crc32 } from '../../src/client/codegen/zip';

export interface ReadEntry {
  readonly name: string;
  readonly text: string;
}

export function readZip(bytes: Uint8Array): ReadEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (at: number) => view.getUint16(at, true);
  const u32 = (at: number) => view.getUint32(at, true);
  const check = (ok: boolean, what: string) => {
    if (!ok) throw new Error(`bad zip: ${what}`);
  };
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const end = bytes.length - 22;
  check(u32(end) === 0x06054b50, 'end record');
  const count = u16(end + 10);
  let at = u32(end + 16);
  check(at + u32(end + 12) === end, 'directory size');
  const entries: ReadEntry[] = [];
  for (let index = 0; index < count; index += 1) {
    check(u32(at) === 0x02014b50, 'directory entry');
    check(u16(at + 10) === 0, 'stored');
    const crc = u32(at + 16);
    const size = u32(at + 24);
    const nameLength = u16(at + 28);
    const local = u32(at + 42);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    check(u32(local) === 0x04034b50, 'local header');
    const start = local + 30 + u16(local + 26) + u16(local + 28);
    const data = bytes.subarray(start, start + size);
    check(data.length === size && crc32(data) === crc && u32(local + 14) === crc, `checksum of ${name}`);
    entries.push({ name, text: decoder.decode(data) });
    at += 46 + nameLength + u16(at + 30) + u16(at + 32);
  }
  check(at === end, 'directory end');
  return entries;
}
