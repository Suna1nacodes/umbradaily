// Records the trailer: drives the real game through headless Chrome, captures every frame, and
// encodes a 1920x1080 MP4 under one minute, with Kokoro narration, a synthesised score and the
// game's own sounds. Build first (npm run build); needs Chrome and ffmpeg.
//
// Usage: npm run video, or node tools/demo/record-video.mjs [output.mp4]
// Set CHROME or FFMPEG to point at the programs if they are not in the usual places.
//
// Narration: a clip in tools/demo/voice named after a line in SCRIPT (say, goal.wav or goal.mp3)
// is used as recorded. Every other line is spoken by Kokoro (see kokoro.mjs); KOKORO_VOICE picks
// the voice (default af_heart). Set VOICE=none for music only.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderSoundtrack } from './soundtrack.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..', '..');
const output = path.resolve(process.argv[2] ?? path.join(repo, 'video', 'umbra-daily-demo.mp4'));
const SERVER_PORT = 5175;
const DEBUG_PORT = 9343;
const BASE = `http://localhost:${SERVER_PORT}`;
const WIDTH = 1536; // CSS pixels; frames come out at 1920 x 1080
const HEIGHT = 864;
const SCALE = 1.25;

const VOICE = process.env.VOICE ?? 'kokoro';
const CAPTION_SWAP_MS = 300; // studio.caption fades the old caption out before the new one shows
const LINE_GAP_MS = 320; // a breath between narration lines
const LIMIT_SECONDS = 59.5; // the hackathon asks for a video under one minute

/** Each scene's caption (title and line) and the narration read over it. */
const SCRIPT = {
  title: { say: 'Every shadow hides a shape.' },
  daily: {
    title: 'A new gate every day',
    sub: 'One shadow puzzle, posted to Reddit at midnight. Everyone gets the same one.',
    say: 'Every day, a new gate opens, right in your Reddit feed.',
  },
  goal: {
    title: 'Turn the relic',
    sub: 'Drag anywhere. Fill the violet outline with its shadow.',
    say: 'Turn the relic, and fill the outline with its shadow.',
  },
  spill: {
    title: 'Pink means spill',
    sub: 'Only shadow inside the outline counts.',
    say: "Pink means you're spilling over. Tuck it in.",
  },
  spin: {
    title: 'Hard days add a twist',
    sub: 'Spin it with two fingers, the scroll wheel or the step pad.',
    say: 'Hard days add a twist.',
  },
  lock: {
    title: 'Hold it. Lock it in.',
    sub: 'The server checks your shadow and times you from your first move.',
    say: 'Line it up, hold still, and lock it in.',
  },
  ranks: {
    title: 'Beat the clock',
    sub: 'Ranks from S to E, XP, daily quests and streaks.',
    say: 'Beat the clock for an S rank, and keep your streak alive.',
  },
  race: {
    title: 'Race the subreddit',
    sub: 'Daily times and streaks, with your own place always in view.',
    say: 'Race the whole subreddit to the top of the board.',
  },
  army: {
    title: 'Build a shadow army',
    sub: 'Every gate you clear adds its silhouette to your collection.',
    say: 'Every gate you clear joins your shadow army.',
  },
  end: { say: 'Umbra Daily. A new shadow, every day. Play it now, on Reddit.' },
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const ffmpegPath = process.env.FFMPEG ?? 'ffmpeg';

function ffmpeg(args) {
  const result = spawnSync(ffmpegPath, ['-y', '-hide_banner', ...args], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`ffmpeg failed: ${result.stderr.slice(-800)}`);
  return result.stderr;
}

/** Length of a PCM WAV file in seconds. */
function wavSeconds(file) {
  const data = fs.readFileSync(file);
  let offset = 12;
  let byteRate = 0;
  while (offset + 8 <= data.length) {
    const id = data.toString('ascii', offset, offset + 4);
    const size = data.readUInt32LE(offset + 4);
    if (id === 'fmt ') byteRate = data.readUInt32LE(offset + 16);
    if (id === 'data') return Math.min(size, data.length - offset - 8) / byteRate;
    offset += 8 + size + (size % 2);
  }
  throw new Error(`No audio in ${file}`);
}

/** Prepares one clip per narration line: recorded if there is one, otherwise spoken by Kokoro. */
async function prepareVoice(dir) {
  if (VOICE === 'none') return {};
  const own = (id) => ['wav', 'mp3', 'm4a', 'ogg', 'flac'].map((ext) => path.join(here, 'voice', `${id}.${ext}`)).find((f) => fs.existsSync(f));
  const raw = path.join(dir, 'raw');
  fs.mkdirSync(raw, { recursive: true });
  const unspoken = Object.entries(SCRIPT).filter(([id]) => !own(id));
  if (unspoken.length > 0) {
    const { speak, KOKORO_VOICE } = await import('./kokoro.mjs');
    console.log(`Speaking ${unspoken.length} lines with Kokoro (${KOKORO_VOICE})`);
    await speak(unspoken.map(([id, line]) => ({ id, text: line.say })), raw);
  }
  const clips = {};
  for (const id of Object.keys(SCRIPT)) {
    const source = own(id) ?? path.join(raw, `${id}.wav`);
    const trimmed = path.join(raw, `${id}.trimmed.wav`);
    const file = path.join(dir, `${id}.wav`);
    // Trim the silence either end, then bring every line to the same peak
    const edge = 'silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.04';
    ffmpeg(['-i', source, '-af', `${edge},areverse,${edge},areverse,highpass=f=70`, '-ar', '48000', '-ac', '2', trimmed]);
    const peak = Number(/max_volume: (-?[\d.]+) dB/.exec(ffmpeg(['-i', trimmed, '-af', 'volumedetect', '-f', 'null', '-']))?.[1] ?? 0);
    ffmpeg(['-i', trimmed, '-af', `volume=${(-1.5 - peak).toFixed(2)}dB`, file]);
    clips[id] = { file, seconds: wavSeconds(file) };
  }
  return clips;
}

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
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'umbra-video-'));
const framesDir = path.join(work, 'frames');
fs.mkdirSync(framesDir);
const clips = await prepareVoice(path.join(work, 'voice'));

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
  await run(`Promise.all([document.fonts.load("900 168px 'Fraunces Variable'"), document.fonts.load("700 30px 'Outfit Variable'")])`);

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

  /**
   * Drags by (dx, dy) phone pixels and pauses before letting go, so the relic stops exactly there.
   * The camera may have zoomed the phone, so the finger travels that much further on screen.
   */
  async function drag(x, y, phoneDx, phoneDy, ms) {
    const zoom = await studio('scale()');
    const dx = Math.round(phoneDx * zoom);
    const dy = Math.round(phoneDy * zoom);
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

  // ---------- Narration and sounds, in wall-clock time ----------

  const spoken = []; // { id, at }
  const sounds = []; // { kind, at }
  let voiceFree = 0;

  /** Shows a scene's caption and starts its narration, once the line before has finished. */
  async function say(id) {
    const line = SCRIPT[id];
    const wait = voiceFree - Date.now();
    if (wait > 0) await sleep(wait);
    if (line.title) await studio(`caption(${JSON.stringify(line.title)}, ${JSON.stringify(line.sub)})`);
    const clip = clips[id];
    if (!clip) return;
    const at = Date.now() + (line.title ? CAPTION_SWAP_MS : 0);
    spoken.push({ id, at });
    voiceFree = at + clip.seconds * 1000 + LINE_GAP_MS;
  }

  const cue = (kind) => sounds.push({ kind, at: Date.now() });

  /** Moves the camera, with a whoosh. */
  async function shot(name, settle = 1100) {
    cue('whoosh');
    await studio(`shot('${name}')`);
    await sleep(settle);
  }

  /** Waits for the narration to finish, then lets the picture breathe for ms. */
  async function linger(ms) {
    await sleep(Math.max(0, voiceFree - Date.now()) + ms);
  }

  /** Notes when the game locks and clears, to play its sounds there. */
  function watchGame() {
    let on = true;
    const seen = { lock: false, clear: false };
    const done = (async () => {
      while (on) {
        const [locking, cleared] = await Promise.all([studio(`has('#game[data-locking]')`), studio(`has('#game[data-cleared]')`)]);
        if (locking && !seen.lock) sounds.push({ kind: 'lock', at: Date.now() });
        if (cleared && !seen.clear) sounds.push({ kind: 'clear', at: Date.now() });
        seen.lock = locking;
        seen.clear = cleared;
        await sleep(20);
      }
    })();
    return async () => {
      on = false;
      await done;
    };
  }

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

  // Cold open: a riser in the dark, then the lamp catches and the name comes into focus
  await studio(`phone('/__demo/post.html')`);
  cue('riser');
  await sleep(1400);
  cue('impact');
  const beatFrom = Date.now();
  await studio(`card('title')`);
  await sleep(1350);
  await say('title');
  await waitFor(() => studio('ready()').catch(() => false), 20000, 'the feed post');
  await linger(500);

  // The post in the feed
  await studio(`shot('tilt')`);
  cue('whoosh');
  await studio(`card(null)`);
  await sleep(500);
  await say('daily');
  await sleep(1400);
  await shot('right', 900);
  await linger(0);

  // Open the game
  await tap(['#frame', '#play']);
  await waitFor(() => studio('ready()').catch(() => false), 20000, 'the game');
  await shot('close', 900);
  await say('goal');
  const middle = await locate(['#stage']);
  await drag(middle.x + 40, middle.y - 30, -90, 0, 1000);
  await sleep(400);
  await say('spill');
  await drag(middle.x + 10, middle.y + 10, -65, -73, 1000);
  await linger(200);

  // Spin, holding a step button until the shadow fits
  await shot('right', 1000);
  await say('spin');
  const stopWatching = watchGame();
  const spin = await locate(['[data-move="spin-right"]']);
  await studio(`touch(${spin.x}, ${spin.y}, 'move')`);
  await sleep(240);
  await studio(`touch(${spin.x}, ${spin.y}, 'down')`);
  await mouse('mousePressed', spin.x, spin.y, { buttons: 1 });
  // Switch the caption as the shadow nears the outline, so it reads while the fit is held.
  const held = Date.now();
  let told = null;
  for (let now = await match(); Date.now() - held < 3500 && now < 92; now = await match()) {
    if (!told && now >= 75) told = say('lock');
    await sleep(25);
  }
  await mouse('mouseReleased', spin.x, spin.y, { buttons: 0 });
  await studio(`touch(${spin.x}, ${spin.y}, 'up')`);
  await (told ?? say('lock'));
  await waitFor(() => studio(`has('#game[data-cleared]')`), 15000, 'the clear');
  cue('impact');
  await studio('flash()');
  await waitFor(() => studio(`has('#result-dialog[open]')`), 15000, 'the result');
  await stopWatching();
  await linger(500);

  // The result
  await say('ranks');
  await sleep(1600);
  await scroll(['#result-body'], 420, 1200);
  await linger(300);

  // Leaderboards
  await scroll(['#result-body'], -600, 600);
  await say('race');
  await tap(['#result-body button|Leaderboard']);
  await linger(700);

  // A veteran's shadow army
  await say('army');
  await openInPhone('/game.html?user=lantern_keeper');
  await tap(['#army-button']);
  await sleep(900);
  await scroll(['#army-body'], 240, 900);
  await linger(300);

  // End card: the lamp catches again, with the call to play
  cue('riser');
  await sleep(1300);
  cue('impact');
  const beatTo = Date.now();
  await studio(`card('end')`);
  await sleep(1300);
  await say('end');
  await linger(1600);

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
  const picture = path.join(work, 'picture.mp4');
  ffmpeg(['-f', 'concat', '-safe', '0', '-i', list,
    '-vf', 'fps=30,scale=1920:1080:flags=lanczos,format=yuv420p',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', picture]);
  const seconds = frames.at(-1).t - frames[0].t + (stopped - frames.at(-1).arrived) / 1000;

  // ---------- Sound ----------

  // Frame times and Date.now() share the system clock, so this places sound against the picture.
  const start = frames[0].t * 1000;
  const when = (at) => Math.max(0, (at - start) / 1000);
  const speech = spoken.map(({ id, at }) => ({ file: clips[id].file, start: when(at), end: when(at) + clips[id].seconds }));
  const music = path.join(work, 'music.wav');
  renderSoundtrack(music, {
    seconds,
    speech,
    sounds: sounds.map(({ kind, at }) => ({ kind, at: when(at) })),
    beat: [when(beatFrom), when(beatTo)],
  });

  const inputs = ['-i', picture, '-i', music];
  const graph = [];
  speech.forEach((line, i) => {
    inputs.push('-i', line.file);
    const ms = Math.round(line.start * 1000);
    graph.push(`[${i + 2}:a]adelay=${ms}:all=1[v${i}]`);
  });
  const mixed = `[1:a]${speech.map((_, i) => `[v${i}]`).join('')}amix=inputs=${speech.length + 1}:normalize=0:duration=first`;
  graph.push(`${mixed},loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000[sound]`);
  ffmpeg([...inputs, '-filter_complex', graph.join(';'), '-map', '0:v', '-map', '[sound]',
    '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', '-shortest', output]);
  const voiced = speech.length > 0 ? `${speech.length} narration lines` : 'no narration';
  console.log(`Saved ${output} (${seconds.toFixed(1)} s, ${frames.length} captured frames, ${voiced})`);
  if (seconds >= LIMIT_SECONDS) console.warn(`Warning: ${seconds.toFixed(1)} s is over the ${LIMIT_SECONDS} s limit. Shorten a scene in SCRIPT.`);
} finally {
  cdp?.close();
  chrome.kill();
  server.kill();
  await sleep(500);
  if (!process.env.KEEP_FRAMES) fs.rmSync(work, { recursive: true, force: true });
  else console.log(`Frames kept in ${work}`);
}
