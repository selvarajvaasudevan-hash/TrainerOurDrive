/** Expands a 16-bit Bluetooth SIG number to the full 128-bit UUID string Web Bluetooth uses. */
const sig = (n: number): string => `0000${n.toString(16).padStart(4, '0')}-0000-1000-8000-00805f9b34fb`;

export const SERVICE = {
  fitnessMachine: sig(0x1826),
  cyclingPower: sig(0x1818),
  heartRate: sig(0x180d),
  battery: sig(0x180f),
  deviceInformation: sig(0x180a),
  /** Tacx proprietary FE-C over BLE (ANT+ FE-C data pages tunnelled over BLE). */
  tacxFec: '6e40fec1-b5a3-f393-e0a9-e50e24dcca9e',
} as const;

export const CHARACTERISTIC = {
  // Fitness Machine
  indoorBikeData: sig(0x2ad2),
  fitnessMachineFeature: sig(0x2acc),
  fitnessMachineControlPoint: sig(0x2ad9),
  fitnessMachineStatus: sig(0x2ada),
  // Cycling Power
  cyclingPowerMeasurement: sig(0x2a63),
  // Heart Rate
  heartRateMeasurement: sig(0x2a37),
  // Device Information
  manufacturerName: sig(0x2a29),
  modelNumber: sig(0x2a24),
  firmwareRevision: sig(0x2a26),
  // Tacx FE-C: the trainer notifies on fec2 and accepts writes on fec3
  tacxFecRx: '6e40fec2-b5a3-f393-e0a9-e50e24dcca9e',
  tacxFecTx: '6e40fec3-b5a3-f393-e0a9-e50e24dcca9e',
} as const;

const SERVICE_NAMES: Record<string, string> = {
  [SERVICE.fitnessMachine]: 'Fitness Machine (FTMS)',
  [SERVICE.cyclingPower]: 'Cycling Power',
  [SERVICE.heartRate]: 'Heart Rate',
  [SERVICE.battery]: 'Battery',
  [SERVICE.deviceInformation]: 'Device Information',
  [SERVICE.tacxFec]: 'Tacx FE-C over BLE',
};

export function describeService(uuid: string): string {
  return SERVICE_NAMES[uuid.toLowerCase()] ?? uuid;
}
