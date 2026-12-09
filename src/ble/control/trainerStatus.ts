import type { TrainerFeedback } from '../types';

/**
 * Words for the trainer status bits in FE-C page 25 (the high nibble of byte 6), for the log:
 * "resistance calibration required + user configuration required (bits 0x6)".
 */
export function describeStatusBits(fb: TrainerFeedback): string {
  const flags: string[] = [];
  if (fb.powerCalibrationRequired) flags.push('power calibration required');
  if (fb.resistanceCalibrationRequired) flags.push('resistance calibration required');
  if (fb.userConfigurationRequired) flags.push('user configuration required');
  const words = flags.length ? flags.join(' + ') : 'ok, nothing required';
  return `${words} (bits 0x${fb.statusBits.toString(16)})`;
}

/**
 * Page 25 arrives about four times a second. This says something only the first time a
 * connection sees a status and whenever it changes, so the log shows when the trainer loses its
 * configuration (after a reconnect, say) without a line per packet. One per connection.
 */
export class StatusWatcher {
  private last: number | null = null;

  /** The log line for this packet, or null when the status hasn't changed. */
  update(fb: TrainerFeedback): string | null {
    if (fb.statusBits === this.last) return null;
    this.last = fb.statusBits;
    return `status: ${describeStatusBits(fb)}`;
  }
}
