import * as THREE from 'three';

// ---------- Today's puzzle seed (same for everyone on the same day) ----------
function mulberry32(a: number) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const now = new Date();
const seed =
  now.getUTCFullYear() * 10000 + (now.getUTCMonth() + 1) * 100 + now.getUTCDate();
const rand = mulberry32(seed);

// ---------- Page + renderer ----------
document.body.innerHTML = '';
document.body.style.cssText =
  'margin:0;overflow:hidden;background:#0d0b22;font-family:Georgia,"Times New Roman",serif;';

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.domElement.style.cssText = 'display:block;touch-action:none;';
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0d0b22);

const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);

function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  const dist = w / h < 1 ? 12 : 8;
  camera.position.set(dist * 0.4, dist * 0.42, dist);
  camera.lookAt(0, -0.3, -1.5);
  camera.updateProjectionMatrix();
}

// ---------- Lights: the shadow is cast by one light shining straight at the wall ----------
scene.add(new THREE.AmbientLight(0x8a7fd0, 0.55));

const shadowLight = new THREE.DirectionalLight(0xffffff, 1.6);
shadowLight.position.set(0, 0, 8);
shadowLight.castShadow = true;
shadowLight.shadow.mapSize.set(1024, 1024);
shadowLight.shadow.camera.left = -2.5;
shadowLight.shadow.camera.right = 2.5;
shadowLight.shadow.camera.top = 2.5;
shadowLight.shadow.camera.bottom = -2.5;
shadowLight.shadow.camera.near = 1;
shadowLight.shadow.camera.far = 20;
scene.add(shadowLight);

const fill = new THREE.PointLight(0xb69cff, 40, 40);
fill.position.set(5, 5, 7);
scene.add(fill);

// ---------- The relic (a new one every day, built from today's seed) ----------
const relic = new THREE.Group();
const relicMat = new THREE.MeshStandardMaterial({
  color: new THREE.Color().setHSL(0.7 + (rand() - 0.5) * 0.1, 0.7, 0.58),
  roughness: 0.4,
  metalness: 0.2,
});

function between(min: number, max: number) {
  return min + rand() * (max - min);
}

function addPart(geo: THREE.BufferGeometry, x: number, y: number, z: number) {
  const mesh = new THREE.Mesh(geo, relicMat);
  mesh.position.set(x, y, z);
  mesh.rotation.set(rand() * Math.PI, rand() * Math.PI, rand() * Math.PI);
  mesh.castShadow = true;
  mesh.layers.enable(1); // layer 1 = what the "shadow camera" sees
  relic.add(mesh);
}

const partCount = 4 + Math.floor(rand() * 4);
let px = 0;
let py = 0;
let pz = 0;
for (let i = 0; i < partCount; i++) {
  px = Math.max(-0.9, Math.min(0.9, px + between(-0.7, 0.7)));
  py = Math.max(-0.9, Math.min(0.9, py + between(-0.7, 0.7)));
  pz = Math.max(-0.9, Math.min(0.9, pz + between(-0.7, 0.7)));
  const kind = Math.floor(rand() * 5);
  let geo: THREE.BufferGeometry;
  if (kind === 0) {
    geo = new THREE.SphereGeometry(between(0.3, 0.5), 24, 16);
  } else if (kind === 1) {
    geo = new THREE.ConeGeometry(
      between(0.3, 0.45),
      between(0.7, 1.1),
      4 + Math.floor(rand() * 3),
    );
  } else if (kind === 2) {
    geo = new THREE.CylinderGeometry(
      between(0.2, 0.35),
      between(0.2, 0.35),
      between(0.8, 1.4),
      12,
    );
  } else if (kind === 3) {
    geo = new THREE.BoxGeometry(
      between(0.35, 0.5),
      between(0.35, 0.5),
      between(0.35, 0.5),
    );
  } else {
    const long = between(0.9, 1.6);
    const axis = Math.floor(rand() * 3);
    geo = new THREE.BoxGeometry(
      axis === 0 ? long : 0.4,
      axis === 1 ? long : 0.4,
      axis === 2 ? long : 0.4,
    );
  }
  addPart(geo, px, py, pz);
}

// Center the relic and keep it small enough to fit the wall
const relicBox = new THREE.Box3().setFromObject(relic);
const relicCenter = relicBox.getCenter(new THREE.Vector3());
relic.children.forEach((child) => child.position.sub(relicCenter));
const relicDiagonal = relicBox.getSize(new THREE.Vector3()).length();
if (relicDiagonal > 4.4) relic.scale.setScalar(4.4 / relicDiagonal);
scene.add(relic);

// ---------- The wall ----------
const wall = new THREE.Mesh(
  new THREE.PlaneGeometry(5, 5),
  new THREE.MeshStandardMaterial({ color: 0x2a2550, roughness: 1 }),
);
wall.position.z = -3;
wall.receiveShadow = true;
scene.add(wall);

// ---------- Reading a shadow as a black-and-white picture ----------
const N = 128;
const rt = new THREE.WebGLRenderTarget(N, N);
const maskCam = new THREE.OrthographicCamera(-2.5, 2.5, 2.5, -2.5, 0.1, 30);
maskCam.position.set(0, 0, 10);
maskCam.layers.set(1);
const blackMat = new THREE.MeshBasicMaterial({ color: 0x000000 });
const pixels = new Uint8Array(N * N * 4);

function readMask(): Uint8Array {
  const oldBackground = scene.background;
  scene.background = null;
  scene.overrideMaterial = blackMat;
  renderer.setClearColor(0xffffff, 1);
  renderer.setRenderTarget(rt);
  renderer.clear();
  renderer.render(scene, maskCam);
  renderer.readRenderTargetPixels(rt, 0, 0, N, N, pixels);
  renderer.setRenderTarget(null);
  scene.overrideMaterial = null;
  scene.background = oldBackground;

  const mask = new Uint8Array(N * N);
  for (let i = 0; i < N * N; i++) {
    mask[i] = (pixels[i * 4] ?? 255) < 128 ? 1 : 0; // dark pixel = shadow
  }
  return mask;
}

function overlap(a: Uint8Array, b: Uint8Array): number {
  let both = 0;
  let either = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] && b[i]) both++;
    if (a[i] || b[i]) either++;
  }
  return either ? both / either : 0;
}

// ---------- The relic's pose is just TWO numbers: yaw (left/right) and pitch (up/down) ----------
const X_AXIS = new THREE.Vector3(1, 0, 0);
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const qPitch = new THREE.Quaternion();
const qYaw = new THREE.Quaternion();
let yaw = 0;
let pitch = 0;

function applyPose() {
  qPitch.setFromAxisAngle(X_AXIS, pitch);
  qYaw.setFromAxisAngle(Y_AXIS, yaw);
  relic.quaternion.multiplyQuaternions(qPitch, qYaw);
}

function randomPose() {
  return {
    yaw: (rand() * 2 - 1) * 1.3,
    pitch: (rand() * 2 - 1) * 0.9,
  };
}

// ---------- Today's mystery shape ----------
const targetPose = randomPose();
yaw = targetPose.yaw;
pitch = targetPose.pitch;
applyPose();
const targetMask = readMask();

// Start from a different pose so the puzzle is not already solved
for (let tries = 0; tries < 20; tries++) {
  const p = randomPose();
  yaw = p.yaw;
  pitch = p.pitch;
  applyPose();
  if (overlap(readMask(), targetMask) < 0.6) break;
}

// Paint the mystery shape on the wall as a glowing violet area
function makeTargetTexture(mask: Uint8Array): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = N;
  canvas.height = N;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(N, N);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const inside = mask[(N - 1 - y) * N + x] === 1;
      const o = (y * N + x) * 4;
      img.data[o] = 196;
      img.data[o + 1] = 160;
      img.data[o + 2] = 255;
      img.data[o + 3] = inside ? 150 : 0;
    }
  }
  ctx.putImageData(img, 0, 0);
  return new THREE.CanvasTexture(canvas);
}

const target = new THREE.Mesh(
  new THREE.PlaneGeometry(5, 5),
  new THREE.MeshBasicMaterial({
    map: makeTargetTexture(targetMask),
    transparent: true,
    depthWrite: false,
  }),
);
target.position.z = -2.99;
scene.add(target);

// ---------- Text on screen ----------
const ui = document.createElement('div');
ui.style.cssText =
  'position:fixed;left:0;right:0;top:0;padding:16px 14px;color:#ece7ff;text-align:center;pointer-events:none;';
ui.innerHTML =
  '<div style="font-size:26px;font-weight:700;letter-spacing:0.5px">Umbra Daily</div>' +
  '<div style="margin-top:4px;font-size:14px;opacity:0.75">Turn the relic. Pink is your shadow, violet is the goal, green means matched!</div>' +
  '<div style="margin:12px auto 0;width:min(320px,80%);height:12px;background:#2a2550;border-radius:6px;overflow:hidden">' +
  '<div id="bar" style="height:100%;width:0%;background:#a78bfa"></div></div>' +
  '<div id="pct" style="margin-top:6px;font-size:20px;font-weight:700">0%</div>' +
  '<div id="msg" style="margin-top:6px;font-size:22px;color:#d8c9ff;min-height:28px"></div>';
document.body.appendChild(ui);
const bar = ui.querySelector('#bar') as HTMLDivElement;
const pct = ui.querySelector('#pct') as HTMLDivElement;
const msg = ui.querySelector('#msg') as HTMLDivElement;

// ---------- A small picture that shows both shadows on top of each other ----------
const hud = document.createElement('canvas');
hud.width = N;
hud.height = N;
hud.style.cssText =
  'position:fixed;right:16px;bottom:16px;width:min(180px,40vw);height:min(180px,40vw);border-radius:12px;border:1px solid #4b3f8f;background:#15122f;pointer-events:none;image-rendering:pixelated;';
document.body.appendChild(hud);
const hudCtx = hud.getContext('2d')!;
const hudImg = hudCtx.createImageData(N, N);

function drawHud(live: Uint8Array) {
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const i = (N - 1 - y) * N + x;
      const o = (y * N + x) * 4;
      const isTarget = targetMask[i] === 1;
      const isLive = live[i] === 1;
      let r = 21;
      let g = 18;
      let b = 47;
      if (isTarget && isLive) {
        r = 74;
        g = 222;
        b = 128;
      } else if (isTarget) {
        r = 167;
        g = 139;
        b = 250;
      } else if (isLive) {
        r = 244;
        g = 114;
        b = 182;
      }
      hudImg.data[o] = r;
      hudImg.data[o + 1] = g;
      hudImg.data[o + 2] = b;
      hudImg.data[o + 3] = 255;
    }
  }
  hudCtx.putImageData(hudImg, 0, 0);
}

// ---------- Talking to the server (it remembers each player) ----------
type PlayerInfo = {
  username: string;
  clearedToday: boolean;
  streak: number;
  best: number;
  clears: number;
  xp: number;
  level: number;
  rank: string;
  xpGained: number;
};

async function loadInfo(): Promise<PlayerInfo | null> {
  try {
    const res = await fetch('/api/state');
    if (!res.ok) return null;
    return (await res.json()) as PlayerInfo;
  } catch {
    return null;
  }
}

async function sendClear(seconds: number): Promise<PlayerInfo | null> {
  try {
    const res = await fetch('/api/clear', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seconds, mask: packMask(targetMask) }),
    });
    if (!res.ok) return null;
    return (await res.json()) as PlayerInfo;
  } catch {
    return null;
  }
}

// ---------- The result card ----------
const startTime = performance.now();
let clearTime = 0;
let finished = false;

const card = document.createElement('div');
card.style.cssText =
  'position:fixed;left:50%;top:56%;transform:translate(-50%,-50%);width:min(320px,86vw);padding:22px;border-radius:16px;background:rgba(21,18,47,0.96);border:1px solid #4b3f8f;color:#ece7ff;text-align:center;display:none;box-shadow:0 12px 40px rgba(0,0,0,0.5);';
document.body.appendChild(card);

const resultPill = document.createElement('button');
resultPill.textContent = 'Show result';
resultPill.style.cssText =
  'position:fixed;left:50%;bottom:64px;transform:translateX(-50%);display:none;padding:8px 16px;border-radius:999px;border:1px solid #4b3f8f;background:#15122f;color:#ece7ff;font:inherit;font-size:13px;cursor:pointer;';
resultPill.addEventListener('click', () => {
  card.style.display = 'block';
  resultPill.style.display = 'none';
});
document.body.appendChild(resultPill);

function showCard(info: PlayerInfo | null, seconds: number | null) {
const quest1 = (seconds ?? 999) < 30;
const quest2 = info?.rank === 'S';
const quest3 = true; // no hint button in game, so always true
const questsDone = (quest1 ? 1 : 0) + (quest2 ? 1 : 0) + (quest3 ? 1 : 0);
const questsHtml = `<div style="margin-top:10px; text-align:left; font-size:13px;">
  <div>${quest1 ? '✅' : '⬜'} ⚡ Speed Demon - Clear in under 30s</div>
  <div>${quest2 ? '✅' : '⬜'} 🎯 Perfect Match - Rank S</div>
  <div>${quest3 ? '✅' : '⬜'} 👁️ No Hints - No hints used</div>
  <div style="margin-top:4px;">Quests: ${questsDone}/3 - +${questsDone * 10} XP bonus</div>
</div>`;
  let html =
    '<div style="display:flex;justify-content:space-between;align-items:center;font-size:14px;opacity:0.85">' +
    '<span>Gate cleared</span>' +
    '<button id="hide-card" style="background:none;border:0;color:#b9aef0;font:inherit;font-size:13px;cursor:pointer">Hide</button></div>';
  if (info) {
    const rank = info.rank || '-';
    const color = rank === 'S' ? '#fbbf24' : rank === 'A' ? '#c4b5fd' : '#ece7ff';
    const time = seconds === null ? '' : seconds + 's \u00b7 ';
    const gained =
      info.xpGained > 0 ? '+' + info.xpGained + ' XP' : 'Already collected today';
    html +=
      '<div style="font-size:64px;font-weight:700;line-height:1;margin:8px 0;color:' +
      color +
      '">' +
      rank +
      '</div>' +
      '<div style="font-size:22px;font-weight:700">Day ' +
      info.streak +
      ' streak</div>' +
      '<div style="font-size:15px;margin-top:6px">' +
      time +
      gained +
      '</div>' +
      '<div style="margin:12px 0 4px;font-size:14px">Level ' +
      info.level +
      '</div>' +
      '<div style="height:8px;background:#2a2550;border-radius:4px;overflow:hidden">' +
      '<div style="height:100%;width:' +
      (info.xp % 100) +
      '%;background:#a78bfa"></div></div>' +
      '<div style="font-size:13px;opacity:0.7;margin-top:8px">Best streak: ' +
      info.best +
      ' \u00b7 Shadows collected: ' +
      info.clears +
      '</div>' +
      questsHtml;
  } else {
    html +=
      '<div style="font-size:24px;font-weight:700;margin:8px 0">Nice work!</div>' +
      '<div style="font-size:14px;opacity:0.7">Your progress could not be saved this time.</div>';
  }
  html +=
    '<div style="margin-top:14px;font-size:14px;opacity:0.85">Come back tomorrow for a new gate. Share your streak in the comments!</div>';
  card.innerHTML = html;
  card.style.display = 'block';
  resultPill.style.display = 'none';
  const hideBtn = card.querySelector('#hide-card') as HTMLButtonElement | null;
  hideBtn?.addEventListener('click', () => {
    card.style.display = 'none';
    resultPill.style.display = 'block';
  });
}

// TEST ONLY: delete this button before you submit
const resetBtn = document.createElement('button');
resetBtn.textContent = 'Reset (test)';
resetBtn.style.cssText =
  'position:fixed;left:16px;bottom:16px;padding:8px 12px;border-radius:8px;border:1px solid #4b3f8f;background:#15122f;color:#b9aef0;font-size:12px;cursor:pointer;';
resetBtn.addEventListener('click', async () => {
  try {
    await fetch('/api/reset', { method: 'POST' });
  } catch {
    // ignore
  }
  location.reload();
});
document.body.appendChild(resetBtn);

// ---------- Shadow army: a collection of every shadow you have cleared ----------
type ArmyEntry = { day: string; rank: string; seconds: number; mask: string };

// Shrink the 128x128 shadow to 32x32 and pack it into a short text string
function packMask(mask: Uint8Array): string {
  const S = 32;
  const B = N / S;
  const bytes = new Uint8Array((S * S) / 8);
  for (let cy = 0; cy < S; cy++) {
    for (let cx = 0; cx < S; cx++) {
      let count = 0;
      for (let dy = 0; dy < B; dy++) {
        for (let dx = 0; dx < B; dx++) {
          count += mask[(cy * B + dy) * N + cx * B + dx] ?? 0;
        }
      }
      if (count >= (B * B) / 2) {
        const idx = cy * S + cx;
        bytes[idx >> 3] = (bytes[idx >> 3] ?? 0) | (1 << (idx & 7));
      }
    }
  }
  let bin = '';
  bytes.forEach((b) => {
    bin += String.fromCharCode(b);
  });
  return btoa(bin);
}

function drawShadow(canvas: HTMLCanvasElement, packed: string, color: string) {
  const S = 32;
  canvas.width = S;
  canvas.height = S;
  const ctx = canvas.getContext('2d')!;
  let bin = '';
  try {
    bin = atob(packed);
  } catch {
    return;
  }
  ctx.fillStyle = color;
  for (let idx = 0; idx < S * S; idx++) {
    const byte = bin.charCodeAt(idx >> 3) || 0;
    if (byte & (1 << (idx & 7))) {
      ctx.fillRect(idx % S, S - 1 - Math.floor(idx / S), 1, 1);
    }
  }
}

function rankColor(rank: string): string {
  const colors: Record<string, string> = {
    S: '#fbbf24',
    A: '#c4b5fd',
    B: '#93c5fd',
    C: '#86efac',
    D: '#fdba74',
    E: '#cbd5e1',
  };
  return colors[rank] ?? '#cbd5e1';
}

const armyBtn = document.createElement('button');
armyBtn.textContent = 'Shadow army';
armyBtn.style.cssText =
  'position:fixed;left:50%;bottom:16px;transform:translateX(-50%);padding:9px 18px;border-radius:999px;border:1px solid #4b3f8f;background:#15122f;color:#ece7ff;font:inherit;font-size:14px;cursor:pointer;';
armyBtn.style.bottom = '16px';
armyBtn.style.left = 'auto';
armyBtn.style.right = '10px';
armyBtn.style.transform = 'none';
armyBtn.style.fontSize = '12px';
armyBtn.style.padding = '6px 10px';
  document.body.appendChild(armyBtn);
const followBtn = document.createElement('button');
followBtn.style.cssText = armyBtn.style.cssText;
followBtn.style.bottom = '64px';
followBtn.style.left = 'auto';
followBtn.style.right = '10px';
followBtn.style.transform = 'none';
followBtn.style.fontSize = '12px';
followBtn.style.padding = '6px 10px';
followBtn.textContent = '➕ Follow r/umbradaily_dev';

followBtn.onclick = () => {
  window.open('https://www.reddit.com/r/umbradaily_dev/', '_blank');
};
document.body.appendChild(followBtn);
const shareBtn = document.createElement('button');
shareBtn.textContent = '💬 Post my clear in comments';
shareBtn.style.bottom = '112px';
shareBtn.style.left = 'auto';
shareBtn.style.right = '10px';
shareBtn.style.transform = 'none';
shareBtn.style.fontSize = '12px';
shareBtn.style.padding = '6px 10px';
shareBtn.style.cssText = armyBtn.style.cssText;
shareBtn.onclick = async () => {
  const text = "I cleared today's gate! My rank was S, my streak is growing, and I added 1 more shadow to my army. Can you beat me?";
  try {
    await navigator.clipboard.writeText(text);
    shareBtn.textContent = '✅ Copied! Paste it in comments';
  } catch (e) {
    prompt('Copy this and paste it in comments:', text);
  }
};
document.body.appendChild(shareBtn);
const armyPanel = document.createElement('div');
armyPanel.style.cssText =
  'position:fixed;inset:0;z-index:20;display:none;overflow:auto;padding:24px 16px;box-sizing:border-box;background:rgba(13,11,34,0.98);color:#ece7ff;text-align:center;';
document.body.appendChild(armyPanel);

async function openArmy() {
  armyPanel.style.display = 'block';
  armyPanel.innerHTML = '<div style="margin-top:40px;opacity:0.7">Gathering your shadows...</div>';

  let entries: ArmyEntry[] = [];
  try {
    const res = await fetch('/api/army');
    if (res.ok) {
      const data = (await res.json()) as { entries?: ArmyEntry[] };
      entries = data.entries ?? [];
    }
  } catch {
    // show an empty army if the server is not reachable
  }

  armyPanel.innerHTML = '';

  const title = document.createElement('div');
  title.style.cssText = 'font-size:28px;font-weight:700;';
  title.textContent = 'Your shadow army';
  armyPanel.appendChild(title);

  const sub = document.createElement('div');
  sub.style.cssText = 'margin-top:6px;font-size:14px;opacity:0.75;';
  sub.textContent =
    entries.length === 0
      ? 'Clear a gate to extract your first shadow.'
      : entries.length + (entries.length === 1 ? ' shadow collected' : ' shadows collected');
  armyPanel.appendChild(sub);

  const grid = document.createElement('div');
  grid.style.cssText =
    'display:grid;grid-template-columns:repeat(auto-fill,minmax(88px,1fr));gap:12px;max-width:520px;margin:22px auto;';
  entries
    .slice()
    .reverse()
    .forEach((entry) => {
      const color = rankColor(entry.rank);
      const tile = document.createElement('div');
      tile.style.cssText =
        'padding:8px;border-radius:12px;background:#15122f;border:1px solid ' + color + ';';
      const pic = document.createElement('canvas');
      pic.style.cssText =
        'width:64px;height:64px;image-rendering:pixelated;display:block;margin:0 auto;';
      drawShadow(pic, entry.mask, color);
      const label = document.createElement('div');
      label.style.cssText = 'margin-top:6px;font-size:12px;opacity:0.85;';
      label.textContent = entry.day.slice(5) + ' \u00b7 ' + entry.rank;
      tile.appendChild(pic);
      tile.appendChild(label);
      grid.appendChild(tile);
    });
  armyPanel.appendChild(grid);

  const close = document.createElement('button');
  close.textContent = 'Close';
  close.style.cssText =
    'padding:10px 24px;border-radius:999px;border:0;background:#a78bfa;color:#1a1040;font:inherit;font-weight:700;cursor:pointer;';
  close.addEventListener('click', () => {
    armyPanel.style.display = 'none';
  });
  armyPanel.appendChild(close);
}

armyBtn.addEventListener('click', () => {
  void openArmy();
});

// ---------- Turning the relic with finger or mouse ----------
let dragging = false;
let lastX = 0;
let lastY = 0;
let cleared = false;
const el = renderer.domElement;

el.addEventListener('pointerdown', (e) => {
  dragging = true;
  lastX = e.clientX;
  lastY = e.clientY;
  el.setPointerCapture(e.pointerId);
});
el.addEventListener('pointermove', (e) => {
  if (!dragging || cleared) return;
  const dx = e.clientX - lastX;
  const dy = e.clientY - lastY;
  lastX = e.clientX;
  lastY = e.clientY;
  yaw += dx * 0.006;
  pitch = Math.max(-1.4, Math.min(1.4, pitch + dy * 0.006));
  applyPose();
});
const stopDrag = () => {
  dragging = false;
};
el.addEventListener('pointerup', stopDrag);
el.addEventListener('pointercancel', stopDrag);

// ---------- The game loop ----------
let lastCheck = 0;

async function finishGame() {
  const seconds = Math.max(1, Math.round((clearTime - startTime) / 1000));
  const info = await sendClear(seconds);
  showCard(info, seconds);
}

function animate(time: number) {
  requestAnimationFrame(animate);

  if (cleared) {
    if (!finished) {
      // The relic slides into the perfect spot
      yaw += (targetPose.yaw - yaw) * 0.2;
      pitch += (targetPose.pitch - pitch) * 0.2;
      applyPose();
      if (
        Math.abs(targetPose.yaw - yaw) < 0.002 &&
        Math.abs(targetPose.pitch - pitch) < 0.002
      ) {
        yaw = targetPose.yaw;
        pitch = targetPose.pitch;
        applyPose();
        bar.style.width = '100%';
        pct.textContent = '100%';
        msg.textContent = 'Gate cleared!';
        drawHud(targetMask);
        finished = true;
        void finishGame();
      }
    }
  } else if (time - lastCheck > 120) {
    lastCheck = time;
    const live = readMask();
    const score = overlap(live, targetMask);
    drawHud(live);
    const percent = Math.round(score * 100);
    bar.style.width = percent + '%';
    pct.textContent = percent + '%';
    const close =
      Math.abs(yaw - targetPose.yaw) < 0.2 &&
      Math.abs(pitch - targetPose.pitch) < 0.2;
    if (score >= 0.8 || close) {
      cleared = true;
      clearTime = time;
      msg.textContent = 'Locked in...';
    }
  }

  renderer.render(scene, camera);
}

window.addEventListener('resize', resize);
resize();
requestAnimationFrame(animate);

// ---------- Ask the server if you already cleared today ----------
void loadInfo().then((info) => {
  if (info && info.clearedToday && !cleared) {
    cleared = true;
    finished = true;
    yaw = targetPose.yaw;
    pitch = targetPose.pitch;
    applyPose();
    bar.style.width = '100%';
    pct.textContent = '100%';
    msg.textContent = 'You already cleared today!';
    drawHud(targetMask);
    showCard(info, null);
  }
});