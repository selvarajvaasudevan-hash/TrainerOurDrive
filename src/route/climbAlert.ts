import { gradeAt, type Route } from './route';

export interface ClimbAlertOptions {
  /** Called with the text to announce. Defaults to beep + browser speech. */
  speak?: (text: string) => void;
  /**
   * Multiplier applied to every grade before it is compared or announced, read
   * fresh each call. Pass the trainer difficulty so the spoken number matches what
   * the rider feels (at 50% difficulty an 8% route climb is announced as 4%).
   */
  gradeScale?: () => number;
  /** Return false to mute. Read fresh each call. Defaults to the saved mute setting. */
  enabled?: () => boolean;
  /** Warn this many seconds before the climb starts, at the rider's current speed. */
  leadTimeS?: number;
  /** Never look ahead less than this, m (so slow riders still get a warning). */
  minLeadM?: number;
  /** The grade ahead must exceed the current grade by at least this, percentage points. */
  minRisePct?: number;
  /** ...and be at least this steep, %. */
  minGradePct?: number;
  /** Minimum seconds between announcements. */
  cooldownS?: number;
  /** Sampling step when scanning ahead, m. */
  scanStepM?: number;
  /** The announced grade is the steepest found this far beyond where the climb starts, m. */
  peakWindowM?: number;
  /** Below this speed (m/s) the rider is treated as stopped and nothing is announced. */
  minSpeedMs?: number;
}

let audioCtx: AudioContext | null = null;

/** Short tone, so riders with their head down notice before the voice starts. */
export function beep(): void {
  try {
    audioCtx ??= new AudioContext();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.frequency.value = 880;
    gain.gain.value = 0.15;
    osc.connect(gain).connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + 0.15);
  } catch {
    /* audio unavailable: speech alone is fine */
  }
}

export function speakText(text: string): void {
  if (typeof speechSynthesis === 'undefined') return;
  const u = new SpeechSynthesisUtterance(text);
  u.rate = 1.1;
  speechSynthesis.cancel(); // never queue stale messages
  speechSynthesis.speak(u);
}

/** A short beep, then the words, so a rider with their head down notices before it speaks. */
export function announce(text: string): void {
  beep();
  setTimeout(() => speakText(text), 250);
}

/** Silently unlocks audio and speech. Must run inside a user gesture (click, key press). */
export function unlockVoice(): void {
  try {
    audioCtx ??= new AudioContext();
    void audioCtx.resume();
  } catch {
    /* no audio: speech alone is fine */
  }
  if (typeof speechSynthesis !== 'undefined') {
    const quiet = new SpeechSynthesisUtterance(' ');
    quiet.volume = 0;
    speechSynthesis.speak(quiet); // some browsers only allow speech once something was spoken in a gesture
  }
}

let listening = false;

/**
 * Call once at startup. The first click or key press anywhere on the page unlocks
 * voice, so starts that aren't clicks (pedalling, the group countdown) can still
 * speak: the rider has always clicked something by then (connect trainer, join room).
 */
export function unlockVoiceOnFirstInteraction(): void {
  if (listening || typeof window === 'undefined') return;
  listening = true;
  // pointerup, not pointerdown: browsers only count some events as a user gesture.
  const events = ['pointerup', 'keydown'] as const;
  const unlock = () => {
    unlockVoice();
    for (const e of events) window.removeEventListener(e, unlock, true);
  };
  for (const e of events) window.addEventListener(e, unlock, true);
}

const MUTE_KEY = 'climbAlertMuted';

/** True when the rider has switched spoken climb warnings off (saved in this browser). */
export function isVoiceMuted(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setVoiceMuted(muted: boolean): void {
  try {
    localStorage.setItem(MUTE_KEY, muted ? '1' : '0');
  } catch {
    /* storage blocked: the setting just won't survive a reload */
  }
}

/** False in browsers that can't speak aloud. */
export const voiceSupported = (): boolean => typeof speechSynthesis !== 'undefined';

/** For a "Test voice" button (a click): plays the same beep and voice as a real warning. */
export function testVoice(): void {
  unlockVoice();
  announce('Climb ahead, 6 percent. Voice test.');
}

/**
 * Returns an update function to call about once a second with the rider's
 * distance along the route (m), speed (m/s) and a timestamp (ms).
 * Each rider runs their own instance, since riders are at different points.
 */
export function createClimbAlert(route: Route, options: ClimbAlertOptions = {}) {
  const {
    speak = announce,
    gradeScale = () => 1,
    enabled = () => !isVoiceMuted(),
    leadTimeS = 15,
    minLeadM = 60,
    minRisePct = 3,
    minGradePct = 1,
    cooldownS = 20,
    scanStepM = 10,
    peakWindowM = 250,
    minSpeedMs = 1,
  } = options;

  let armed = true;
  let lastAnnouncedMs = -Infinity;

  return function update(distanceM: number, speedMs: number, nowMs: number): void {
    if (speedMs < minSpeedMs || !enabled()) return;

    const scale = gradeScale();
    const felt = (d: number) => gradeAt(route, d) * scale; // what the trainer will feel

    const lead = Math.max(speedMs * leadTimeS, minLeadM);
    const end = Math.min(distanceM + lead, route.totalDistance);
    const threshold = Math.max(minGradePct, felt(distanceM) + minRisePct);

    // Scan the whole window, not just its far end, so a short steep ramp isn't skipped.
    let climbStart: number | null = null;
    for (let d = distanceM + scanStepM; d <= end; d += scanStepM) {
      if (felt(d) >= threshold) {
        climbStart = d;
        break;
      }
    }
    const climbAhead = climbStart !== null;
    let peak = 0;
    if (climbStart !== null) {
      // Report the steepest part just beyond the start, not the foot of the climb.
      const peakEnd = Math.min(climbStart + peakWindowM, route.totalDistance);
      for (let d = climbStart; d <= peakEnd; d += scanStepM) peak = Math.max(peak, felt(d));
    }

    if (!climbAhead) {
      armed = true; // the change has passed (or none ahead): ready for the next one
      return;
    }
    if (!armed || nowMs - lastAnnouncedMs < cooldownS * 1000) return;

    armed = false;
    lastAnnouncedMs = nowMs;
    speak(`Climb ahead, ${Math.round(peak)} percent`);
  };
}
