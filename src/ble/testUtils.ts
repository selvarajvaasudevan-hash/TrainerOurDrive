/** Test helper: bytes → DataView, as delivered by characteristicvaluechanged. */
export const view = (bytes: number[]): DataView => new DataView(new Uint8Array(bytes).buffer);

/** A characteristic that records writes and optionally reacts to each one. */
export function fakeCharacteristic(onWrite?: (bytes: number[]) => void) {
  const writes: number[][] = [];
  const write = async (data: BufferSource) => {
    const bytes = Array.from(new Uint8Array(ArrayBuffer.isView(data) ? data.buffer : data));
    writes.push(bytes);
    onWrite?.(bytes);
  };
  const characteristic = {
    properties: { write: true },
    writeValueWithResponse: write,
    writeValueWithoutResponse: write,
  } as unknown as BluetoothRemoteGATTCharacteristic;
  return { characteristic, writes };
}

/** Wraps an 8-byte ANT+ data page in the ANT frame the Tacx FE-C characteristic sends. */
export function antFrame(page: number[]): DataView {
  const body = [0xa4, 0x09, 0x4e, 0x05, ...page];
  const checksum = body.reduce((acc, b) => acc ^ b, 0);
  return view([...body, checksum]);
}
