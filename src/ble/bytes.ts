/** Sequential little-endian reader over a DataView, as used by every BLE GATT payload. */
export class ByteReader {
  private offset: number;

  constructor(
    private readonly view: DataView,
    start = 0,
  ) {
    this.offset = start;
  }

  canRead(size: number): boolean {
    return this.offset + size <= this.view.byteLength;
  }

  skip(size: number): void {
    this.offset += size;
  }

  u8(): number {
    const v = this.view.getUint8(this.offset);
    this.offset += 1;
    return v;
  }

  u16(): number {
    const v = this.view.getUint16(this.offset, true);
    this.offset += 2;
    return v;
  }

  s16(): number {
    const v = this.view.getInt16(this.offset, true);
    this.offset += 2;
    return v;
  }

  u24(): number {
    const v = this.view.getUint16(this.offset, true) | (this.view.getUint8(this.offset + 2) << 16);
    this.offset += 3;
    return v;
  }

  u32(): number {
    const v = this.view.getUint32(this.offset, true);
    this.offset += 4;
    return v;
  }
}

/** A field in a flag-driven GATT payload: read it when present, otherwise skip `size` bytes. */
export type FieldStep = readonly [present: boolean, size: number, read?: (r: ByteReader) => void];

/**
 * Walks flag-driven fields in order. Stops at the first present field that
 * doesn't fit, so a truncated packet yields the fields before it instead of throwing.
 */
export function readFields(reader: ByteReader, steps: readonly FieldStep[]): void {
  for (const [present, size, read] of steps) {
    if (!present) continue;
    if (!reader.canRead(size)) return;
    if (read) read(reader);
    else reader.skip(size);
  }
}

export const isBitSet = (flags: number, bit: number): boolean => ((flags >> bit) & 1) === 1;

export function toHex(view: DataView): string {
  return Array.from(new Uint8Array(view.buffer, view.byteOffset, view.byteLength), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join(' ');
}
