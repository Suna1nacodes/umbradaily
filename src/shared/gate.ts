// Everything that defines a daily gate: the relic, its poses, its shadow and the scoring rules.
//
// This file is plain math with no Three.js, so the game, the feed card, the server and the
// tests all compute the same shadow. Every relic part is convex, so its shadow on the wall is
// the convex hull of its projected corners, and the relic's shadow is the union of those hulls.

// ---------- Days ----------

/** Gate 1 opened on this UTC day. */
export const FIRST_GATE_DAY = '2026-11-26';
const DAY_MS = 86_400_000;

export function dayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function isDayKey(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
  );
}

export function addDays(day: string, days: number): string {
  return dayKey(new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS));
}

export function gateNumber(day: string): number {
  const diff = Date.parse(`${day}T00:00:00Z`) - Date.parse(`${FIRST_GATE_DAY}T00:00:00Z`);
  return Math.max(1, Math.round(diff / DAY_MS) + 1);
}

/** Milliseconds until the next UTC midnight, when the next gate opens. */
export function msUntilNextGate(now: number): number {
  return DAY_MS - (now % DAY_MS);
}

// ---------- Difficulty ----------

export type Difficulty = 'easy' | 'medium' | 'hard';

type DifficultyRules = {
  minParts: number;
  maxParts: number;
  /** Whether the relic can also spin around the light's axis. */
  spin: boolean;
  /** Shadow overlap (intersection over union) needed to clear the gate. */
  threshold: number;
  /** Clear times in seconds for ranks S, A, B, C and D. Slower is rank E. */
  rankLimits: [number, number, number, number, number];
  /** The "clear it quickly" quest. */
  quickSeconds: number;
};

export const DIFFICULTY: Record<Difficulty, DifficultyRules> = {
  easy: {
    minParts: 3,
    maxParts: 4,
    spin: false,
    threshold: 0.84,
    rankLimits: [20, 35, 60, 100, 150],
    quickSeconds: 30,
  },
  medium: {
    minParts: 4,
    maxParts: 6,
    spin: false,
    threshold: 0.85,
    rankLimits: [30, 50, 85, 130, 190],
    quickSeconds: 45,
  },
  hard: {
    minParts: 5,
    maxParts: 7,
    spin: true,
    threshold: 0.85,
    rankLimits: [45, 75, 120, 180, 260],
    quickSeconds: 70,
  },
};

/** Easy on Monday and Tuesday, medium Wednesday and Thursday, hard Friday to Sunday. */
export function difficultyFor(day: string): Difficulty {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  if (weekday === 1 || weekday === 2) return 'easy';
  if (weekday === 3 || weekday === 4) return 'medium';
  return 'hard';
}

// ---------- Random numbers (the same sequence on every device) ----------

export function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- Geometry ----------

export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number]; // x, y, z, w
export type Pose = { yaw: number; pitch: number; roll: number };

export type PartShape =
  | { kind: 'sphere'; radius: number }
  | { kind: 'cone'; radius: number; height: number; segments: number }
  | {
      kind: 'cylinder';
      radiusTop: number;
      radiusBottom: number;
      height: number;
      segments: number;
    }
  | { kind: 'box'; width: number; height: number; depth: number };

/** A part of the relic. Rotation is an XYZ Euler angle, the Three.js default order. */
export type Part = { shape: PartShape; position: Vec3; rotation: Vec3 };

export type Gate = {
  day: string;
  number: number;
  difficulty: Difficulty;
  /** Relic tint as an OKLCH hue in degrees. */
  hue: number;
  parts: Part[];
  /** Uniform scale applied to the whole relic. */
  scale: number;
  target: Pose;
  start: Pose;
  spin: boolean;
  threshold: number;
};

/** The wall spans -WALL_HALF to WALL_HALF on both axes. */
export const WALL_HALF = 2.5;
/** Shadow masks are MASK_SIZE x MASK_SIZE pixels, row 0 at the top of the wall. */
export const MASK_SIZE = 128;
/** Tilt is limited so the relic never flips over the top. */
export const PITCH_LIMIT = 1.4;
/** The relic is normalised so its bounding box diagonal is this long, which keeps every pose on the wall. */
const RELIC_DIAGONAL = 4.4;

const RELIC_HUES = [150, 45, 20, 285, 210, 330];

function quatFromAxisAngle(axis: Vec3, angle: number): Quat {
  const s = Math.sin(angle / 2);
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angle / 2)];
}

function quatMultiply(a: Quat, b: Quat): Quat {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    ax * bw + aw * bx + ay * bz - az * by,
    ay * bw + aw * by + az * bx - ax * bz,
    az * bw + aw * bz + ax * by - ay * bx,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

/** The relic's orientation for a pose: yaw first, then pitch, then roll around the light's axis. */
export function poseQuaternion(pose: Pose): Quat {
  const yaw = quatFromAxisAngle([0, 1, 0], pose.yaw);
  const pitch = quatFromAxisAngle([1, 0, 0], pose.pitch);
  const roll = quatFromAxisAngle([0, 0, 1], pose.roll);
  return quatMultiply(roll, quatMultiply(pitch, yaw));
}

type Mat3 = [number, number, number, number, number, number, number, number, number];

function quatToMat3(q: Quat): Mat3 {
  const [x, y, z, w] = q;
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
    2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
    2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y),
  ];
}

/** Matches Three.js `Euler` order 'XYZ', which is Rx * Ry * Rz. */
function eulerToMat3(r: Vec3): Mat3 {
  const a = Math.cos(r[0]), b = Math.sin(r[0]);
  const c = Math.cos(r[1]), d = Math.sin(r[1]);
  const e = Math.cos(r[2]), f = Math.sin(r[2]);
  return [
    c * e, -c * f, d,
    a * f + b * e * d, a * e - b * f * d, -b * c,
    b * f - a * e * d, b * e + a * f * d, a * c,
  ];
}

function apply(m: Mat3, v: Vec3): Vec3 {
  return [
    m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
    m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
    m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
  ];
}

function ringVertices(radius: number, y: number, segments: number): Vec3[] {
  const points: Vec3[] = [];
  for (let i = 0; i < segments; i++) {
    // Same angle convention as Three.js CylinderGeometry
    const theta = (i / segments) * Math.PI * 2;
    points.push([radius * Math.sin(theta), y, radius * Math.cos(theta)]);
  }
  return points;
}

/** Corner points of a part in its own space. Spheres are handled as circles instead. */
function partVertices(shape: PartShape): Vec3[] {
  switch (shape.kind) {
    case 'box': {
      const x = shape.width / 2, y = shape.height / 2, z = shape.depth / 2;
      const out: Vec3[] = [];
      for (const sx of [-x, x]) for (const sy of [-y, y]) for (const sz of [-z, z]) out.push([sx, sy, sz]);
      return out;
    }
    case 'cylinder':
      return [
        ...ringVertices(shape.radiusTop, shape.height / 2, shape.segments),
        ...ringVertices(shape.radiusBottom, -shape.height / 2, shape.segments),
      ];
    case 'cone':
      return [
        [0, shape.height / 2, 0],
        ...ringVertices(shape.radius, -shape.height / 2, shape.segments),
      ];
    case 'sphere':
      return [];
  }
}

// ---------- Building the gate ----------

type RawPart = Part;

function sphereExtents(r: number): Vec3[] {
  return [[-r, 0, 0], [r, 0, 0], [0, -r, 0], [0, r, 0], [0, 0, -r], [0, 0, r]];
}

function buildParts(rand: () => number, count: number): RawPart[] {
  const between = (min: number, max: number) => min + rand() * (max - min);
  const parts: RawPart[] = [];
  let px = 0, py = 0, pz = 0;
  for (let i = 0; i < count; i++) {
    px = Math.max(-0.9, Math.min(0.9, px + between(-0.75, 0.75)));
    py = Math.max(-0.9, Math.min(0.9, py + between(-0.75, 0.75)));
    pz = Math.max(-0.9, Math.min(0.9, pz + between(-0.75, 0.75)));
    const kind = Math.floor(rand() * 5);
    let shape: PartShape;
    if (kind === 0) {
      shape = { kind: 'sphere', radius: between(0.3, 0.5) };
    } else if (kind === 1) {
      shape = {
        kind: 'cone',
        radius: between(0.3, 0.45),
        height: between(0.7, 1.1),
        segments: 4 + Math.floor(rand() * 3),
      };
    } else if (kind === 2) {
      shape = {
        kind: 'cylinder',
        radiusTop: between(0.2, 0.35),
        radiusBottom: between(0.2, 0.35),
        height: between(0.8, 1.4),
        segments: 12,
      };
    } else if (kind === 3) {
      shape = {
        kind: 'box',
        width: between(0.35, 0.55),
        height: between(0.35, 0.55),
        depth: between(0.35, 0.55),
      };
    } else {
      const long = between(0.9, 1.6);
      const axis = Math.floor(rand() * 3);
      shape = {
        kind: 'box',
        width: axis === 0 ? long : 0.4,
        height: axis === 1 ? long : 0.4,
        depth: axis === 2 ? long : 0.4,
      };
    }
    parts.push({
      shape,
      position: [px, py, pz],
      rotation: [rand() * Math.PI, rand() * Math.PI, rand() * Math.PI],
    });
  }
  return parts;
}

/** Move the parts so the relic's bounding box is centred on the origin, and size it. */
function centreParts(parts: RawPart[]): { parts: Part[]; scale: number } {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const part of parts) {
    const m = eulerToMat3(part.rotation);
    const points =
      part.shape.kind === 'sphere'
        ? sphereExtents(part.shape.radius)
        : partVertices(part.shape).map((v) => apply(m, v));
    for (const p of points) {
      for (let k = 0; k < 3; k++) {
        const value = (p[k] ?? 0) + (part.position[k] ?? 0);
        if (value < (min[k] ?? 0)) min[k] = value;
        if (value > (max[k] ?? 0)) max[k] = value;
      }
    }
  }
  const centre: Vec3 = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
  const diagonal = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
  return {
    parts: parts.map((p) => ({
      ...p,
      position: [p.position[0] - centre[0], p.position[1] - centre[1], p.position[2] - centre[2]],
    })),
    scale: diagonal > 0 ? RELIC_DIAGONAL / diagonal : 1,
  };
}

const gateCache = new Map<string, Gate>();

/** The gate for a UTC day. Everyone gets the same relic, target pose and start pose. */
export function generateGate(day: string): Gate {
  const cached = gateCache.get(day);
  if (cached) return cached;

  const [y, m, d] = day.split('-').map(Number);
  const seed = (y ?? 0) * 10000 + (m ?? 0) * 100 + (d ?? 0);
  const rand = mulberry32(seed);
  const difficulty = difficultyFor(day);
  const rules = DIFFICULTY[difficulty];

  const hue = RELIC_HUES[Math.floor(rand() * RELIC_HUES.length)] ?? 285;
  const count = rules.minParts + Math.floor(rand() * (rules.maxParts - rules.minParts + 1));
  const { parts, scale } = centreParts(buildParts(rand, count));

  const gate: Gate = {
    day,
    number: gateNumber(day),
    difficulty,
    hue,
    parts,
    scale,
    target: { yaw: 0, pitch: 0, roll: 0 },
    start: { yaw: 0, pitch: 0, roll: 0 },
    spin: rules.spin,
    threshold: rules.threshold,
  };

  // Of four candidate poses, the one with the broadest shadow reads best on the wall
  let widest = -1;
  for (let i = 0; i < 4; i++) {
    const pose: Pose = {
      yaw: (rand() * 2 - 1) * 1.3,
      pitch: (rand() * 2 - 1) * 0.9,
      roll: rules.spin ? (rand() * 2 - 1) * 1.2 : 0,
    };
    const area = shadowMask(gate, pose).reduce((sum, v) => sum + v, 0);
    if (area > widest) {
      widest = area;
      gate.target = pose;
    }
  }
  const target = gate.target;

  // Start far enough away that the shadow is clearly wrong, picked the same way on every device
  const startRand = mulberry32(seed ^ 0x5bd1e995);
  const sign = () => (startRand() < 0.5 ? -1 : 1);
  let best: { pose: Pose; score: number } | null = null;
  for (let i = 0; i < 40; i++) {
    const pose: Pose = {
      yaw: target.yaw + sign() * (0.9 + startRand() * 0.9),
      pitch: Math.max(-1.2, Math.min(1.2, target.pitch + sign() * (0.5 + startRand() * 0.5))),
      roll: rules.spin ? target.roll + sign() * (0.6 + startRand() * 0.8) : 0,
    };
    const score = matchScore(gate, pose);
    if (!best || score < best.score) best = { pose, score };
    if (score < 0.35) break;
  }
  gate.start = best ? best.pose : target;

  gateCache.set(day, gate);
  return gate;
}

// ---------- Shadows ----------

export type Point = [number, number];
export type ShadowShape =
  | { type: 'polygon'; points: Point[] }
  | { type: 'circle'; x: number; y: number; r: number };

function cross(o: Point, a: Point, b: Point): number {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

function pushHull(chain: Point[], p: Point): void {
  for (;;) {
    const a = chain[chain.length - 2];
    const b = chain[chain.length - 1];
    if (!a || !b || cross(a, b, p) > 0) break;
    chain.pop();
  }
  chain.push(p);
}

/** Convex hull, counter-clockwise (Andrew's monotone chain). */
function convexHull(input: Point[]): Point[] {
  const points = [...input].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (points.length < 3) return points;
  const lower: Point[] = [];
  for (const p of points) pushHull(lower, p);
  const upper: Point[] = [];
  for (const p of [...points].reverse()) pushHull(upper, p);
  upper.pop();
  lower.pop();
  return lower.concat(upper);
}

/** The relic's shadow on the wall for a pose, one convex shape per part, in wall units. */
export function shadowShapes(gate: Gate, pose: Pose): ShadowShape[] {
  const rotation = quatToMat3(poseQuaternion(pose));
  const s = gate.scale;
  return gate.parts.map((part): ShadowShape => {
    const centre = apply(rotation, [part.position[0] * s, part.position[1] * s, part.position[2] * s]);
    if (part.shape.kind === 'sphere') {
      return { type: 'circle', x: centre[0], y: centre[1], r: part.shape.radius * s };
    }
    const local = eulerToMat3(part.rotation);
    const points = partVertices(part.shape).map((v): Point => {
      const p = apply(rotation, apply(local, [v[0] * s, v[1] * s, v[2] * s]));
      return [p[0] + centre[0], p[1] + centre[1]];
    });
    return { type: 'polygon', points: convexHull(points) };
  });
}

function insideConvex(points: Point[], x: number, y: number): boolean {
  if (points.length < 3) return false;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    if (!a || !b) return false;
    if ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]) < 0) return false;
  }
  return true;
}

/** Rasterise shadow shapes into a MASK_SIZE x MASK_SIZE grid. 1 means shadow. */
export function rasterize(shapes: ShadowShape[], size = MASK_SIZE): Uint8Array {
  const mask = new Uint8Array(size * size);
  const unit = (WALL_HALF * 2) / size;
  const toCol = (x: number) => (x + WALL_HALF) / unit - 0.5;
  const toRow = (y: number) => (WALL_HALF - y) / unit - 0.5;
  for (const shape of shapes) {
    let minX: number, maxX: number, minY: number, maxY: number;
    if (shape.type === 'circle') {
      minX = shape.x - shape.r; maxX = shape.x + shape.r;
      minY = shape.y - shape.r; maxY = shape.y + shape.r;
    } else {
      minX = Infinity; maxX = -Infinity; minY = Infinity; maxY = -Infinity;
      for (const [x, y] of shape.points) {
        minX = Math.min(minX, x); maxX = Math.max(maxX, x);
        minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      }
    }
    const c0 = Math.max(0, Math.floor(toCol(minX)));
    const c1 = Math.min(size - 1, Math.ceil(toCol(maxX)));
    const r0 = Math.max(0, Math.floor(toRow(maxY)));
    const r1 = Math.min(size - 1, Math.ceil(toRow(minY)));
    for (let row = r0; row <= r1; row++) {
      const y = WALL_HALF - (row + 0.5) * unit;
      for (let col = c0; col <= c1; col++) {
        const index = row * size + col;
        if (mask[index]) continue;
        const x = -WALL_HALF + (col + 0.5) * unit;
        const inside =
          shape.type === 'circle'
            ? (x - shape.x) ** 2 + (y - shape.y) ** 2 <= shape.r * shape.r
            : insideConvex(shape.points, x, y);
        if (inside) mask[index] = 1;
      }
    }
  }
  return mask;
}

export function shadowMask(gate: Gate, pose: Pose): Uint8Array {
  return rasterize(shadowShapes(gate, pose));
}

/** Intersection over union of two masks, from 0 (no overlap) to 1 (identical). */
export function overlap(a: Uint8Array, b: Uint8Array): number {
  let both = 0;
  let either = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i], y = b[i];
    if (x && y) both++;
    if (x || y) either++;
  }
  return either ? both / either : 0;
}

const targetMasks = new WeakMap<Gate, Uint8Array>();

export function targetMask(gate: Gate): Uint8Array {
  let mask = targetMasks.get(gate);
  if (!mask) {
    mask = shadowMask(gate, gate.target);
    targetMasks.set(gate, mask);
  }
  return mask;
}

/** How well a pose's shadow fills the target shadow, from 0 to 1. */
export function matchScore(gate: Gate, pose: Pose): number {
  return overlap(shadowMask(gate, pose), targetMask(gate));
}

/** Servers accept a clear slightly under the threshold, to allow for rounding on devices. */
export const SERVER_TOLERANCE = 0.03;

// ---------- Hints ----------

export type HintMove = 'turn-left' | 'turn-right' | 'tilt-up' | 'tilt-down' | 'spin-left' | 'spin-right';

/** Wrap an angle to the range -PI..PI. */
export function wrapAngle(angle: number): number {
  const twoPi = Math.PI * 2;
  return ((((angle + Math.PI) % twoPi) + twoPi) % twoPi) - Math.PI;
}

/** The single move that brings the pose closest to the target. */
export function hintFor(gate: Gate, pose: Pose): HintMove {
  const dy = wrapAngle(gate.target.yaw - pose.yaw);
  const dp = gate.target.pitch - pose.pitch;
  const dr = gate.spin ? wrapAngle(gate.target.roll - pose.roll) : 0;
  const ay = Math.abs(dy), ap = Math.abs(dp), ar = Math.abs(dr);
  if (ar > ay && ar > ap) return dr > 0 ? 'spin-left' : 'spin-right';
  if (ay >= ap) return dy > 0 ? 'turn-right' : 'turn-left';
  return dp > 0 ? 'tilt-down' : 'tilt-up';
}

// ---------- Ranks, quests and XP ----------

export const RANKS = ['S', 'A', 'B', 'C', 'D', 'E'] as const;
export type Rank = (typeof RANKS)[number];

/** Each hint adds this many seconds to your time. */
export const HINT_PENALTY_SECONDS = 15;
export const MAX_HINTS = 3;

export function scoredSeconds(seconds: number, hints: number): number {
  return seconds + hints * HINT_PENALTY_SECONDS;
}

export function rankFor(difficulty: Difficulty, seconds: number, hints: number): Rank {
  const time = scoredSeconds(seconds, hints);
  const limits = DIFFICULTY[difficulty].rankLimits;
  for (let i = 0; i < limits.length; i++) {
    if (time <= (limits[i] ?? 0)) return RANKS[i] ?? 'E';
  }
  return 'E';
}

export const RANK_XP: Record<Rank, number> = { S: 80, A: 60, B: 45, C: 30, D: 20, E: 10 };
export const QUEST_XP = 10;

export type QuestId = 'quick' | 'perfect' | 'unaided';
export type QuestState = { id: QuestId; label: string; done: boolean };

export function questsFor(
  difficulty: Difficulty,
  seconds: number,
  hints: number,
  rank: Rank
): QuestState[] {
  const quick = DIFFICULTY[difficulty].quickSeconds;
  return [
    { id: 'quick', label: `Clear in under ${formatClock(quick)}`, done: seconds < quick },
    { id: 'perfect', label: 'Earn an S rank', done: rank === 'S' },
    { id: 'unaided', label: 'Use no hints', done: hints === 0 },
  ];
}

export type XpLine = { label: string; xp: number };

export function xpForClear(rank: Rank, streak: number, quests: QuestState[]): XpLine[] {
  const lines: XpLine[] = [{ label: `Rank ${rank}`, xp: RANK_XP[rank] }];
  const streakXp = 5 * Math.min(Math.max(streak, 0), 10);
  if (streakXp > 0) lines.push({ label: `${streak}-day streak`, xp: streakXp });
  const done = quests.filter((q) => q.done).length;
  if (done > 0) lines.push({ label: `Quests ${done} of ${quests.length}`, xp: done * QUEST_XP });
  return lines;
}

export function levelFor(xp: number): { level: number; progress: number } {
  return { level: Math.floor(xp / 100) + 1, progress: xp % 100 };
}

/** The streak after clearing `today`, given the last day you cleared. */
export function nextStreak(lastClear: string, today: string, streak: number): number {
  if (lastClear === today) return streak;
  return lastClear === addDays(today, -1) ? streak + 1 : 1;
}

/** Your streak is still alive if you cleared today or yesterday. */
export function liveStreak(lastClear: string, today: string, streak: number): number {
  return lastClear === today || lastClear === addDays(today, -1) ? streak : 0;
}

export function formatClock(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export function isPose(value: unknown): value is Pose {
  if (typeof value !== 'object' || value === null) return false;
  if (!('yaw' in value) || !('pitch' in value) || !('roll' in value)) return false;
  return [value.yaw, value.pitch, value.roll].every(
    (n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) < 1000
  );
}
