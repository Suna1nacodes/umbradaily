// Records the demo video: drives the real game through headless Chrome, captures every frame,
// and encodes a 1920x1080 MP4 with ffmpeg. Build first (npm run build); needs Chrome and ffmpeg.
//
// Usage: npm run video, or node tools/demo/record-video.mjs [output.mp4]
// Set CHROME or FFMPEG to point at the programs if they are not in the usual places.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..', '..');
const output = path.resolve(process.argv[2] ?? path.join(repo, 'video', 'umbra-daily-demo.mp4'));
const SERVER_PORT = 5175;
const DEBUG_PORT = 9343;
const BASE = `http://localhost:${SERVER_PORT}`;
const WIDTH = 1536; // CSS pixels; frames come out at 1920 x 1080
const HEIGHT = 864;
const SCALE = 1.25;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function findChrome() {
  const candidates = [
    process.env.CHROME,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ];
  const found = candidates.find((file) => file && fs.existsSync(file));
  if (!found) throw new Error('Chrome not found. Set CHROME to its path.');
  return found;
}

async function waitFor(check, timeout, label) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (await check()) return;
    await sleep(100);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

// ---------- A small DevTools protocol client ----------

function connect(url) {
  const socket = new WebSocket(url);
  let nextId = 0;
  const pending = new Map();
  const listeners = new Map();
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result);
    } else if (message.method) {
      for (const listener of listeners.get(message.method) ?? []) listener(message.params);
    }
  });
  return new Promise((resolve) => {
    socket.addEventListener('open', () =>
      resolve({
        send(method, params = {}) {
          return new Promise((res, rej) => {
            nextId += 1;
            pending.set(nextId, { resolve: res, reject: rej });
            socket.send(JSON.stringify({ id: nextId, method, params }));
          });
        },
        on(method, listener) {
          listeners.set(method, [...(listeners.get(method) ?? []), listener]);
        },
        close() {
          socket.close();
        },
      })
    );
  });
}

// ---------- Start the demo server and the browser ----------

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'umbra-video-'));
const framesDir = path.join(work, 'frames');
fs.mkdirSync(framesDir);

const server = spawn(process.execPath, [path.join(here, 'server.mjs'), repo, String(SERVER_PORT)], { stdio: 'ignore' });
const chrome = spawn(
  findChrome(),
  [
    '--headless=new',
    `--remote-debugging-port=${DEBUG_PORT}`,
    `--user-data-dir=${path.join(work, 'profile')}`,
    `--window-size=${WIDTH},${HEIGHT}`,
    '--hide-scrollbars',
    '--mute-audio',
    '--no-first-run',
    'about:blank',
  ],
  { stdio: 'ignore' }
);

let cdp;
try {
  await waitFor(() => fetch(`${BASE}/__demo/activity`).then((r) => r.ok, () => false), 20000, 'the demo server');
  let target;
  await waitFor(
    async () => {
      try {
        const list = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`)).json();
        target = list.find((t) => t.type === 'page');
        return Boolean(target);
      } catch {
        return false;
      }
    },
    20000,
    'Chrome'
  );
  cdp = await connect(target.webSocketDebuggerUrl);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: SCALE, mobile: false });

  const run = async (expression) => {
    const result = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text + ' in ' + expression);
    return result.result.value;
  };
  const studio = (call) => run(`studio.${call}`);

  await cdp.send('Page.navigate', { url: `${BASE}/__demo/studio.html` });
  await waitFor(() => run('document.readyState === "complete" && document.fonts.status === "loaded"').catch(() => false), 15000, 'the studio');
  await run('document.fonts.load("800 76px \'Big Shoulders Stencil Variable\'")');

  // ---------- Input, with a visible finger ----------

  const mouse = (type, x, y, extra = {}) =>
    cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, ...extra });

  /** Where an element sits on screen, waiting briefly for it to finish arriving. */
  async function locate(path) {
    let point = null;
    await waitFor(async () => (point = await studio(`locate(${JSON.stringify(path)})`)), 4000, path.join(' > '));
    return point;
  }

  async function tap(path, { hold = 140 } = {}) {
    const { x, y } = await locate(path);
    await studio(`touch(${x}, ${y}, 'move')`);
    await sleep(260);
    await studio(`touch(${x}, ${y}, 'down')`);
    await mouse('mousePressed', x, y, { buttons: 1 });
    await sleep(hold);
    await mouse('mouseReleased', x, y, { buttons: 0 });
    await studio(`touch(${x}, ${y}, 'up')`);
  }

  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

  /**
   * Calls fn with eased progress from 0 to 1 over ms of wall time. Each input event takes a frame
   * or two to land, so steps follow the clock instead of a fixed count.
   */
  async function overTime(ms, fn) {
    const start = Date.now();
    for (;;) {
      const t = Math.min(1, (Date.now() - start) / ms);
      if (!(await fn(ease(t)))) await sleep(8);
      if (t >= 1) return;
    }
  }

  /** Drags by (dx, dy) and pauses before letting go, so the relic stops exactly there. */
  async function drag(x, y, dx, dy, ms) {
    await studio(`touch(${x}, ${y}, 'move')`);
    await sleep(220);
    await studio(`touch(${x}, ${y}, 'down')`);
    await mouse('mousePressed', x, y, { buttons: 1 });
    let lastX = x;
    let lastY = y;
    await overTime(ms, async (t) => {
      const nx = Math.round(x + dx * t);
      const ny = Math.round(y + dy * t);
      if (nx === lastX && ny === lastY) return false;
      studio(`touch(${nx}, ${ny}, 'down')`).catch(() => {});
      await mouse('mouseMoved', nx, ny, { buttons: 1 });
      lastX = nx;
      lastY = ny;
      return true;
    });
    await sleep(160);
    await mouse('mouseReleased', x + dx, y + dy, { buttons: 0 });
    await studio(`touch(${x + dx}, ${y + dy}, 'up')`);
  }

  async function scroll(path, total, ms) {
    await locate(path);
    await studio(`swipe(${JSON.stringify(path)}, ${total}, ${ms})`);
  }

  async function openInPhone(url) {
    await studio(`phone(${JSON.stringify(url)})`);
    await sleep(300);
    await waitFor(() => studio('ready()').catch(() => false), 20000, url);
  }

  const match = async () => Number.parseInt((await studio(`read('#match-value')`)) ?? '0', 10) || 0;

  // ---------- Record ----------

  // Chrome sends a frame only when the page changes, and the next one only after an ack,
  // so ack first and write in the background.
  const frames = [];
  const writes = [];
  cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
    const file = path.join(framesDir, `f${String(frames.length).padStart(5, '0')}.jpg`);
    frames.push({ file, t: metadata.timestamp, arrived: Date.now() });
    writes.push(fs.promises.writeFile(file, Buffer.from(data, 'base64')));
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 85, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 });
  await sleep(300);

  // Title
  await studio(`card('title')`);
  await sleep(3800);

  // The post in the feed
  await studio(`phone('/__demo/post.html')`);
  await waitFor(() => studio('ready()').catch(() => false), 20000, 'the feed post');
  await studio(`card(null)`);
  await sleep(450);
  await studio(`caption('One gate a day', 'A new puzzle posts itself at midnight UTC, and every player gets the same one.')`);
  await sleep(4200);

  // Open the game
  await tap(['#frame', '#play']);
  await waitFor(() => studio('ready()').catch(() => false), 20000, 'the game');
  await studio(`caption('Fill the outline with a shadow', 'Turn the relic until its shadow covers the outline on the lit wall.')`);
  await sleep(2600);
  await scroll(['#help-dialog .sheet-body'], 900, 1100);
  await sleep(700);
  await tap(['#help-start']);
  await sleep(900);

  // Turn it
  await studio(`caption('Drag to turn it', 'The map in the corner shows where your shadow already covers the goal.')`);
  await sleep(900);
  const middle = await locate(['#stage']);
  await drag(middle.x + 40, middle.y - 30, -90, 0, 1100);
  await sleep(700);
  await drag(middle.x + 10, middle.y + 10, -65, -73, 1100);
  await sleep(1300);

  // A hint
  await studio(`caption('Stuck? Ask for a hint', 'It shows which way to turn next. Each hint adds 15 seconds to your time.')`);
  await sleep(800);
  await tap(['#hint-button']);
  await sleep(2600);

  // Spin, holding a step button until the shadow fits
  await studio(`caption('Hard days add spin', 'Twist two fingers, scroll, or hold a step button.')`);
  await sleep(1000);
  const spin = await locate(['[data-move="spin-right"]']);
  await studio(`touch(${spin.x}, ${spin.y}, 'move')`);
  await sleep(260);
  await studio(`touch(${spin.x}, ${spin.y}, 'down')`);
  await mouse('mousePressed', spin.x, spin.y, { buttons: 1 });
  // Switch the caption as the shadow nears the outline, so it reads while the fit is held.
  const lockCaption = `caption('Hold the fit to lock it in', 'The server casts your shadow again and times you from your first move.')`;
  const held = Date.now();
  let told = false;
  for (let now = await match(); Date.now() - held < 3500 && now < 92; now = await match()) {
    if (!told && now >= 75) {
      await studio(lockCaption);
      told = true;
    }
    await sleep(25);
  }
  await mouse('mouseReleased', spin.x, spin.y, { buttons: 0 });
  await studio(`touch(${spin.x}, ${spin.y}, 'up')`);
  if (!told) await studio(lockCaption);
  await waitFor(() => studio(`has('#result-dialog[open]')`), 15000, 'the result');
  await sleep(2200);

  // The result
  await studio(`caption('Ranks, XP and daily quests', 'Clear fast, skip hints and keep your streak to level up.')`);
  await sleep(2400);
  await scroll(['#result-body'], 520, 1400);
  await sleep(2400);

  // Comment
  await studio(`caption('Bring it to the thread', 'Post your result as a comment, or send friends a challenge with the time to beat.')`);
  await scroll(['#result-body'], -700, 700);
  await sleep(700);
  await tap(['#result-body button|Comment my result']);
  await sleep(2600);

  // Leaderboards
  await studio(`caption('Race the whole subreddit', 'Daily times and streaks, with your own place always in view.')`);
  await tap(['#result-body button|Leaderboard']);
  await sleep(2800);
  await tap(['#tab-streaks']);
  await sleep(2800);

  // A veteran's shadow army
  await studio(`caption('Build a shadow army', 'Every gate you clear adds its silhouette to your collection.')`);
  await openInPhone('/game.html?user=lantern_keeper');
  await sleep(900);
  await tap(['#army-button']);
  await sleep(2600);
  await scroll(['#army-body'], 260, 1000);
  await sleep(1600);

  // Back in the feed
  await studio(`caption('See it from the feed', 'The post shows today’s goal, your rank and how everyone else did.')`);
  await openInPhone('/__demo/post.html');
  await sleep(3800);

  // End
  await studio(`card('end')`);
  await sleep(4200);

  const stopped = Date.now();
  await cdp.send('Page.stopScreencast');
  await sleep(200);
  await Promise.all(writes);

  // ---------- Encode ----------

  if (frames.length < 10) throw new Error('Too few frames were captured');
  const lines = ['ffconcat version 1.0'];
  for (let i = 0; i < frames.length; i++) {
    const next = frames[i + 1];
    // The last frame lasts until recording stopped, since a still page sends no more frames.
    const duration = next ? Math.max(0.001, next.t - frames[i].t) : Math.max(0.1, (stopped - frames[i].arrived) / 1000);
    lines.push(`file '${frames[i].file.replaceAll('\\', '/')}'`, `duration ${duration.toFixed(4)}`);
  }
  lines.push(`file '${frames.at(-1).file.replaceAll('\\', '/')}'`);
  const list = path.join(work, 'frames.txt');
  fs.writeFileSync(list, lines.join('\n'));
  fs.mkdirSync(path.dirname(output), { recursive: true });
  const ffmpeg = process.env.FFMPEG ?? 'ffmpeg';
  const encode = spawnSync(
    ffmpeg,
    ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list,
      '-vf', 'fps=30,scale=1920:1080:flags=lanczos,format=yuv420p',
      '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-movflags', '+faststart', output],
    { stdio: 'inherit' }
  );
  if (encode.status !== 0) throw new Error('ffmpeg failed');
  const seconds = frames.at(-1).t - frames[0].t + (stopped - frames.at(-1).arrived) / 1000;
  console.log(`Saved ${output} (${seconds.toFixed(1)} s, ${frames.length} captured frames)`);
} finally {
  cdp?.close();
  chrome.kill();
  server.kill();
  await sleep(500);
  if (!process.env.KEEP_FRAMES) fs.rmSync(work, { recursive: true, force: true });
  else console.log(`Frames kept in ${work}`);
}
