// Local demo for Umbra Daily (a Reddit Devvit Web app).
// Runs the real server routes from src/server/routes/api.ts against an in-memory Redis and Reddit,
// and serves the Vite build from dist/client. Build first with `npx vite build` in the repo.
//
// Usage: npm run demo, or node tools/demo/server.mjs [path-to-repo] [port]
// Page query parameters pick who you are and which post you opened:
//   ?user=name   play as u/name (default demo_player)
//   ?anon=1      play logged out
//   ?day=YYYY-MM-DD   open an older gate's post (practice)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(process.argv[2] ?? path.join(here, '..', '..'));
const root = path.join(repo, 'dist', 'client');
const port = Number(process.argv[3] ?? process.env.PORT ?? 5174);
const mockUrl = pathToFileURL(path.join(here, 'devvit-mock.mjs')).href;

// Point `@devvit/web/server` at the mock, and let the TypeScript sources import each other
// without file extensions, the way Vite and tsc resolve them.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@devvit/web/server') return { url: mockUrl, shortCircuit: true };
    const relative = specifier.startsWith('./') || specifier.startsWith('../');
    if (relative && context.parentURL?.endsWith('.ts') && !path.extname(specifier)) {
      return nextResolve(`${specifier}.ts`, context);
    }
    return nextResolve(specifier, context);
  },
});

const fromRepo = (file) => import(pathToFileURL(path.join(repo, file)).href);
const mock = await import(mockUrl);
const { api } = await fromRepo('src/server/routes/api.ts');
const gates = await fromRepo('src/shared/gate.ts');

const SUBREDDIT = 'umbradaily_dev';
const TODAY_POST = 't3_today';

// ---------- Demo data ----------

const RIVALS = [
  'moth_and_lamp', 'quiet_geometry', 'paperlantern', 'gnomon_gnome', 'velvet_dusk',
  'obtuse_angle', 'KiteRunner88', 'noon_dial', 'lumen_lad', 'twelve_faces', 'umbral_ana', 'pinhole_pat',
];

async function seed() {
  const { redis } = mock;
  mock.resetRedis();
  mock.resetNotifications();
  const today = gates.dayKey(new Date());
  await redis.set(`gate:post:${today}`, TODAY_POST);
  await redis.set(`post:day:${TODAY_POST}`, today);

  // Today's rivals: a spread of times around the day's "quick" target
  const gate = gates.generateGate(today);
  const quick = gates.DIFFICULTY[gate.difficulty].quickSeconds ?? 40;
  const random = gates.mulberry32(Number(today.replaceAll('-', '')) ^ 0x2545f491);
  for (const name of RIVALS) {
    const seconds = Math.round(quick * (0.55 + random() * 2.6));
    const hints = random() < 0.25 ? 1 : 0;
    await redis.zAdd(`lb:${today}`, { member: name, score: seconds * 1000 + hints * gates.HINT_PENALTY_SECONDS * 1000 });
    await redis.hIncrBy(`stats:${today}`, 'players', 1);
    await redis.hIncrBy(`stats:${today}`, 'clears', 1);
    await redis.hIncrBy(`stats:${today}`, 'totalSeconds', gates.scoredSeconds(seconds, hints));
    await redis.zAdd('lb:streaks', { member: name, score: 1 + Math.floor(random() * 9) });
  }
  await redis.hIncrBy(`stats:${today}`, 'players', 7); // people who tried and have not cleared yet

  // A veteran with a streak and a shadow army from every earlier gate
  const veteran = { id: 't2_lantern_keeper', name: 'lantern_keeper' };
  const army = [];
  let xp = 0;
  let day = gates.FIRST_GATE_DAY;
  while (day < today) {
    const past = gates.generateGate(day);
    const pastQuick = gates.DIFFICULTY[past.difficulty].quickSeconds ?? 40;
    const seconds = Math.round(pastQuick * (0.6 + random() * 1.8));
    const rank = gates.rankFor(past.difficulty, seconds, 0);
    army.push({ day, gateNumber: past.number, rank, seconds });
    xp += gates.RANK_XP[rank] + 15;
    day = gates.addDays(day, 1);
  }
  const streak = army.length;
  await redis.set(`army:${veteran.id}`, JSON.stringify(army));
  await redis.set(
    `player:${veteran.id}`,
    JSON.stringify({ streak, best: streak, clears: streak, lastClear: gates.addDays(today, -1), xp, lastRank: army.at(-1)?.rank ?? '' })
  );
  await redis.zAdd('lb:streaks', { member: veteran.name, score: streak });
  console.log(`[demo] seeded gate ${gate.number} (${today}, ${gate.difficulty}) with ${RIVALS.length} rivals`);
}

await seed();

// ---------- Requests ----------

/** Who is playing and which post they opened, read from the page that made the request. */
function identity(req) {
  const referer = req.headers.referer;
  const params = referer ? new URL(referer).searchParams : new URLSearchParams();
  const today = gates.dayKey(new Date());
  const day = gates.isDayKey(params.get('day')) ? params.get('day') : today;
  const anon = params.has('anon');
  const username = (params.get('user') ?? 'demo_player').replace(/[^\w-]/g, '').slice(0, 20) || 'demo_player';
  return {
    userId: anon ? undefined : `t2_${username}`,
    username: anon ? undefined : username,
    postId: day === today ? TODAY_POST : `t3_gate${day.replaceAll('-', '')}`,
    postData: { day, gateNumber: gates.gateNumber(day) },
    subredditName: SUBREDDIT,
  };
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
}

async function handleApi(req, res, url) {
  const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await readBody(req);
  const request = new Request(`http://demo${url.pathname.slice(4)}${url.search}`, {
    method: req.method,
    headers: { 'content-type': req.headers['content-type'] ?? 'application/json' },
    body,
  });
  const response = await mock.requestScope.run(identity(req), () => api.fetch(request));
  res.writeHead(response.status, { 'Content-Type': response.headers.get('content-type') ?? 'application/json' });
  res.end(Buffer.from(await response.arrayBuffer()));
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

const DEMO_FILES = ['shim.js', 'feed.css', 'feed.js', 'post.html', 'post.css', 'post.js', 'studio.html', 'studio.css', 'studio.js'];
const SHIM_TAG = '<script src="/__demo/shim.js"></script>';

function sendFile(res, file, inject) {
  let content = fs.readFileSync(file);
  if (inject) content = Buffer.from(content.toString('utf8').replace('</body>', `${SHIM_TAG}</body>`));
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
  res.end(content);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${port}`);
  try {
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    if (url.pathname === '/__demo/reset') {
      await seed();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end('{"status":"ok"}');
    }
    if (url.pathname === '/__demo/activity') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify(mock.activity));
    }
    const demoFile = DEMO_FILES.find((name) => url.pathname === `/__demo/${name}`);
    if (demoFile) return sendFile(res, path.join(here, demoFile), false);
    if (url.pathname === '/') return sendFile(res, path.join(here, 'feed.html'), false);

    const file = path.resolve(root, decodeURIComponent(url.pathname.slice(1)));
    if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404);
      return res.end('Not found');
    }
    return sendFile(res, file, file.endsWith('.html'));
  } catch (error) {
    console.error(error);
    res.writeHead(500);
    res.end('Demo server error');
  }
});

server.listen(port, () => {
  console.log(`Umbra Daily local demo: http://localhost:${port}/  (feed card)   http://localhost:${port}/game.html  (game)`);
  console.log(`Running the real API from ${path.join(repo, 'src', 'server')}, serving ${root}`);
});
