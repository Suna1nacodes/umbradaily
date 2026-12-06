// Synthesises the demo video's music bed and the game's own sound effects into one WAV, so the
// soundtrack needs no audio files or licences. The music dips while the narration speaks.
import fs from 'node:fs';

const RATE = 48000;
const TAU = Math.PI * 2;
const midi = (note) => 440 * 2 ** ((note - 69) / 12);

// E minor, so the game's G major chimes sit inside it. Each chord lasts one bar.
const BAR = 4;
const CHORDS = [
  { bass: 40, pad: [52, 55, 59, 66], arp: [64, 71, 67, 74] }, // Em9
  { bass: 36, pad: [48, 52, 55, 59], arp: [64, 67, 71, 72] }, // Cmaj7
  { bass: 43, pad: [50, 55, 59, 62], arp: [62, 67, 71, 74] }, // G
  { bass: 38, pad: [50, 57, 62, 64], arp: [62, 66, 69, 76] }, // Dadd9
];
// A sparse figure: [beat time in the bar, which arp note, velocity]
const FIGURE = [
  [0, 0, 1],
  [0.5, 2, 0.6],
  [1, 1, 0.8],
  [1.5, 3, 0.55],
  [2.5, 2, 0.7],
  [3, 1, 0.6],
];

const smooth = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

/** Adds fn(t) for t in [start, start + length) seconds, panned between left (-1) and right (1). */
function addVoice(left, right, start, length, pan, fn) {
  const from = Math.max(0, Math.floor(start * RATE));
  const to = Math.min(left.length, Math.floor((start + length) * RATE));
  const gl = Math.cos(((pan + 1) * Math.PI) / 4);
  const gr = Math.sin(((pan + 1) * Math.PI) / 4);
  for (let i = from; i < to; i++) {
    const value = fn(i / RATE - start);
    left[i] += value * gl;
    right[i] += value * gr;
  }
}

function pads(left, right, seconds) {
  const bars = Math.ceil(seconds / BAR) + 1;
  for (let bar = 0; bar < bars; bar++) {
    const chord = CHORDS[bar % CHORDS.length];
    const start = bar * BAR - 0.6; // swell in just before the bar
    const hold = BAR + 0.6;
    chord.pad.forEach((note, index) => {
      const f = midi(note);
      const pan = (index / (chord.pad.length - 1)) * 1.2 - 0.6;
      // Two slightly detuned copies give the pad slow movement
      for (const detune of [-0.0018, 0.0018]) {
        const w = TAU * f * (1 + detune);
        addVoice(left, right, start, hold + 2.4, pan + detune * 120, (t) => {
          const env = smooth(t / 1.6) * (t < hold ? 1 : Math.exp(-(t - hold) / 0.7));
          const p = w * t;
          return env * 0.03 * (Math.sin(p) + 0.32 * Math.sin(2 * p) + 0.1 * Math.sin(3 * p));
        });
      }
    });
    if (bar >= 1) {
      const w = TAU * midi(chord.bass);
      addVoice(left, right, bar * BAR, BAR + 1.5, 0, (t) => {
        const env = smooth(t / 0.25) * (t < BAR ? 1 : Math.exp(-(t - BAR) / 0.3));
        return env * 0.085 * (Math.sin(w * t) + 0.18 * Math.sin(2 * w * t));
      });
    }
  }
}

function arps(left, right, seconds) {
  const bars = Math.ceil(seconds / BAR);
  for (let bar = 1; bar < bars; bar++) {
    const chord = CHORDS[bar % CHORDS.length];
    FIGURE.forEach(([beat, which, velocity], step) => {
      const w = TAU * midi(chord.arp[which]);
      addVoice(left, right, bar * BAR + beat, 2.6, step % 2 ? 0.35 : -0.35, (t) => {
        const env = smooth(t / 0.006) * Math.exp(-t / 0.75);
        return env * velocity * 0.05 * (Math.sin(w * t) + 0.22 * Math.sin(2 * w * t) * Math.exp(-t / 0.2));
      });
    });
  }
}

/** A ping-pong echo, in place. */
function echo(left, right, leftDelay, rightDelay, feedback, mix) {
  const dl = Math.round(leftDelay * RATE);
  const dr = Math.round(rightDelay * RATE);
  const bl = new Float32Array(left.length);
  const br = new Float32Array(right.length);
  for (let i = 0; i < left.length; i++) {
    const fromRight = i >= dl ? br[i - dl] : 0;
    const fromLeft = i >= dr ? bl[i - dr] : 0;
    bl[i] = left[i] + fromRight * feedback;
    br[i] = right[i] + fromLeft * feedback;
    left[i] += fromRight * mix;
    right[i] += fromLeft * mix;
  }
}

/** A small Freeverb-style room, in place. */
function reverb(left, right, wet) {
  const scale = RATE / 44100;
  const combs = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
  const allpasses = [556, 441, 341, 225];
  for (const [channel, spread] of [
    [left, 0],
    [right, 23],
  ]) {
    const input = Float32Array.from(channel);
    const out = new Float32Array(channel.length);
    for (const length of combs) {
      const size = Math.round((length + spread) * scale);
      const buffer = new Float32Array(size);
      let index = 0;
      let store = 0;
      for (let i = 0; i < input.length; i++) {
        const y = buffer[index];
        store = y * 0.8 + store * 0.2;
        buffer[index] = input[i] * 0.015 + store * 0.84;
        out[i] += y;
        index = (index + 1) % size;
      }
    }
    for (const length of allpasses) {
      const size = Math.round((length + spread) * scale);
      const buffer = new Float32Array(size);
      let index = 0;
      for (let i = 0; i < out.length; i++) {
        const buffered = buffer[index];
        const x = out[i];
        out[i] = buffered - x;
        buffer[index] = x + buffered * 0.5;
        index = (index + 1) % size;
      }
    }
    for (let i = 0; i < channel.length; i++) channel[i] = input[i] + out[i] * wet;
  }
}

/** A one-pole low-pass with a slowly drifting cutoff, in place. */
function soften(left, right) {
  let yl = 0;
  let yr = 0;
  for (let i = 0; i < left.length; i++) {
    const cutoff = 1300 + 450 * Math.sin((TAU * 0.04 * i) / RATE);
    const a = 1 - Math.exp((-TAU * cutoff) / RATE);
    yl += a * (left[i] - yl);
    yr += a * (right[i] - yr);
    left[i] = yl;
    right[i] = yr;
  }
}

// The game's sounds, as src/client/game/audio.ts plays them, lifted to sit over the music.
const SOUND_GAIN = 3;
const triangle = (phase) => (2 / Math.PI) * Math.asin(Math.sin(phase));
function tone(left, right, at, frequency, offset, length, type, peak, glideTo) {
  let phase = 0;
  addVoice(left, right, at + offset, length + 0.05, 0, (t) => {
    const f = glideTo ? frequency * (glideTo / frequency) ** Math.min(1, t / length) : frequency;
    phase += (TAU * f) / RATE;
    const env = t < 0.02 ? 0.0001 * (peak / 0.0001) ** (t / 0.02) : t < length ? peak * (0.0001 / peak) ** ((t - 0.02) / (length - 0.02)) : 0;
    return SOUND_GAIN * env * (type === 'sine' ? Math.sin(phase) : triangle(phase));
  });
}
const SOUNDS = {
  hint: (l, r, at) => {
    tone(l, r, at, 523.25, 0, 0.22, 'sine', 0.08);
    tone(l, r, at, 392, 0.12, 0.3, 'sine', 0.07);
  },
  lock: (l, r, at) => tone(l, r, at, 330, 0, 0.4, 'triangle', 0.05, 660),
  clear: (l, r, at) => {
    tone(l, r, at, 98, 0, 0.5, 'sine', 0.12);
    [392, 493.88, 587.33, 783.99].forEach((f, i) => tone(l, r, at, f, 0.05 + i * 0.09, 1.3, 'triangle', 0.07));
  },
};

/** Music gain: full between lines, lowered while the narration speaks. */
function duck(left, right, speech, low) {
  const spans = speech.map(({ start, end }) => [start - 0.2, end + 0.3]).sort((a, b) => a[0] - b[0]);
  const down = 1 - Math.exp(-1 / (0.08 * RATE));
  const up = 1 - Math.exp(-1 / (0.45 * RATE));
  let gain = 1;
  let span = 0;
  for (let i = 0; i < left.length; i++) {
    const t = i / RATE;
    while (span < spans.length && spans[span][1] < t) span++;
    const speaking = span < spans.length && spans[span][0] <= t;
    const target = speaking ? low : 1;
    gain += (target - gain) * (target < gain ? down : up);
    left[i] *= gain;
    right[i] *= gain;
  }
}

function peakOf(left, right) {
  let peak = 0;
  for (let i = 0; i < left.length; i++) peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  return peak;
}

function writeWav(file, left, right) {
  const data = Buffer.alloc(left.length * 4);
  for (let i = 0; i < left.length; i++) {
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, left[i])) * 32767), i * 4);
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, right[i])) * 32767), i * 4 + 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(2, 22);
  header.writeUInt32LE(RATE, 24);
  header.writeUInt32LE(RATE * 4, 28);
  header.writeUInt16LE(4, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  fs.writeFileSync(file, Buffer.concat([header, data]));
}

/**
 * Writes the music and sound effects for a video of the given length.
 * speech: [{ start, end }] in seconds, where the narration speaks.
 * sounds: [{ kind: 'hint' | 'lock' | 'clear', at }] in seconds.
 */
export function renderSoundtrack(file, { seconds, speech = [], sounds = [] }) {
  const length = Math.ceil(seconds * RATE);
  const left = new Float32Array(length);
  const right = new Float32Array(length);

  pads(left, right, seconds);
  const al = new Float32Array(length);
  const ar = new Float32Array(length);
  arps(al, ar, seconds);
  echo(al, ar, 0.5, 0.75, 0.32, 0.4);
  for (let i = 0; i < length; i++) {
    left[i] += al[i];
    right[i] += ar[i];
  }
  soften(left, right);

  // Settle the bed at a fixed level, then dip it under the narration
  const bed = 0.22 / (peakOf(left, right) || 1);
  for (let i = 0; i < length; i++) {
    left[i] *= bed;
    right[i] *= bed;
  }
  duck(left, right, speech, 0.38);

  for (const { kind, at } of sounds) SOUNDS[kind]?.(left, right, at);
  reverb(left, right, 0.6);

  // Fade in and out
  const fadeIn = 1.5 * RATE;
  const fadeOut = 3 * RATE;
  for (let i = 0; i < length; i++) {
    const g = Math.min(1, i / fadeIn, (length - i) / fadeOut);
    left[i] *= g;
    right[i] *= g;
  }
  const peak = peakOf(left, right);
  if (peak > 0.95) {
    for (let i = 0; i < length; i++) {
      left[i] *= 0.95 / peak;
      right[i] *= 0.95 / peak;
    }
  }
  writeWav(file, left, right);
}
