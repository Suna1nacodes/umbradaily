// Small synthesised sounds, so the game ships no audio files. Each sound marks one meaningful
// moment: a hint, the shadow locking in and the gate clearing.

export type Sound = {
  readonly muted: boolean;
  setMuted(muted: boolean): void;
  /** Create the audio context. Browsers only allow it after a tap or key press. */
  unlock(): void;
  hint(): void;
  lock(): void;
  clear(): void;
};

const STORAGE_KEY = 'umbra:muted';

function readMuted(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function createSound(): Sound {
  let ctx: AudioContext | null = null;
  let muted = readMuted();

  const tone = (frequency: number, at: number, length: number, type: OscillatorType, peak: number, glideTo?: number) => {
    if (!ctx || muted) return;
    const start = ctx.currentTime + at;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(frequency, start);
    if (glideTo) osc.frequency.exponentialRampToValueAtTime(glideTo, start + length);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(peak, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
    osc.connect(gain).connect(ctx.destination);
    osc.start(start);
    osc.stop(start + length + 0.05);
  };

  return {
    get muted() {
      return muted;
    },
    setMuted(next) {
      muted = next;
      try {
        localStorage.setItem(STORAGE_KEY, next ? '1' : '0');
      } catch {
        // Storage can be unavailable inside some webviews
      }
    },
    unlock() {
      if (ctx) {
        if (ctx.state === 'suspended') void ctx.resume();
        return;
      }
      try {
        ctx = new AudioContext();
      } catch {
        ctx = null;
      }
    },
    hint() {
      tone(523.25, 0, 0.22, 'sine', 0.08);
      tone(392, 0.12, 0.3, 'sine', 0.07);
    },
    lock() {
      tone(330, 0, 0.4, 'triangle', 0.05, 660);
    },
    clear() {
      tone(98, 0, 0.5, 'sine', 0.12);
      [392, 493.88, 587.33, 783.99].forEach((f, i) => tone(f, 0.05 + i * 0.09, 1.3, 'triangle', 0.07));
    },
  };
}
