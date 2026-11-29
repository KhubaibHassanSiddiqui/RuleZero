// A minimal ZIP writer: stored (uncompressed) entries, which every unzip tool reads. Written here to
// avoid a dependency for five small text files. Timestamps are fixed, so equal content gives equal
// bytes.

export interface ZipEntry {
  /** A fixed ASCII filename without folders. */
  readonly name: string;
  readonly text: string;
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** 1980-01-01 00:00, the earliest date the format can hold. */
const DOS_TIME = 0;
const DOS_DATE = 0x21;
const VERSION = 20;

const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

/** Little-endian fields: a number is 16 bits, and `[number]` is 32 bits. */
function record(fields: readonly (number | readonly [number])[], tail: Uint8Array): Uint8Array {
  const size = fields.reduce<number>((total, field) => total + (typeof field === 'number' ? 2 : 4), 0);
  const bytes = new Uint8Array(size + tail.length);
  const view = new DataView(bytes.buffer);
  let at = 0;
  for (const field of fields) {
    if (typeof field === 'number') {
      view.setUint16(at, field, true);
      at += 2;
    } else {
      view.setUint32(at, field[0], true);
      at += 4;
    }
  }
  bytes.set(tail, at);
  return bytes;
}

function concat(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.length;
  }
  return bytes;
}

export function createZip(entries: readonly ZipEntry[]): Uint8Array<ArrayBuffer> {
  if (new Set(entries.map((entry) => entry.name)).size !== entries.length) throw new Error('duplicate entry name');
  const encoder = new TextEncoder();
  const local: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    if (!SAFE_NAME.test(entry.name)) throw new Error('unsafe entry name');
    const name = encoder.encode(entry.name);
    const data = encoder.encode(entry.text);
    const sizes = [[crc32(data)], [data.length], [data.length]] as const;
    // version, flags, method 0 (stored), time, date, crc, sizes, name length, extra length
    const header = record([[0x04034b50], VERSION, 0, 0, DOS_TIME, DOS_DATE, ...sizes, name.length, 0], name);
    local.push(header, data);
    central.push(
      record(
        [[0x02014b50], VERSION, VERSION, 0, 0, DOS_TIME, DOS_DATE, ...sizes, name.length, 0, 0, 0, 0, [0], [offset]],
        name,
      ),
    );
    offset += header.length + data.length;
  }
  const directory = concat(central);
  const end = record([[0x06054b50], 0, 0, entries.length, entries.length, [directory.length], [offset], 0], new Uint8Array());
  return concat([...local, directory, end]);
}
