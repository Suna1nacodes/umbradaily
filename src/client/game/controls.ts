// Turning the relic: drag with momentum, two-finger twist, scroll wheel, keyboard and step buttons.
import { PITCH_LIMIT } from '../../shared/gate';
import type { HintMove, Pose } from '../../shared/gate';

export type Controls = {
  readonly pose: Pose;
  readonly dragging: boolean;
  /** Move the relic for one frame: momentum, held keys and held buttons. */
  update(dt: number): void;
  setPose(pose: Pose): void;
  /** Stop all input, for example once the gate is cleared. */
  lock(): void;
  /** One small step, from a button or a key press. */
  step(move: HintMove): void;
  hold(move: HintMove | null): void;
};

type Options = {
  spin: boolean;
  reducedMotion: boolean;
  onFirstInput(): void;
};

const STEP = 0.025; // radians per tap
const KEY_RATE = 1.0; // radians per second while a key is held
const SLOW_KEY_RATE = 0.22;
const HOLD_RATE = 0.45;
const MAX_SPEED = 7;

/** Progressive resistance past the tilt limit, so the edge feels soft rather than frozen. */
function rubberband(overshoot: number): number {
  const constant = 0.55;
  return (overshoot * constant) / (1 + constant * Math.abs(overshoot));
}

function delta(move: HintMove): Pose {
  switch (move) {
    case 'turn-left':
      return { yaw: -1, pitch: 0, roll: 0 };
    case 'turn-right':
      return { yaw: 1, pitch: 0, roll: 0 };
    case 'tilt-up':
      return { yaw: 0, pitch: -1, roll: 0 };
    case 'tilt-down':
      return { yaw: 0, pitch: 1, roll: 0 };
    case 'spin-left':
      return { yaw: 0, pitch: 0, roll: 1 };
    case 'spin-right':
      return { yaw: 0, pitch: 0, roll: -1 };
  }
}

const KEY_MOVES: Record<string, HintMove> = {
  ArrowLeft: 'turn-left',
  ArrowRight: 'turn-right',
  ArrowUp: 'tilt-up',
  ArrowDown: 'tilt-down',
  q: 'spin-left',
  Q: 'spin-left',
  e: 'spin-right',
  E: 'spin-right',
};

export function createControls(surface: HTMLElement, start: Pose, options: Options): Controls {
  const pose: Pose = { ...start };
  let rawPitch = pose.pitch; // pitch before rubber-banding, while dragging
  const velocity: Pose = { yaw: 0, pitch: 0, roll: 0 };
  const pointers = new Map<number, { x: number; y: number }>();
  let history: Array<{ t: number; yaw: number; pitch: number }> = [];
  let twistAngle: number | null = null;
  let locked = false;
  let started = false;
  const heldKeys = new Set<HintMove>();
  let slow = false;
  let heldButton: HintMove | null = null;

  const firstInput = () => {
    if (!started) {
      started = true;
      options.onFirstInput();
    }
  };

  const sensitivity = () => 2.8 / Math.max(240, Math.min(surface.clientWidth, surface.clientHeight));

  const twist = () => {
    const [a, b] = [...pointers.values()];
    return a && b ? Math.atan2(b.y - a.y, b.x - a.x) : null;
  };

  surface.addEventListener('pointerdown', (event) => {
    if (locked) return;
    surface.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    velocity.yaw = velocity.pitch = velocity.roll = 0;
    rawPitch = pose.pitch;
    history = [{ t: event.timeStamp, yaw: pose.yaw, pitch: pose.pitch }];
    twistAngle = pointers.size === 2 ? twist() : null;
    firstInput();
  });

  surface.addEventListener('pointermove', (event) => {
    const last = pointers.get(event.pointerId);
    if (!last || locked) return;
    const dx = event.clientX - last.x;
    const dy = event.clientY - last.y;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

    if (pointers.size >= 2) {
      // Twisting two fingers spins the relic around the lamp's beam
      const angle = twist();
      if (angle !== null && twistAngle !== null && options.spin) {
        let change = angle - twistAngle;
        if (change > Math.PI) change -= Math.PI * 2;
        if (change < -Math.PI) change += Math.PI * 2;
        pose.roll -= change;
      }
      twistAngle = angle;
      return;
    }

    const k = sensitivity();
    pose.yaw += dx * k;
    rawPitch += dy * k;
    const over = Math.abs(rawPitch) - PITCH_LIMIT;
    pose.pitch = over > 0 ? Math.sign(rawPitch) * (PITCH_LIMIT + rubberband(over)) : rawPitch;
    history.push({ t: event.timeStamp, yaw: pose.yaw, pitch: pose.pitch });
    if (history.length > 8) history.shift();
  });

  const release = (event: PointerEvent) => {
    if (!pointers.delete(event.pointerId)) return;
    twistAngle = pointers.size === 2 ? twist() : null;
    if (pointers.size > 0 || locked) return;
    // Hand the finger's speed to the relic so it keeps turning, then slows
    const now = event.timeStamp;
    const recent = history.filter((h) => now - h.t < 90);
    const first = recent[0];
    const last = recent[recent.length - 1];
    if (first && last && last.t > first.t && !options.reducedMotion) {
      const seconds = (last.t - first.t) / 1000;
      velocity.yaw = Math.max(-MAX_SPEED, Math.min(MAX_SPEED, (last.yaw - first.yaw) / seconds));
      velocity.pitch = Math.max(-MAX_SPEED, Math.min(MAX_SPEED, (last.pitch - first.pitch) / seconds));
    }
  };
  surface.addEventListener('pointerup', release);
  surface.addEventListener('pointercancel', release);

  surface.addEventListener(
    'wheel',
    (event) => {
      if (locked) return;
      event.preventDefault();
      firstInput();
      const amount = Math.max(-60, Math.min(60, event.deltaY)) * 0.004;
      if (options.spin) pose.roll -= amount;
      else pose.yaw += amount;
    },
    { passive: false }
  );

  surface.addEventListener('keydown', (event) => {
    const move = KEY_MOVES[event.key];
    if (!move || locked) return;
    if (!options.spin && move.startsWith('spin')) return;
    event.preventDefault();
    slow = event.shiftKey;
    if (!event.repeat) controls.step(move);
    heldKeys.add(move);
  });
  surface.addEventListener('keyup', (event) => {
    const move = KEY_MOVES[event.key];
    if (move) heldKeys.delete(move);
    slow = event.shiftKey;
  });
  surface.addEventListener('blur', () => heldKeys.clear());

  const apply = (move: HintMove, amount: number) => {
    const d = delta(move);
    pose.yaw += d.yaw * amount;
    pose.pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, pose.pitch + d.pitch * amount));
    pose.roll += d.roll * amount;
  };

  const controls: Controls = {
    get pose() {
      return pose;
    },
    get dragging() {
      return pointers.size > 0;
    },
    update(dt) {
      if (locked) return;
      if (pointers.size === 0) {
        // Momentum that fades like a real object slowing down
        const decay = Math.exp(-dt / 0.16);
        pose.yaw += velocity.yaw * dt;
        pose.pitch += velocity.pitch * dt;
        velocity.yaw *= decay;
        velocity.pitch *= decay;
        if (Math.abs(velocity.yaw) < 0.01) velocity.yaw = 0;
        if (Math.abs(velocity.pitch) < 0.01) velocity.pitch = 0;
        // Spring back inside the tilt limit
        const limit = Math.sign(pose.pitch) * PITCH_LIMIT;
        if (Math.abs(pose.pitch) > PITCH_LIMIT) {
          velocity.pitch = 0;
          pose.pitch += (limit - pose.pitch) * Math.min(1, dt * 14);
        }
      }
      const rate = slow ? SLOW_KEY_RATE : KEY_RATE;
      for (const move of heldKeys) apply(move, rate * dt);
      if (heldButton) apply(heldButton, HOLD_RATE * dt);
    },
    setPose(next) {
      pose.yaw = next.yaw;
      pose.pitch = next.pitch;
      pose.roll = next.roll;
      rawPitch = next.pitch;
      velocity.yaw = velocity.pitch = velocity.roll = 0;
    },
    lock() {
      locked = true;
      heldKeys.clear();
      heldButton = null;
      pointers.clear();
      velocity.yaw = velocity.pitch = velocity.roll = 0;
    },
    step(move) {
      if (locked) return;
      firstInput();
      apply(move, STEP);
    },
    hold(move) {
      if (locked) return;
      heldButton = move;
      if (move) firstInput();
    },
  };
  return controls;
}
