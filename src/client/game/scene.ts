// The 3D stage: a relic between a lamp and a lit screen, with today's goal drawn on the screen.
import * as THREE from 'three';
import { MASK_SIZE, WALL_HALF, poseQuaternion, shadowShapes, targetMask } from '../../shared/gate';
import type { Gate, PartShape, Pose } from '../../shared/gate';
import { oklchToHex } from '../lib/color';
import { drawGoal, drawScreen, token } from '../lib/silhouette';

export type Stage = {
  canvas: HTMLCanvasElement;
  setPose(pose: Pose): void;
  /** Advance effects and draw one frame. */
  frame(dt: number): void;
  /** Fit the wall and relic into the space left between the top and bottom controls. */
  layout(freeTop: number, freeBottom: number): void;
  /** 0 to 1 while the shadow is locking in. */
  setLocking(amount: number): void;
  celebrate(reducedMotion: boolean): void;
  /** Show the solved state without effects, for a gate you already cleared. */
  showSolved(): void;
};

const WALL_Z = -3;
const WALL_SIZE = WALL_HALF * 2;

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

function canvasTexture(size: number, draw: (ctx: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) draw(ctx);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

export function createStage(host: HTMLElement, gate: Gate): Stage {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.domElement.classList.add('stage-canvas');
  host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = canvasTexture(256, (ctx) => {
    const g = ctx.createRadialGradient(128, 110, 10, 128, 128, 190);
    g.addColorStop(0, token('--night-800', '#161c35'));
    g.addColorStop(1, token('--night-950', '#070a1a'));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 256);
  });

  const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 100);

  // ---------- Light ----------
  // One lamp shines straight at the screen, so the shadow is an exact flat projection.
  const lamp = new THREE.DirectionalLight(new THREE.Color(token('--lamp-200', '#fcd999')), 2.6);
  lamp.position.set(0, 0, 10);
  lamp.castShadow = true;
  lamp.shadow.mapSize.set(2048, 2048);
  const cam = lamp.shadow.camera;
  cam.left = -WALL_HALF - 0.1;
  cam.right = WALL_HALF + 0.1;
  cam.top = WALL_HALF + 0.1;
  cam.bottom = -WALL_HALF - 0.1;
  cam.near = 1;
  cam.far = 20;
  lamp.shadow.bias = -0.0004;
  lamp.shadow.radius = 2;
  scene.add(lamp);

  scene.add(new THREE.HemisphereLight(new THREE.Color(token('--lamp-200', '#fcd999')), new THREE.Color(token('--night-700', '#252c48')), 0.55));
  const rim = new THREE.DirectionalLight(new THREE.Color(token('--moon-300', '#7dcaeb')), 1.4);
  rim.position.set(-5, 4, -1);
  scene.add(rim);

  // ---------- Relic ----------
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
    mesh.castShadow = true;
    relic.add(mesh);
  }
  relic.scale.setScalar(gate.scale);
  scene.add(relic);

  // ---------- Screen ----------
  const frame = new THREE.Mesh(
    new THREE.PlaneGeometry(WALL_SIZE + 0.36, WALL_SIZE + 0.36),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(token('--night-700', '#252c48')) })
  );
  frame.position.z = WALL_Z - 0.02;
  scene.add(frame);

  const screenMaterial = new THREE.MeshBasicMaterial({
    map: canvasTexture(512, (ctx) => drawScreen(ctx, 512, 512)),
  });
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(WALL_SIZE, WALL_SIZE), screenMaterial);
  screen.position.z = WALL_Z;
  scene.add(screen);

  // The cast shadow, drawn in night ink over the screen
  const shadowCatcher = new THREE.Mesh(
    new THREE.PlaneGeometry(WALL_SIZE, WALL_SIZE),
    new THREE.ShadowMaterial({ color: new THREE.Color(token('--night-900', '#0d1226')), opacity: 0.9 })
  );
  shadowCatcher.position.z = WALL_Z + 0.005;
  shadowCatcher.receiveShadow = true;
  scene.add(shadowCatcher);

  // The goal outline
  const goalShapes = shadowShapes(gate, gate.target);
  const goalMaterial = new THREE.MeshBasicMaterial({
    map: canvasTexture(1024, (ctx) =>
      drawGoal(ctx, 1024, goalShapes, {
        color: token('--color-goal', '#7dcaeb'),
        casing: token('--color-goal-ink', '#125b8a'),
        hatchColor: token('--color-goal-ink', '#125b8a'),
        line: 5,
        hatchAlpha: 0.6,
      })
    ),
    transparent: true,
    depthWrite: false,
  });
  const goal = new THREE.Mesh(new THREE.PlaneGeometry(WALL_SIZE, WALL_SIZE), goalMaterial);
  goal.position.z = WALL_Z + 0.01;
  goal.renderOrder = 2;
  scene.add(goal);

  // ---------- Celebration ----------
  let sparks: { points: THREE.Points; velocity: Float32Array; age: number } | null = null;
  let glow = 0; // screen brightening after a clear
  let goalFade = 1;
  let goalTarget = 1;

  function spawnSparks() {
    const mask = targetMask(gate);
    const cells: number[] = [];
    mask.forEach((v, i) => {
      if (v) cells.push(i);
    });
    const count = Math.min(160, cells.length);
    const positions = new Float32Array(count * 3);
    const velocity = new Float32Array(count * 3);
    const unit = WALL_SIZE / MASK_SIZE;
    for (let i = 0; i < count; i++) {
      const cell = cells[Math.floor(Math.random() * cells.length)] ?? 0;
      positions[i * 3] = -WALL_HALF + ((cell % MASK_SIZE) + 0.5) * unit;
      positions[i * 3 + 1] = WALL_HALF - (Math.floor(cell / MASK_SIZE) + 0.5) * unit;
      positions[i * 3 + 2] = WALL_Z + 0.05;
      velocity[i * 3] = (Math.random() - 0.5) * 0.7;
      velocity[i * 3 + 1] = 0.5 + Math.random() * 1.1;
      velocity[i * 3 + 2] = 0.8 + Math.random() * 1.6;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const material = new THREE.PointsMaterial({
      color: new THREE.Color(token('--lamp-300', '#fbc369')),
      size: 0.07,
      transparent: true,
      opacity: 1,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const points = new THREE.Points(geometry, material);
    scene.add(points);
    sparks = { points, velocity, age: 0 };
  }

  function stepSparks(dt: number) {
    if (!sparks) return;
    sparks.age += dt;
    const attribute = sparks.points.geometry.getAttribute('position');
    const array = attribute.array;
    for (let i = 0; i < array.length; i++) {
      array[i] = (array[i] ?? 0) + (sparks.velocity[i] ?? 0) * dt;
    }
    attribute.needsUpdate = true;
    const material = sparks.points.material;
    if (material instanceof THREE.PointsMaterial) material.opacity = Math.max(0, 1 - sparks.age / 1.8);
    if (sparks.age > 1.8) {
      scene.remove(sparks.points);
      sparks.points.geometry.dispose();
      if (material instanceof THREE.PointsMaterial) material.dispose();
      sparks = null;
    }
  }

  const q = new THREE.Quaternion();

  return {
    canvas: renderer.domElement,
    setPose(pose) {
      const [x, y, z, w] = poseQuaternion(pose);
      relic.quaternion.copy(q.set(x, y, z, w));
    },
    layout(freeTop, freeBottom) {
      const width = Math.max(1, host.clientWidth);
      const height = Math.max(1, host.clientHeight);
      renderer.setSize(width, height);
      camera.aspect = width / height;
      const free = Math.max(160, height - freeTop - freeBottom) / height;
      const radius = 3.25;
      const tanHalf = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
      const distance = radius / (tanHalf * Math.min(free, camera.aspect));
      const look = new THREE.Vector3(0, -0.1, -1.5);
      const direction = new THREE.Vector3(0.34, 0.24, 1).normalize();
      camera.position.copy(look).addScaledVector(direction, distance);
      camera.lookAt(look);
      camera.setViewOffset(width, height, 0, (freeBottom - freeTop) / 2, width, height);
      camera.updateProjectionMatrix();
    },
    setLocking(amount) {
      goalMaterial.opacity = 0.85 + 0.15 * Math.sin(amount * Math.PI);
      screenMaterial.color.setScalar(1 + amount * 0.12);
    },
    celebrate(reducedMotion) {
      goalTarget = 0;
      glow = 1;
      if (!reducedMotion) spawnSparks();
    },
    showSolved() {
      goalTarget = 0;
      goalFade = 0;
      goalMaterial.opacity = 0;
    },
    frame(dt) {
      if (goalFade !== goalTarget) {
        goalFade += (goalTarget - goalFade) * Math.min(1, dt * 4);
        if (Math.abs(goalFade - goalTarget) < 0.01) goalFade = goalTarget;
        goalMaterial.opacity = goalFade;
      }
      if (glow > 0) {
        glow = Math.max(0, glow - dt * 0.8);
        screenMaterial.color.setScalar(1 + glow * 0.22);
      }
      stepSparks(dt);
      renderer.render(scene, camera);
    },
  };
}
