// In-memory stand-in for `@devvit/web/server`, enough to run Umbra Daily's real server routes locally.
// Each request runs inside `requestScope.run(...)`, so `context` always describes the current request.
import { AsyncLocalStorage } from 'node:async_hooks';

export const requestScope = new AsyncLocalStorage();

export const context = new Proxy(
  {},
  {
    get: (_target, key) => requestScope.getStore()?.[key],
  }
);

// ---------- Redis ----------

const strings = new Map();
const hashes = new Map();
const zsets = new Map();

function sortedEntries(key) {
  const set = zsets.get(key);
  if (!set) return [];
  return [...set.entries()]
    .map(([member, score]) => ({ member, score }))
    .sort((a, b) => a.score - b.score || (a.member < b.member ? -1 : a.member > b.member ? 1 : 0));
}

export const redis = {
  async get(key) {
    return strings.get(key);
  },
  async set(key, value) {
    strings.set(key, String(value));
    return 'OK';
  },
  async del(...keys) {
    for (const key of keys) {
      strings.delete(key);
      hashes.delete(key);
      zsets.delete(key);
    }
  },
  async expire() {
    // Keys never expire during a demo session
  },
  async hGetAll(key) {
    return { ...(hashes.get(key) ?? {}) };
  },
  async hIncrBy(key, field, value) {
    const hash = hashes.get(key) ?? {};
    const next = (Number(hash[field]) || 0) + value;
    hash[field] = String(next);
    hashes.set(key, hash);
    return next;
  },
  async zAdd(key, ...members) {
    const set = zsets.get(key) ?? new Map();
    let added = 0;
    for (const { member, score } of members) {
      if (!set.has(member)) added += 1;
      set.set(member, score);
    }
    zsets.set(key, set);
    return added;
  },
  async zRange(key, start, stop, options = {}) {
    let entries = sortedEntries(key);
    if (options.reverse) entries = entries.reverse();
    const end = stop < 0 ? entries.length + stop : stop;
    return entries.slice(start, end + 1);
  },
  async zRank(key, member) {
    const index = sortedEntries(key).findIndex((entry) => entry.member === member);
    return index === -1 ? undefined : index;
  },
  async zScore(key, member) {
    return zsets.get(key)?.get(member);
  },
  async zCard(key) {
    return zsets.get(key)?.size ?? 0;
  },
};

export function resetRedis() {
  strings.clear();
  hashes.clear();
  zsets.clear();
}

// ---------- Reddit ----------

export const activity = [];

function log(line) {
  activity.unshift({ at: new Date().toISOString(), line });
  activity.length = Math.min(activity.length, 50);
  console.log(`[reddit] ${line}`);
}

let postCounter = 0;

export const reddit = {
  async getCurrentUsername() {
    return requestScope.getStore()?.username;
  },
  async setUserFlair({ username, text }) {
    log(`flair for u/${username}: "${text}"`);
  },
  async submitComment({ id, text }) {
    const username = requestScope.getStore()?.username ?? 'someone';
    log(`u/${username} commented on ${id}: "${text}"`);
    return { id: `t1_demo${activity.length}` };
  },
  async subscribeToCurrentSubreddit() {
    log(`u/${requestScope.getStore()?.username} joined r/${requestScope.getStore()?.subredditName}`);
  },
  async submitCustomPost({ title }) {
    postCounter += 1;
    log(`posted "${title}"`);
    return { id: `t3_demopost${postCounter}` };
  },
};

// ---------- Notifications ----------

const optedIn = new Set();

export const notifications = {
  async isOptedIn(userId) {
    return optedIn.has(userId);
  },
  async optInCurrentUser() {
    const userId = requestScope.getStore()?.userId;
    if (userId) optedIn.add(userId);
    log(`u/${requestScope.getStore()?.username} turned reminders on`);
    return { success: true };
  },
  async optOutCurrentUser() {
    const userId = requestScope.getStore()?.userId;
    if (userId) optedIn.delete(userId);
    log(`u/${requestScope.getStore()?.username} turned reminders off`);
    return { success: true };
  },
  async listOptedInUsers() {
    return { userIds: [...optedIn], next: undefined };
  },
  async enqueue(payload) {
    log(`notification queued: ${JSON.stringify(payload).slice(0, 120)}`);
    return { success: true };
  },
};

export function resetNotifications() {
  optedIn.clear();
  activity.length = 0;
}

// Only used by the real server entry, which the demo does not run
export function createServer() {
  throw new Error('Not available in the local demo');
}

export function getServerPort() {
  return 0;
}
