import { create } from 'zustand';
import type { TrainerSession } from '@/ble/trainer';
import type {
  ConnectionStatus,
  ControlCapabilities,
  ControlMode,
  DeviceInfo,
  LogLevel,
  RiderWeights,
  TrainerData,
  TrainerFeedback,
  TrainerProtocol,
} from '@/ble/types';
import { type CalibrationState, idleCalibration } from '@/ble/control/calibration';
import { loadRider } from './rider';

/** A value plus when it arrived, so the UI can blank readings that go stale. */
export interface Reading {
  value: number;
  at: number;
}

export interface DeviceSlot {
  status: ConnectionStatus;
  name: string | null;
  error: string | null;
}

export interface TrainerSlot extends DeviceSlot {
  protocol: TrainerProtocol | null;
  services: string[];
  info: DeviceInfo;
  /** What this connection can command; null when read-only. */
  control: ControlCapabilities | null;
  /** Latest FE-C page 25 flags. */
  feedback: TrainerFeedback | null;
}

/** A command label and when it happened, e.g. "grade 4.5 %". */
export interface Stamp {
  label: string;
  at: number;
}

export interface ControlState {
  mode: ControlMode;
  gradePct: number;
  ergWatts: number;
  /** While easing into an ERG target, the watts being asked for right now; null otherwise. */
  ergNow: number | null;
  sent: Stamp | null;
  confirmed: Stamp | null;
  error: string | null;
}

export interface RawPacket {
  at: number;
  source: string;
  hex: string;
}

export interface LogEntry {
  at: number;
  level: LogLevel;
  message: string;
}

export type DeviceId = 'trainer' | 'hrm';

interface LiveState {
  trainer: TrainerSlot;
  hrm: DeviceSlot;
  control: ControlState;
  rider: RiderWeights;
  calibration: CalibrationState;

  power: Reading | null;
  power3s: Reading | null;
  cadence: Reading | null;
  /** m/s */
  speed: Reading | null;
  heartRate: Reading | null;
  /** Trainer notifications per second. */
  packetRate: Reading | null;

  /** Newest first. */
  packets: RawPacket[];
  /** Newest first. */
  log: LogEntry[];

  setStatus(id: DeviceId, status: ConnectionStatus): void;
  setError(id: DeviceId, error: string | null): void;
  setTrainerSession(session: TrainerSession): void;
  setHrmName(name: string | null): void;
  setTrainerFeedback(feedback: TrainerFeedback): void;
  setControl(patch: Partial<ControlState>): void;
  setCalibration(calibration: CalibrationState): void;
  setRider(rider: RiderWeights): void;
  ingestTrainer(data: TrainerData, packet: Omit<RawPacket, 'at'>): void;
  ingestHeartRate(heartRate: number, packet: Omit<RawPacket, 'at'>): void;
  addLog(level: LogLevel, message: string): void;
}

const MAX_PACKETS = 30;
const MAX_LOG = 150;
const POWER_WINDOW_MS = 3000;
const RATE_WINDOW_MS = 2000;

// Rolling windows live outside React state: they change on every packet but
// only their summaries are rendered.
let powerSamples: Reading[] = [];
let packetTimes: number[] = [];

const emptyTrainer: TrainerSlot = {
  status: 'disconnected',
  name: null,
  error: null,
  protocol: null,
  services: [],
  info: {},
  control: null,
  feedback: null,
};

export const initialControl: ControlState = {
  mode: 'off',
  gradePct: 0,
  ergWatts: 150,
  ergNow: null,
  sent: null,
  confirmed: null,
  error: null,
};

const sameFeedback = (a: TrainerFeedback | null, b: TrainerFeedback): boolean =>
  a !== null &&
  a.targetPowerLimit === b.targetPowerLimit &&
  a.powerCalibrationRequired === b.powerCalibrationRequired &&
  a.resistanceCalibrationRequired === b.resistanceCalibrationRequired &&
  a.userConfigurationRequired === b.userConfigurationRequired &&
  a.statusBits === b.statusBits;

export const useLive = create<LiveState>()((set) => ({
  trainer: emptyTrainer,
  hrm: { status: 'disconnected', name: null, error: null },
  control: initialControl,
  rider: loadRider(),
  calibration: idleCalibration,
  power: null,
  power3s: null,
  cadence: null,
  speed: null,
  heartRate: null,
  packetRate: null,
  packets: [],
  log: [],

  setStatus: (id, status) =>
    set((s) => ({ [id]: { ...s[id], status, error: status === 'connecting' ? null : s[id].error } })),

  setError: (id, error) => set((s) => ({ [id]: { ...s[id], error } })),

  setTrainerSession: (session) =>
    set((s) => ({
      trainer: {
        ...s.trainer,
        name: session.name,
        protocol: session.protocol,
        services: session.services,
        info: session.info,
        control: session.control,
        feedback: null,
      },
    })),

  setHrmName: (name) => set((s) => ({ hrm: { ...s.hrm, name } })),

  // Page 25 arrives about 4 times a second; only re-render when a flag changes.
  setTrainerFeedback: (feedback) =>
    set((s) => (sameFeedback(s.trainer.feedback, feedback) ? s : { trainer: { ...s.trainer, feedback } })),

  setControl: (patch) => set((s) => ({ control: { ...s.control, ...patch } })),

  setCalibration: (calibration) => set({ calibration }),

  setRider: (rider) => set({ rider }),

  ingestTrainer: (data, packet) =>
    set((s) => {
      const at = Date.now();
      const next: Partial<LiveState> = {};

      if (data.power !== undefined) {
        const value = Math.max(0, data.power);
        next.power = { value, at };
        powerSamples = [...powerSamples.filter((p) => at - p.at < POWER_WINDOW_MS), { value, at }];
        const avg = powerSamples.reduce((sum, p) => sum + p.value, 0) / powerSamples.length;
        next.power3s = { value: Math.round(avg), at };
      }
      if (data.cadence !== undefined) next.cadence = { value: data.cadence, at };
      if (data.speed !== undefined) next.speed = { value: data.speed, at };
      // A dedicated strap wins over HR relayed by the trainer.
      if (data.heartRate !== undefined && s.hrm.status !== 'connected') {
        next.heartRate = { value: data.heartRate, at };
      }

      packetTimes = [...packetTimes.filter((t) => at - t < RATE_WINDOW_MS), at];
      next.packetRate = { value: packetTimes.length / (RATE_WINDOW_MS / 1000), at };
      next.packets = [{ at, ...packet }, ...s.packets].slice(0, MAX_PACKETS);
      return next;
    }),

  ingestHeartRate: (heartRate, packet) =>
    set((s) => {
      const at = Date.now();
      return {
        heartRate: { value: heartRate, at },
        packets: [{ at, ...packet }, ...s.packets].slice(0, MAX_PACKETS),
      };
    }),

  addLog: (level, message) =>
    set((s) => ({ log: [{ at: Date.now(), level, message }, ...s.log].slice(0, MAX_LOG) })),
}));
