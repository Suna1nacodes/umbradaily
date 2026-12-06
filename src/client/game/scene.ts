// The stage: a lamp-lit screen seen head-on, and the relic beside it on a pool of lamplight.
// The shadow on the screen is drawn from the same shapes the score uses, coloured by what it does:
// night ink where it fills the outline, ember where it spills outside, hatching where the outline
// still needs filling. The relic is a separate 3D view, so it never hides the outline.
import * as THREE from 'three';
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

type Spark = { x: number; y: number; vx: number; vy: number };

const SPARK_LIFE = 1.8;
const EDGE_OFFSETS: Array<[number, number]> = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]];

function geometryFor(shape: PartShape): THREE.BufferGeometry {
  switch (shape.kind) {
    case 'sphere':
      return new THREE.SphereGeometry(shape.radius, 32, 20);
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

/** Convex hull of a few points, for the projector cone between the relic and the screen. */
function hull(points: Array<[number, number]>): Array<[number, number]> {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: [number, number], a: [number, number], b: [number, number]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const build = (list: Array<[number, number]>) => {
    const out: Array<[number, number]> = [];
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

export function createStage(host: HTMLElement, gate: Gate): Stage {
  const colors = {
    bgTop: token('--night-800', '#161c35'),
    bgDeep: token('--night-950', '#070a1a'),
    frame: token('--night-700', '#252c48'),
    lamp: token('--lamp-400', '#f7a73b'),
    lampHot: token('--lamp-200', '#fcd999'),
    spark: token('--lamp-300', '#fbc369'),
    ink: token('--color-shadow-ink', '#0d1226'),
    spill: token('--color-spill', '#862723'),
    spillEdge: token('--color-spill-edge', '#f47b74'),
    goal: token('--color-goal', '#7dcaeb'),
    goalInk: token('--color-goal-ink', '#125b8a'),
  };

  // ---------- Layers ----------
  const backdrop = document.createElement('canvas');
  backdrop.className = 'stage-layer stage-backdrop';
  const wallCanvas = document.createElement('canvas');
  wallCanvas.className = 'stage-layer stage-wall';
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setClearColor(0x000000, 0);
  renderer.domElement.className = 'stage-layer stage-relic';
  host.append(backdrop, wallCanvas, renderer.domElement);
  const backCtx = context2d(backdrop);
  const wallCtx = context2d(wallCanvas);

  // ---------- The relic ----------
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
  const key = new THREE.DirectionalLight(new THREE.Color(colors.lampHot), 2.4);
  key.position.set(1.5, 3, 6);
  scene.add(key);
  scene.add(new THREE.HemisphereLight(new THREE.Color(colors.lampHot), new THREE.Color(colors.frame), 0.6));
  const rim = new THREE.DirectionalLight(new THREE.Color(token('--moon-300', '#7dcaeb')), 1.6);
  rim.position.set(-5, 4, -3);
  scene.add(rim);

  const relic = new THREE.Group();
  const relicMaterial = new THREE.MeshStandardMaterial({
    color: new THREE.Color(oklchToHex(0.6, 0.11, gate.hue)),
    roughness: 0.38,
    metalness: 0.22,
  });
  for (const part of gate.parts) {
    const mesh = new THREE.Mesh(geometryFor(part.shape), relicMaterial);
    mesh.position.set(...part.position);
    mesh.rotation.set(part.rotation[0], part.rotation[1], part.rotation[2], 'XYZ');
    relic.add(mesh);
  }
  relic.scale.setScalar(gate.scale);
  scene.add(relic);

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
  let hatch: HTMLCanvasElement = screen;
  let outline: HTMLCanvasElement = screen;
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
    [hatch, ctx] = makeCanvas(size);
    drawHatch(ctx, goalSolid, size, colors.goalInk, 0.6);
    [outline, ctx] = makeCanvas(size);
    drawOutline(ctx, goalSolid, size, { color: colors.goal, casing: colors.goalInk, line: Math.max(2, size / 200) });
  }

  // ---------- Effects ----------
  let goalFade = 1;
  let goalTarget = 1;
  let locking = 0;
  let glow = 0;
  let sparks: Spark[] = [];
  let sparkAge = 0;
  let wallDirty = true;
  let relicDirty = true;

  function spawnSparks() {
    const mask = targetMask(gate);
    const cells: number[] = [];
    mask.forEach((v, i) => {
      if (v) cells.push(i);
    });
    sparks = [];
    sparkAge = 0;
    for (let i = 0; i < Math.min(160, cells.length); i++) {
      const cell = cells[Math.floor(Math.random() * cells.length)] ?? 0;
      sparks.push({
        x: ((cell % MASK_SIZE) + 0.5) / MASK_SIZE,
        y: (Math.floor(cell / MASK_SIZE) + 0.5) / MASK_SIZE,
        vx: (Math.random() - 0.5) * 0.3,
        vy: -(0.15 + Math.random() * 0.45),
      });
    }
  }

  function drawWall() {
    const size = wallSize;
    const ctx = wallCtx;
    const [spill, spillCtx] = scratch[0] ?? makeCanvas(size);
    const [covered, coveredCtx] = scratch[1] ?? makeCanvas(size);
    const [edge, edgeCtx] = scratch[2] ?? makeCanvas(size);

    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.drawImage(screen, 0, 0);
    if (goalFade > 0) {
      ctx.globalAlpha = goalFade;
      ctx.drawImage(hatch, 0, 0);
      ctx.globalAlpha = 1;
    }

    // Shadow outside the outline, with a light edge so it shows against the dark rim of the screen
    spillCtx.globalCompositeOperation = 'source-over';
    spillCtx.clearRect(0, 0, size, size);
    fillShapes(spillCtx, size, shapes, colors.spill);
    spillCtx.globalCompositeOperation = 'destination-out';
    spillCtx.drawImage(goalSolid, 0, 0);
    spillCtx.globalCompositeOperation = 'source-over';
    const line = Math.max(1.5, size / 260);
    edgeCtx.globalCompositeOperation = 'source-over';
    edgeCtx.clearRect(0, 0, size, size);
    edgeCtx.drawImage(spill, 0, 0);
    edgeCtx.globalCompositeOperation = 'destination-in';
    for (const [dx, dy] of EDGE_OFFSETS) edgeCtx.drawImage(spill, dx * line, dy * line);
    coveredCtx.globalCompositeOperation = 'source-over';
    coveredCtx.clearRect(0, 0, size, size);
    coveredCtx.drawImage(spill, 0, 0);
    coveredCtx.globalCompositeOperation = 'destination-out';
    coveredCtx.drawImage(edge, 0, 0);
    coveredCtx.globalCompositeOperation = 'source-in';
    coveredCtx.fillStyle = colors.spillEdge;
    coveredCtx.fillRect(0, 0, size, size);
    ctx.globalAlpha = goalFade;
    ctx.drawImage(spill, 0, 0);
    ctx.drawImage(covered, 0, 0);
    ctx.globalAlpha = 1;

    // Shadow inside the outline: the part that counts
    coveredCtx.globalCompositeOperation = 'source-over';
    coveredCtx.clearRect(0, 0, size, size);
    fillShapes(coveredCtx, size, shapes, colors.ink);
    if (goalFade > 0) {
      coveredCtx.globalCompositeOperation = 'destination-in';
      coveredCtx.drawImage(goalSolid, 0, 0);
      coveredCtx.globalCompositeOperation = 'source-over';
    }
    ctx.globalAlpha = 0.94;
    ctx.drawImage(covered, 0, 0);
    if (goalFade > 0 && goalFade < 1) {
      // While the outline fades after a clear, the whole shadow turns to ink
      coveredCtx.clearRect(0, 0, size, size);
      fillShapes(coveredCtx, size, shapes, colors.ink);
      ctx.globalAlpha = 0.94 * (1 - goalFade);
      ctx.drawImage(covered, 0, 0);
    }

    if (goalFade > 0) {
      ctx.globalAlpha = goalFade * (0.85 + 0.15 * Math.sin(locking * Math.PI));
      ctx.drawImage(outline, 0, 0);
    }

    const light = Math.max(locking * 0.12, glow * 0.24);
    if (light > 0) {
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = light;
      ctx.fillStyle = colors.lampHot;
      ctx.fillRect(0, 0, size, size);
    }
    if (sparks.length > 0) {
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = Math.max(0, 1 - sparkAge / SPARK_LIFE);
      ctx.fillStyle = colors.spark;
      const r = Math.max(1.5, size / 170);
      for (const s of sparks) {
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

    const bg = ctx.createRadialGradient(width * 0.5, height * 0.35, 10, width * 0.5, height * 0.45, Math.max(width, height) * 0.8);
    bg.addColorStop(0, colors.bgTop);
    bg.addColorStop(1, colors.bgDeep);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);

    const wx = wall.x + wall.width / 2;
    const wy = wall.y + wall.height / 2;
    const rx = relicRect.x + relicRect.width / 2;
    const ry = relicRect.y + relicRect.height / 2;
    const reach = Math.min(relicRect.width, relicRect.height) * 0.22;

    // The cone of light from the relic to the screen, so it reads as what casts the shadow
    const dx = wx - rx;
    const dy = wy - ry;
    const length = Math.hypot(dx, dy) || 1;
    const nx = -dy / length;
    const ny = dx / length;
    const corners: Array<[number, number]> = [
      [wall.x, wall.y],
      [wall.x + wall.width, wall.y],
      [wall.x, wall.y + wall.height],
      [wall.x + wall.width, wall.y + wall.height],
      [rx + nx * reach, ry + ny * reach],
      [rx - nx * reach, ry - ny * reach],
    ];
    const cone = ctx.createLinearGradient(rx, ry, wx, wy);
    cone.addColorStop(0, 'rgb(247 167 59 / 0.16)');
    cone.addColorStop(1, 'rgb(247 167 59 / 0.02)');
    ctx.fillStyle = cone;
    ctx.beginPath();
    hull(corners).forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    ctx.closePath();
    ctx.fill();

    // Lamplight spilling around the screen
    const halo = ctx.createRadialGradient(wx, wy, wall.width * 0.3, wx, wy, wall.width * 0.95);
    halo.addColorStop(0, 'rgb(247 167 59 / 0.22)');
    halo.addColorStop(1, 'rgb(247 167 59 / 0)');
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, width, height);

    // A pool of light for the relic to stand in
    ctx.save();
    ctx.translate(rx, relicRect.y + relicRect.height * 0.86);
    ctx.scale(1, 0.24);
    const pool = ctx.createRadialGradient(0, 0, 0, 0, 0, relicRect.width * 0.46);
    pool.addColorStop(0, 'rgb(247 167 59 / 0.28)');
    pool.addColorStop(1, 'rgb(247 167 59 / 0)');
    ctx.fillStyle = pool;
    ctx.beginPath();
    ctx.arc(0, 0, relicRect.width * 0.46, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // The screen's frame
    const pad = Math.max(5, wall.width * 0.018);
    ctx.fillStyle = colors.frame;
    ctx.beginPath();
    ctx.roundRect(wall.x - pad, wall.y - pad, wall.width + pad * 2, wall.height + pad * 2, 10 + pad);
    ctx.fill();
  }

  const q = new THREE.Quaternion();

  return {
    setPose(pose) {
      const [x, y, z, w] = poseQuaternion(pose);
      relic.quaternion.copy(q.set(x, y, z, w));
      shapes = shadowShapes(gate, pose);
      wallDirty = true;
      relicDirty = true;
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
      camera.position.copy(viewDirection).multiplyScalar((radius / Math.sin(narrowest)) * 1.04);
      camera.lookAt(0, 0, 0);
      camera.updateProjectionMatrix();
      wallDirty = true;
      relicDirty = true;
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
      if (goalFade !== goalTarget) {
        goalFade += (goalTarget - goalFade) * Math.min(1, dt * 4);
        if (Math.abs(goalFade - goalTarget) < 0.01) goalFade = goalTarget;
        wallDirty = true;
      }
      if (glow > 0) {
        glow = Math.max(0, glow - dt * 0.8);
        wallDirty = true;
      }
      if (sparks.length > 0) {
        sparkAge += dt;
        for (const s of sparks) {
          s.x += s.vx * dt;
          s.y += s.vy * dt;
        }
        if (sparkAge > SPARK_LIFE) sparks = [];
        wallDirty = true;
      }
      if (wallDirty && wallSize > 1) {
        drawWall();
        wallDirty = false;
      }
      if (relicDirty) {
        renderer.render(scene, camera);
        relicDirty = false;
      }
    },
  };
}
