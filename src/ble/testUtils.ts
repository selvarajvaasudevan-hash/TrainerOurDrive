/** Test helper: bytes → DataView, as delivered by characteristicvaluechanged. */
export const view = (bytes: number[]): DataView => new DataView(new Uint8Array(bytes).buffer);

/** Wraps an 8-byte ANT+ data page in the ANT frame the Tacx FE-C characteristic sends. */
export function antFrame(page: number[]): DataView {
  const body = [0xa4, 0x09, 0x4e, 0x05, ...page];
  const checksum = body.reduce((acc, b) => acc ^ b, 0);
  return view([...body, checksum]);
}
