// 2D drawings of a gate's shadow. The feed card, the wall in the 3D scene and the shadow army
// all use these, so the goal outline looks the same everywhere.
import { WALL_HALF } from '../../shared/gate';
import type { ShadowShape } from '../../shared/gate';

/** Reads a colour role from the stylesheet so canvas drawings follow the design tokens. */
export function token(name: string, fallback: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

export function makeCanvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas is not available');
  return [canvas, ctx];
}

/** Fill every part's shadow. Filling each shape on its own gives their union. */
export function fillShapes(ctx: CanvasRenderingContext2D, size: number, shapes: ShadowShape[], color: string): void {
  const scale = size / (WALL_HALF * 2);
  const toX = (x: number) => (x + WALL_HALF) * scale;
  const toY = (y: number) => (WALL_HALF - y) * scale;
  ctx.fillStyle = color;
  for (const shape of shapes) {
    ctx.beginPath();
    if (shape.type === 'circle') {
      ctx.arc(toX(shape.x), toY(shape.y), shape.r * scale, 0, Math.PI * 2);
    } else {
      shape.points.forEach(([x, y], i) => {
        if (i === 0) ctx.moveTo(toX(x), toY(y));
        else ctx.lineTo(toX(x), toY(y));
      });
      ctx.closePath();
    }
    ctx.fill();
  }
}

/**
 * The goal: a hatched area with a crisp outline, drawn onto `ctx`.
 * The outline is the union shape minus a shrunken copy of itself. With `casing`, the outline is
 * two-tone, dark outside and light inside, so it reads on the lit wall and inside a shadow alike.
 */
export function drawGoal(
  ctx: CanvasRenderingContext2D,
  size: number,
  shapes: ShadowShape[],
  options: { color: string; line: number; hatchAlpha: number; hatchColor?: string; casing?: string }
): void {
  const [solid, solidCtx] = makeCanvas(size);
  fillShapes(solidCtx, size, shapes, '#fff');
  if (options.hatchAlpha > 0) drawHatch(ctx, solid, size, options.hatchColor ?? options.color, options.hatchAlpha);
  drawOutline(ctx, solid, size, options);
}

/** Diagonal hatching clipped to `solid`, the goal's filled union. */
export function drawHatch(ctx: CanvasRenderingContext2D, solid: HTMLCanvasElement, size: number, color: string, alpha: number): void {
  const [hatch, hatchCtx] = makeCanvas(size);
  const spacing = Math.max(5, Math.round(size / 48));
  hatchCtx.strokeStyle = color;
  hatchCtx.globalAlpha = alpha;
  hatchCtx.lineWidth = Math.max(1, size / 220);
  hatchCtx.beginPath();
  for (let d = -size; d < size * 2; d += spacing) {
    hatchCtx.moveTo(d, 0);
    hatchCtx.lineTo(d - size, size);
  }
  hatchCtx.stroke();
  hatchCtx.globalAlpha = 1;
  hatchCtx.globalCompositeOperation = 'destination-in';
  hatchCtx.drawImage(solid, 0, 0);
  ctx.drawImage(hatch, 0, 0);
}

/** The outline of `solid`. With `casing`, two-tone: `color` outside and `casing` inside. */
export function drawOutline(
  ctx: CanvasRenderingContext2D,
  solid: HTMLCanvasElement,
  size: number,
  options: { color: string; line: number; casing?: string }
): void {
  if (options.casing) {
    ctx.drawImage(edgeOf(solid, size, options.line * 2, options.color), 0, 0);
    ctx.drawImage(edgeOf(solid, size, options.line, options.casing), 0, 0);
  } else {
    ctx.drawImage(edgeOf(solid, size, options.line, options.color), 0, 0);
  }
}

/** The band of `solid` within `width` pixels of its boundary, filled with `color`. */
function edgeOf(solid: HTMLCanvasElement, size: number, width: number, color: string): HTMLCanvasElement {
  const [inner, innerCtx] = makeCanvas(size);
  innerCtx.drawImage(solid, 0, 0);
  innerCtx.globalCompositeOperation = 'destination-in';
  const d = width * 0.7;
  const offsets: Array<[number, number]> = [[width, 0], [-width, 0], [0, width], [0, -width], [d, d], [-d, d], [d, -d], [-d, -d]];
  for (const [dx, dy] of offsets) innerCtx.drawImage(solid, dx, dy);
  const [edge, edgeCtx] = makeCanvas(size);
  edgeCtx.drawImage(solid, 0, 0);
  edgeCtx.globalCompositeOperation = 'destination-out';
  edgeCtx.drawImage(inner, 0, 0);
  edgeCtx.globalCompositeOperation = 'source-in';
  edgeCtx.fillStyle = color;
  edgeCtx.fillRect(0, 0, size, size);
  return edge;
}

export type Bounds = { minX: number; maxX: number; minY: number; maxY: number };

/** The silhouette's extent on the wall, in wall units. */
export function shapeBounds(shapes: ShadowShape[]): Bounds {
  const box = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
  const include = (x: number, y: number, r = 0) => {
    box.minX = Math.min(box.minX, x - r);
    box.maxX = Math.max(box.maxX, x + r);
    box.minY = Math.min(box.minY, y - r);
    box.maxY = Math.max(box.maxY, y + r);
  };
  for (const shape of shapes) {
    if (shape.type === 'circle') include(shape.x, shape.y, shape.r);
    else for (const [x, y] of shape.points) include(x, y);
  }
  return Number.isFinite(box.minX) ? box : { minX: -1, maxX: 1, minY: -1, maxY: 1 };
}

/**
 * Draws a silhouette zoomed so it, not the whole wall, fills `fill` of the shorter side, centred.
 * `paint` draws onto a square canvas that maps to the whole wall, like the other helpers here.
 */
export function drawFitted(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  shapes: ShadowShape[],
  fill: number,
  paint: (art: CanvasRenderingContext2D, size: number) => void
): void {
  const bounds = shapeBounds(shapes);
  const extent = Math.max(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY, 0.5);
  const size = Math.min(4096, Math.round((Math.min(width, height) * fill * WALL_HALF * 2) / extent));
  const [art, artCtx] = makeCanvas(size);
  paint(artCtx, size);
  const pxPerUnit = size / (WALL_HALF * 2);
  const centreX = ((bounds.minX + bounds.maxX) / 2 + WALL_HALF) * pxPerUnit;
  const centreY = (WALL_HALF - (bounds.minY + bounds.maxY) / 2) * pxPerUnit;
  ctx.drawImage(art, width / 2 - centreX, height / 2 - centreY);
}

/** A lamp-lit screen: hot in the upper middle, falling off to the edges. */
export function drawScreen(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  const gradient = ctx.createRadialGradient(
    width * 0.45, height * 0.38, Math.min(width, height) * 0.05,
    width * 0.5, height * 0.5, Math.max(width, height) * 0.75
  );
  gradient.addColorStop(0, token('--color-screen-hot', '#fcd999'));
  gradient.addColorStop(0.55, token('--color-screen-mid', '#f7a73b'));
  gradient.addColorStop(1, token('--color-screen-edge', '#733c1a'));
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);
}

/** Sets a canvas's backing size for the device and returns its drawing size in CSS pixels. */
export function fitCanvas(canvas: HTMLCanvasElement, cssSize: number): number {
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(cssSize * ratio);
  canvas.height = Math.round(cssSize * ratio);
  return canvas.width;
}
