// The stage: a lantern-lit paper screen in a lacquered frame, and the relic in front of a lamp whose
// beam carries its shadow onto the screen. The shadow is drawn from the same shapes the score uses,
// coloured by what it does: violet ink where it fills the goal, rose where it spills outside, and
// an iris stencil where the goal still needs filling. The relic is its own 3D view, so it never
// hides the goal.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { MASK_SIZE, poseQuaternion, shadowShapes, targetMask } from '../../shared/gate';
import type { Gate, PartShape, Pose, ShadowShape } from '../../shared/gate';
import { oklchToHex } from '../lib/color';
import { drawHatch, drawOutline, drawScreen, fillShapes, makeCanvas, token } from '../lib/silhouette';

export type Rect = { x: number; y: number; width: number; height: number };

export type Stage = {
  setPose(pose: Pose): void;
  /** Advance effects and draw one frame. */
  frame(dt: number): void;
  /** Place the screen and the relic, in CSS pixels from the top left of the window. */
  layout(wall: Rect, relic: Rect): void;
  /** 0 to 1 while the shadow is locking in. */
  setLocking(amount: number): void;
  celebrate(reducedMotion: boolean): void;
  /** Show the solved state without effects, for a gate you already cleared. */
  showSolved(): void;
};

type Point = [number, number];
type Spark = { x: number; y: number; vx: number; vy: number; hue: 0 | 1 };
type Mote = { t: number; side: number; speed: number; size: number; phase: number };

const SPARK_LIFE = 1.8;
const EDGE_OFFSETS: Point[] = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]];

function geometryFor(shape: PartShape): THREE.BufferGeometry {
  switch (shape.kind) {
    case 'sphere':
      return new THREE.SphereGeometry(shape.radius, 40, 24);
    case 'cone':
      return new THREE.ConeGeometry(shape.radius, shape.height, shape.segments);
    case 'cylinder':
      return new THREE.CylinderGeometry(shape.radiusTop, shape.radiusBottom, shape.height, shape.segments);
    case 'box':
      return new THREE.BoxGeometry(shape.width, shape.height, shape.depth);
  }
}

function context2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas is not available');
  return ctx;
}

function resize(canvas: HTMLCanvasElement, size: number): void {
  if (canvas.width !== size) canvas.width = size;
  if (canvas.height !== size) canvas.height = size;
}

function place(element: HTMLElement, rect: Rect): void {
  element.style.left = `${rect.x}px`;
  element.style.top = `${rect.y}px`;
  element.style.width = `${rect.width}px`;
  element.style.height = `${rect.height}px`;
}

/** Convex hull of a few points, for the beam between the lamp and the screen. */
function hull(points: Point[]): Point[] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: Point, a: Point, b: Point) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const build = (list: Point[]) => {
    const out: Point[] = [];
    for (const p of list) {
      while (out.length >= 2) {
        const a = out[out.length - 2];
        const b = out[out.length - 1];
        if (!a || !b || cross(a, b, p) > 0) break;
        out.pop();
      }
      out.push(p);
    }
    out.pop();
    return out;
  };
  return [...build(sorted), ...build([...sorted].reverse())];
}

/** A repeatable random sequence, so the stars and paper fibres stay put between redraws. */
function seeded(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

/** `source` recoloured to `color`, keeping its alpha. */
function tinted(source: HTMLCanvasElement, size: number, color: string): HTMLCanvasElement {
  const [canvas, ctx] = makeCanvas(size);
  ctx.drawImage(source, 0, 0);
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, size, size);
  return canvas;
}

/** Wide diagonal stripes, laid over spill so it reads without relying on colour. */
function stripes(size: number): HTMLCanvasElement {
  const [canvas, ctx] = makeCanvas(size);
  const spacing = Math.max(8, Math.round(size / 26));
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = spacing * 0.32;
  ctx.beginPath();
  for (let d = -size; d < size * 2; d += spacing) {
    ctx.moveTo(d, 0);
    ctx.lineTo(d + size, size);
  }
  ctx.stroke();
  return canvas;
}

export function createStage(host: HTMLElement, gate: Gate): Stage {
  const colors = {
    nightTop: token('--night-800', '#1f1645'),
    nightDeep: token('--night-950', '#0b0720'),
    frame: token('--night-700', '#2d2260'),
    frameDeep: token('--night-900', '#140d2e'),
    trim: token('--lamp-600', '#e3801c'),
    lamp: token('--lamp-400', '#ffb43c'),
    lampHot: token('--lamp-100', '#fff6e0'),
    spark: token('--lamp-300', '#ffd27a'),
    ink: token('--color-shadow-ink', '#1c1238'),
    spill: token('--color-spill', '#f43f7d'),
    spillEdge: token('--color-spill-edge', '#a3124f'),
    goal: token('--color-goal', '#b9a6ff'),
    goalInk: token('--color-goal-ink', '#4a2fb8'),
    iris: token('--moon-500', '#7c5cf0'),
  };
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---------- Layers ----------
  const backdrop = document.createElement('canvas');
  backdrop.className = 'stage-layer stage-backdrop';
  const motesCanvas = document.createElement('canvas');
  motesCanvas.className = 'stage-layer stage-backdrop';
  const wallCanvas = document.createElement('canvas');
  wallCanvas.className = 'stage-layer stage-wall';
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.domElement.className = 'stage-layer stage-relic';
  host.append(backdrop, motesCanvas, wallCanvas, renderer.domElement);
  const backCtx = context2d(backdrop);
  const motesCtx = context2d(motesCanvas);
  const wallCtx = context2d(wallCanvas);

  // ---------- The relic: a glossy jewel lit by the lamp, with a cool rim from the night ----------
  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.32;
  pmrem.dispose();

  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
  const key = new THREE.DirectionalLight(new THREE.Color(colors.lamp), 2.1);
  key.position.set(-2.5, 1.5, 5);
  scene.add(key);
  const fill = new THREE.DirectionalLight(new THREE.Color(colors.lampHot), 0.45);
  fill.position.set(3, 4, 4);
  scene.add(fill);
  const rim = new THREE.DirectionalLight(new THREE.Color(colors.goal), 3.2);
  rim.position.set(2, 3, -5);
  scene.add(rim);
  scene.add(new THREE.HemisphereLight(new THREE.Color(colors.goal), new THREE.Color(colors.frameDeep), 0.25));

  const relic = new THREE.Group();
  const relicMaterial = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(oklchToHex(0.55, 0.17, gate.hue)),
    roughness: 0.32,
    metalness: 0.1,
    clearcoat: 1,
    clearcoatRoughness: 0.1,
  });
  // A thin ink outline, drawn from the back faces of a slightly larger copy, so it reads as a game piece
  const inkMaterial = new THREE.MeshBasicMaterial({ color: new THREE.Color(colors.nightDeep), side: THREE.BackSide });
  for (const part of gate.parts) {
    const geometry = geometryFor(part.shape);
    const mesh = new THREE.Mesh(geometry, relicMaterial);
    mesh.position.set(...part.position);
    mesh.rotation.set(part.rotation[0], part.rotation[1], part.rotation[2], 'XYZ');
    relic.add(mesh);
    const ink = new THREE.Mesh(geometry, inkMaterial);
    ink.position.copy(mesh.position);
    ink.rotation.copy(mesh.rotation);
    ink.scale.setScalar(1.06);
    relic.add(ink);
  }
  relic.scale.setScalar(gate.scale);
  const floating = new THREE.Group();
  floating.add(relic);
  scene.add(floating);

  // Any pose fits inside this sphere, so the relic never leaves its view while it turns
  relic.updateMatrixWorld(true);
  let radius = 0.3;
  const vertex = new THREE.Vector3();
  relic.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    const position = node.geometry.getAttribute('position');
    for (let i = 0; i < position.count; i++) {
      radius = Math.max(radius, vertex.fromBufferAttribute(position, i).applyMatrix4(node.matrixWorld).length());
    }
  });
  // Seen from a little above and to the right, so it reads as a solid thing
  const viewDirection = new THREE.Vector3(0.3, 0.26, 1).normalize();

  // ---------- The screen ----------
  const goalShapes = shadowShapes(gate, gate.target);
  let shapes: ShadowShape[] = shadowShapes(gate, gate.start);
  let wallSize = 0; // backing pixels
  let screen: HTMLCanvasElement = makeCanvas(1)[0];
  let goalSolid: HTMLCanvasElement = screen;
  let goalTint: HTMLCanvasElement = screen;
  let hatch: HTMLCanvasElement = screen;
  let outline: HTMLCanvasElement = screen;
  let outlineLocked: HTMLCanvasElement = screen;
  let stripeSheet: HTMLCanvasElement = screen;
  const scratch = [makeCanvas(1), makeCanvas(1), makeCanvas(1)];

  function buildWall(size: number) {
    wallSize = size;
    resize(wallCanvas, size);
    for (const [canvas] of scratch) resize(canvas, size);
    let ctx: CanvasRenderingContext2D;
    [screen, ctx] = makeCanvas(size);
    drawScreen(ctx, size, size);
    [goalSolid, ctx] = makeCanvas(size);
    fillShapes(ctx, size, goalShapes, '#fff');
    goalTint = tinted(goalSolid, size, colors.iris);
    [hatch, ctx] = makeCanvas(size);
    drawHatch(ctx, goalSolid, size, colors.goalInk, 0.42);
    const line = Math.max(2, size / 170);
    [outline, ctx] = makeCanvas(size);
    drawOutline(ctx, goalSolid, size, { color: colors.goal, casing: colors.goalInk, line });
    [outlineLocked, ctx] = makeCanvas(size);
    drawOutline(ctx, goalSolid, size, { color: colors.lampHot, casing: colors.trim, line: line * 1.2 });
    stripeSheet = stripes(size);
  }

  // ---------- Effects ----------
  let goalFade = 1;
  let goalTarget = 1;
  let locking = 0;
  let glow = 0;
  let sparks: Spark[] = [];
  let sparkAge = 0;
  let wallDirty = true;
  let clock = 0;
  let beam: { from: Point; to: Point[] } | null = null;
  const random = Math.random;
  const motes: Mote[] = Array.from({ length: 46 }, () => ({
    t: random(),
    side: random() * 2 - 1,
    speed: 0.025 + random() * 0.05,
    size: 0.6 + random() * 1.6,
    phase: random() * Math.PI * 2,
  }));

  function spawnSparks() {
    const mask = targetMask(gate);
    const cells: number[] = [];
    mask.forEach((v, i) => {
      if (v) cells.push(i);
    });
    sparks = [];
    sparkAge = 0;
    for (let i = 0; i < Math.min(220, cells.length); i++) {
      const cell = cells[Math.floor(Math.random() * cells.length)] ?? 0;
      sparks.push({
        x: ((cell % MASK_SIZE) + 0.5) / MASK_SIZE,
        y: (Math.floor(cell / MASK_SIZE) + 0.5) / MASK_SIZE,
        vx: (Math.random() - 0.5) * 0.45,
        vy: -(0.15 + Math.random() * 0.55),
        hue: Math.random() < 0.75 ? 0 : 1,
      });
    }
  }

  function drawWall() {
    const size = wallSize;
    const ctx = wallCtx;
    const [spill, spillCtx] = scratch[0] ?? makeCanvas(size);
    const [layer, layerCtx] = scratch[1] ?? makeCanvas(size);
    const [edge, edgeCtx] = scratch[2] ?? makeCanvas(size);
    const soft = Math.max(0.6, size / 420);

    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.filter = 'none';
    ctx.drawImage(screen, 0, 0);

    // The goal still to fill: a faint iris stencil with hatching
    if (goalFade > 0) {
      ctx.globalAlpha = goalFade * 0.16;
      ctx.drawImage(goalTint, 0, 0);
      ctx.globalAlpha = goalFade;
      ctx.drawImage(hatch, 0, 0);
      ctx.globalAlpha = 1;
    }

    // Shadow outside the goal: rose, striped, with a dark rim
    spillCtx.globalCompositeOperation = 'source-over';
    spillCtx.clearRect(0, 0, size, size);
    fillShapes(spillCtx, size, shapes, colors.spill);
    spillCtx.globalCompositeOperation = 'destination-out';
    spillCtx.drawImage(goalSolid, 0, 0);
    spillCtx.globalCompositeOperation = 'source-over';

    layerCtx.globalCompositeOperation = 'source-over';
    layerCtx.clearRect(0, 0, size, size);
    layerCtx.globalAlpha = 0.28;
    layerCtx.drawImage(stripeSheet, 0, 0);
    layerCtx.globalAlpha = 1;
    layerCtx.globalCompositeOperation = 'destination-in';
    layerCtx.drawImage(spill, 0, 0);
    spillCtx.drawImage(layer, 0, 0);

    const line = Math.max(1.5, size / 240);
    edgeCtx.globalCompositeOperation = 'source-over';
    edgeCtx.clearRect(0, 0, size, size);
    edgeCtx.drawImage(spill, 0, 0);
    edgeCtx.globalCompositeOperation = 'destination-in';
    for (const [dx, dy] of EDGE_OFFSETS) edgeCtx.drawImage(spill, dx * line, dy * line);
    layerCtx.globalCompositeOperation = 'source-over';
    layerCtx.clearRect(0, 0, size, size);
    layerCtx.drawImage(spill, 0, 0);
    layerCtx.globalCompositeOperation = 'destination-out';
    layerCtx.drawImage(edge, 0, 0);
    layerCtx.globalCompositeOperation = 'source-in';
    layerCtx.fillStyle = colors.spillEdge;
    layerCtx.fillRect(0, 0, size, size);
    ctx.globalAlpha = goalFade * 0.92;
    ctx.drawImage(spill, 0, 0);
    ctx.drawImage(layer, 0, 0);
    ctx.globalAlpha = 1;

    // Shadow inside the goal, the part that counts: violet ink with a soft edge, like a real shadow
    layerCtx.globalCompositeOperation = 'source-over';
    layerCtx.clearRect(0, 0, size, size);
    fillShapes(layerCtx, size, shapes, colors.ink);
    if (goalFade > 0) {
      layerCtx.globalCompositeOperation = 'destination-in';
      layerCtx.drawImage(goalSolid, 0, 0);
      layerCtx.globalCompositeOperation = 'source-over';
    }
    ctx.filter = `blur(${soft}px)`;
    ctx.globalAlpha = 0.95;
    ctx.drawImage(layer, 0, 0);
    if (goalFade > 0 && goalFade < 1) {
      // While the goal fades after a clear, the whole shadow turns to ink
      layerCtx.clearRect(0, 0, size, size);
      fillShapes(layerCtx, size, shapes, colors.ink);
      ctx.globalAlpha = 0.95 * (1 - goalFade);
      ctx.drawImage(layer, 0, 0);
    }
    ctx.filter = 'none';

    // The goal's edge, turning gold while the fit locks in
    if (goalFade > 0) {
      const pulse = locking > 0 ? 0.75 + 0.25 * Math.sin(clock * 14) : 1;
      ctx.globalAlpha = goalFade * (1 - locking) * pulse;
      ctx.drawImage(outline, 0, 0);
      if (locking > 0) {
        ctx.globalAlpha = goalFade * Math.min(1, locking * 1.6) * pulse;
        ctx.drawImage(outlineLocked, 0, 0);
      }
    }

    const light = Math.max(locking * 0.14, glow * 0.3);
    if (light > 0) {
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = light;
      ctx.fillStyle = colors.lamp;
      ctx.fillRect(0, 0, size, size);
    }
    // A ring of light bursts out from the middle when the gate clears
    if (glow > 0 && glow < 1) {
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = glow * 0.9;
      ctx.strokeStyle = colors.lampHot;
      ctx.lineWidth = size * 0.02 * glow;
      ctx.beginPath();
      ctx.arc(size / 2, size / 2, size * 0.75 * (1 - glow) ** 0.6, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (sparks.length > 0) {
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = Math.max(0, 1 - sparkAge / SPARK_LIFE);
      const r = Math.max(1.5, size / 150);
      for (const s of sparks) {
        ctx.fillStyle = s.hue === 0 ? colors.spark : colors.goal;
        ctx.beginPath();
        ctx.arc(s.x * size, s.y * size, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
  }

  function drawBackdrop(wall: Rect, relicRect: Rect, ratio: number) {
    const width = window.innerWidth;
    const height = window.innerHeight;
    backdrop.width = Math.round(width * ratio);
    backdrop.height = Math.round(height * ratio);
    const ctx = backCtx;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);

    // Dusk sky, with a little colour drifting through it
    const sky = ctx.createLinearGradient(0, 0, 0, height);
    sky.addColorStop(0, colors.nightTop);
    sky.addColorStop(1, colors.nightDeep);
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, width, height);
    const nebula = (x: number, y: number, r: number, color: string) => {
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, color);
      g.addColorStop(1, 'rgb(0 0 0 / 0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, width, height);
    };
    nebula(width * 0.1, height * 0.08, Math.max(width, height) * 0.55, 'rgb(124 92 240 / 0.3)');
    nebula(width * 0.95, height * 0.75, Math.max(width, height) * 0.5, 'rgb(244 63 125 / 0.12)');
    const rand = seeded(11);
    for (let i = 0; i < 90; i++) {
      ctx.globalAlpha = 0.15 + rand() * 0.55;
      ctx.fillStyle = rand() < 0.8 ? '#fff' : colors.goal;
      ctx.beginPath();
      ctx.arc(rand() * width, rand() * height, 0.4 + rand() * 1.1, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    const wx = wall.x + wall.width / 2;
    const wy = wall.y + wall.height / 2;
    const rx = relicRect.x + relicRect.width / 2;
    const ry = relicRect.y + relicRect.height / 2;
    const dx = wx - rx;
    const dy = wy - ry;
    const length = Math.hypot(dx, dy) || 1;
    const ux = dx / length;
    const uy = dy / length;
    const reach = Math.min(relicRect.width, relicRect.height);
    // The lamp sits behind the relic, on the far side from the screen
    const lamp: Point = [rx - ux * reach * 0.55, ry - uy * reach * 0.55];
    const nx = -uy;
    const ny = ux;
    const spread = reach * 0.08;
    const corners: Point[] = [
      [wall.x, wall.y],
      [wall.x + wall.width, wall.y],
      [wall.x, wall.y + wall.height],
      [wall.x + wall.width, wall.y + wall.height],
      [lamp[0] + nx * spread, lamp[1] + ny * spread],
      [lamp[0] - nx * spread, lamp[1] - ny * spread],
    ];
    beam = { from: lamp, to: corners.slice(0, 4) };

    ctx.globalCompositeOperation = 'lighter';
    const cone = ctx.createLinearGradient(lamp[0], lamp[1], wx, wy);
    cone.addColorStop(0, 'rgb(255 180 60 / 0.34)');
    cone.addColorStop(0.5, 'rgb(255 180 60 / 0.1)');
    cone.addColorStop(1, 'rgb(255 180 60 / 0.03)');
    ctx.fillStyle = cone;
    ctx.beginPath();
    hull(corners).forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    ctx.closePath();
    ctx.fill();

    // Lamplight spilling around the screen
    const halo = ctx.createRadialGradient(wx, wy, wall.width * 0.35, wx, wy, wall.width * 1.05);
    halo.addColorStop(0, 'rgb(255 180 60 / 0.3)');
    halo.addColorStop(1, 'rgb(255 180 60 / 0)');
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, width, height);

    // The lamp itself
    const bulb = ctx.createRadialGradient(lamp[0], lamp[1], 0, lamp[0], lamp[1], reach * 0.75);
    bulb.addColorStop(0, 'rgb(255 246 224 / 0.95)');
    bulb.addColorStop(0.08, 'rgb(255 210 122 / 0.75)');
    bulb.addColorStop(0.35, 'rgb(255 180 60 / 0.22)');
    bulb.addColorStop(1, 'rgb(255 180 60 / 0)');
    ctx.fillStyle = bulb;
    ctx.beginPath();
    ctx.arc(lamp[0], lamp[1], reach * 0.75, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalCompositeOperation = 'source-over';

    // A pool of light under the relic
    ctx.save();
    ctx.translate(rx, relicRect.y + relicRect.height * 0.88);
    ctx.scale(1, 0.22);
    const pool = ctx.createRadialGradient(0, 0, 0, 0, 0, relicRect.width * 0.5);
    pool.addColorStop(0, 'rgb(255 180 60 / 0.4)');
    pool.addColorStop(1, 'rgb(255 180 60 / 0)');
    ctx.fillStyle = pool;
    ctx.beginPath();
    ctx.arc(0, 0, relicRect.width * 0.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // The screen's lacquered frame, with a gold trim and corner studs
    const pad = Math.max(8, wall.width * 0.03);
    const outer = { x: wall.x - pad, y: wall.y - pad, w: wall.width + pad * 2, h: wall.height + pad * 2 };
    ctx.save();
    ctx.shadowColor = 'rgb(0 0 0 / 0.55)';
    ctx.shadowBlur = 40;
    ctx.shadowOffsetY = 16;
    const lacquer = ctx.createLinearGradient(0, outer.y, 0, outer.y + outer.h);
    lacquer.addColorStop(0, colors.frame);
    lacquer.addColorStop(1, colors.frameDeep);
    ctx.fillStyle = lacquer;
    ctx.beginPath();
    ctx.roundRect(outer.x, outer.y, outer.w, outer.h, 14 + pad);
    ctx.fill();
    ctx.restore();
    ctx.strokeStyle = 'rgb(255 255 255 / 0.1)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(outer.x + 0.5, outer.y + 0.5, outer.w - 1, outer.h - 1, 14 + pad);
    ctx.stroke();
    ctx.strokeStyle = colors.trim;
    ctx.lineWidth = Math.max(1.5, pad * 0.18);
    ctx.beginPath();
    ctx.roundRect(wall.x - pad * 0.45, wall.y - pad * 0.45, wall.width + pad * 0.9, wall.height + pad * 0.9, 8 + pad * 0.5);
    ctx.stroke();
    const stud = Math.max(2, pad * 0.2);
    const studs: Point[] = [
      [outer.x + pad * 0.5, outer.y + pad * 0.5],
      [outer.x + outer.w - pad * 0.5, outer.y + pad * 0.5],
      [outer.x + pad * 0.5, outer.y + outer.h - pad * 0.5],
      [outer.x + outer.w - pad * 0.5, outer.y + outer.h - pad * 0.5],
    ];
    for (const [sx, sy] of studs) {
      const g = ctx.createRadialGradient(sx - stud * 0.3, sy - stud * 0.3, 0, sx, sy, stud);
      g.addColorStop(0, colors.lampHot);
      g.addColorStop(1, colors.trim);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(sx, sy, stud, 0, Math.PI * 2);
      ctx.fill();
    }

    motesCanvas.width = width;
    motesCanvas.height = height;
  }

  /** Dust drifting along the beam, from the lamp to the screen. */
  function drawMotes() {
    const ctx = motesCtx;
    ctx.clearRect(0, 0, motesCanvas.width, motesCanvas.height);
    if (!beam) return;
    const [lx, ly] = beam.from;
    const xs = beam.to.map((p) => p[0]);
    const ys = beam.to.map((p) => p[1]);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
    const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    const half = (Math.max(...xs) - Math.min(...xs) + Math.max(...ys) - Math.min(...ys)) / 4;
    const length = Math.hypot(cx - lx, cy - ly) || 1;
    const nx = -(cy - ly) / length;
    const ny = (cx - lx) / length;
    ctx.globalCompositeOperation = 'lighter';
    for (const m of motes) {
      const t = (m.t + clock * m.speed) % 1;
      const width = half * t * 0.9;
      const wobble = Math.sin(clock * 0.8 + m.phase) * 6;
      const x = lx + (cx - lx) * t + nx * (m.side * width + wobble);
      const y = ly + (cy - ly) * t + ny * (m.side * width + wobble);
      const fade = Math.sin(t * Math.PI) * (0.55 + 0.45 * Math.sin(clock * 2 + m.phase));
      ctx.globalAlpha = Math.max(0, fade) * 0.8;
      ctx.fillStyle = colors.spark;
      ctx.beginPath();
      ctx.arc(x, y, m.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  const q = new THREE.Quaternion();

  return {
    setPose(pose) {
      const [x, y, z, w] = poseQuaternion(pose);
      relic.quaternion.copy(q.set(x, y, z, w));
      shapes = shadowShapes(gate, pose);
      wallDirty = true;
    },
    layout(wall, relicRect) {
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      place(wallCanvas, wall);
      place(renderer.domElement, relicRect);
      buildWall(Math.round(wall.width * ratio));
      drawBackdrop(wall, relicRect, ratio);

      renderer.setPixelRatio(ratio);
      renderer.setSize(Math.max(1, relicRect.width), Math.max(1, relicRect.height), false);
      camera.aspect = Math.max(1, relicRect.width) / Math.max(1, relicRect.height);
      const half = THREE.MathUtils.degToRad(camera.fov / 2);
      const narrowest = Math.min(half, Math.atan(Math.tan(half) * camera.aspect));
      camera.position.copy(viewDirection).multiplyScalar((radius / Math.sin(narrowest)) * 1.1);
      camera.lookAt(0, 0, 0);
      camera.updateProjectionMatrix();
      wallDirty = true;
    },
    setLocking(amount) {
      if (amount === locking) return;
      locking = amount;
      wallDirty = true;
    },
    celebrate(reducedMotion) {
      goalTarget = 0;
      glow = 1;
      if (!reducedMotion) spawnSparks();
      wallDirty = true;
    },
    showSolved() {
      goalTarget = 0;
      goalFade = 0;
      wallDirty = true;
    },
    frame(dt) {
      clock += dt;
      if (goalFade !== goalTarget) {
        goalFade += (goalTarget - goalFade) * Math.min(1, dt * 4);
        if (Math.abs(goalFade - goalTarget) < 0.01) goalFade = goalTarget;
        wallDirty = true;
      }
      if (glow > 0) {
        glow = Math.max(0, glow - dt * 0.8);
        wallDirty = true;
      }
      if (locking > 0) wallDirty = true;
      if (sparks.length > 0) {
        sparkAge += dt;
        for (const s of sparks) {
          s.x += s.vx * dt;
          s.y += s.vy * dt;
          s.vy += 0.25 * dt;
        }
        if (sparkAge > SPARK_LIFE) sparks = [];
        wallDirty = true;
      }
      if (wallDirty && wallSize > 1) {
        drawWall();
        wallDirty = false;
      }
      // The relic floats a little in the lamplight
      floating.position.y = calm ? 0 : Math.sin(clock * 1.4) * radius * 0.035;
      floating.rotation.z = calm ? 0 : Math.sin(clock * 0.9) * 0.015;
      renderer.render(scene, camera);
      if (!calm) drawMotes();
    },
  };
}
