import { Hono } from 'hono';
import type { Context } from 'hono';
import { context, notifications, reddit, redis } from '@devvit/web/server';
import type {
  ArmyResponse,
  BoardEntry,
  ClearResponse,
  CommentResponse,
  CommunityStats,
  ErrorResponse,
  GateResult,
  HintResponse,
  InitResponse,
  LeaderboardResponse,
  RemindersResponse,
  StartResponse,
} from '../../shared/api';
import {
  HINT_PENALTY_SECONDS,
  MAX_HINTS,
  SERVER_TOLERANCE,
  formatClock,
  generateGate,
  isPose,
  levelFor,
  matchScore,
  nextStreak,
  questsFor,
  rankFor,
  scoredSeconds,
  xpForClear,
} from '../../shared/gate';
import type { XpLine } from '../../shared/gate';
import { gateDayForPost, today, todayPostId } from '../core/gates';
import {
  addToArmy,
  currentUsername,
  loadArmy,
  loadPlayer,
  loadResult,
  savePlayer,
  saveResult,
  summarise,
} from '../core/players';

export const api = new Hono();

const WEEK_SECONDS = 7 * 86_400;

const keys = {
  start: (day: string, userId: string) => `start:${day}:${userId}`,
  hints: (day: string, userId: string) => `hints:${day}:${userId}`,
  commented: (day: string, userId: string) => `commented:${day}:${userId}`,
  board: (day: string) => `lb:${day}`,
  streaks: 'lb:streaks',
  stats: (day: string) => `stats:${day}`,
};

function fail(c: Context, status: 400 | 401 | 404 | 409 | 422 | 500, message: string) {
  return c.json<ErrorResponse>({ status: 'error', message }, status);
}

async function readBody(c: Context): Promise<object> {
  try {
    const body: unknown = await c.req.json();
    return typeof body === 'object' && body !== null ? body : {};
  } catch {
    return {};
  }
}

function field(value: object, key: string): unknown {
  return Object.getOwnPropertyDescriptor(value, key)?.value;
}

async function loadStats(day: string): Promise<CommunityStats> {
  const stats = await redis.hGetAll(keys.stats(day));
  const clears = Number(stats.clears) || 0;
  const total = Number(stats.totalSeconds) || 0;
  return {
    players: Number(stats.players) || 0,
    clears,
    averageSeconds: clears > 0 ? Math.round(total / clears) : null,
  };
}

/** Starts your clock on a gate the first time you move, and never restarts it. */
async function ensureStarted(day: string, userId: string): Promise<number> {
  const key = keys.start(day, userId);
  const existing = Number(await redis.get(key));
  if (existing > 0) return existing;
  const now = Date.now();
  await redis.set(key, String(now));
  await redis.expire(key, WEEK_SECONDS);
  await redis.hIncrBy(keys.stats(day), 'players', 1);
  return now;
}

async function livePosition(day: string, username: string): Promise<number | null> {
  const index = await redis.zRank(keys.board(day), username);
  return index === undefined ? null : index + 1;
}

// ---------- Opening the post ----------

api.get('/init', async (c) => {
  try {
    const day = await gateDayForPost();
    const todayDay = today();
    const gate = generateGate(day);
    const { userId } = context;
    const username = userId ? await currentUsername() : null;

    const [player, startedAt, hints, result, community, todayPost, remindersOn, commented] =
      await Promise.all([
        userId ? loadPlayer(userId) : Promise.resolve(null),
        userId ? redis.get(keys.start(day, userId)) : Promise.resolve(undefined),
        userId ? redis.get(keys.hints(day, userId)) : Promise.resolve(undefined),
        userId ? loadResult(day, userId) : Promise.resolve(null),
        loadStats(day),
        todayPostId(),
        userId ? notifications.isOptedIn(userId).catch(() => false) : Promise.resolve(false),
        userId ? redis.get(keys.commented(day, userId)) : Promise.resolve(undefined),
      ]);

    if (result && !result.practice && username) {
      result.position = await livePosition(day, username);
      result.players = await redis.zCard(keys.board(day));
    }

    return c.json<InitResponse>({
      day,
      today: todayDay,
      gateNumber: gate.number,
      difficulty: gate.difficulty,
      loggedIn: Boolean(userId),
      player: player && username ? summarise(username, player, todayDay) : null,
      result,
      startedAt: Number(startedAt) || null,
      hintsUsed: Math.min(MAX_HINTS, Number(hints) || 0),
      serverNow: Date.now(),
      community,
      todayPostId: todayPost,
      remindersOn,
      commented: Boolean(commented),
      subredditName: context.subredditName ?? '',
    });
  } catch (error) {
    console.error('API init error:', error);
    return fail(c, 500, 'Unable to open the gate. Reload the post to try again.');
  }
});

// ---------- Playing ----------

api.post('/start', async (c) => {
  const { userId } = context;
  if (!userId) return fail(c, 401, 'Log in to Reddit to time your clear.');
  const day = await gateDayForPost();
  const startedAt = await ensureStarted(day, userId);
  return c.json<StartResponse>({ startedAt, serverNow: Date.now() });
});

api.post('/hint', async (c) => {
  const { userId } = context;
  if (!userId) return fail(c, 401, 'Log in to Reddit to use hints.');
  const day = await gateDayForPost();
  await ensureStarted(day, userId);
  if (await loadResult(day, userId)) {
    return fail(c, 409, 'You already cleared this gate.');
  }
  const key = keys.hints(day, userId);
  const used = Math.min(MAX_HINTS, Number(await redis.get(key)) || 0);
  if (used >= MAX_HINTS) return fail(c, 409, `You have used all ${MAX_HINTS} hints for this gate.`);
  await redis.set(key, String(used + 1));
  await redis.expire(key, WEEK_SECONDS);
  return c.json<HintResponse>({ hintsUsed: used + 1 });
});

api.post('/clear', async (c) => {
  try {
    const body = await readBody(c);
    const day = await gateDayForPost();
    if (field(body, 'day') !== day) {
      return fail(c, 400, 'This post shows a different gate. Reload the post and try again.');
    }
    const pose = field(body, 'pose');
    if (!isPose(pose)) return fail(c, 400, 'The clear is missing the relic’s position.');

    // The server casts the shadow itself, so a clear only counts if the shadow really fits
    const gate = generateGate(day);
    if (matchScore(gate, pose) < gate.threshold - SERVER_TOLERANCE) {
      return fail(c, 422, 'The shadow does not fill the outline yet. Keep turning the relic.');
    }

    const { userId } = context;
    if (!userId) return fail(c, 401, 'Log in to Reddit to save your clear.');
    const username = (await currentUsername()) ?? 'player';
    const todayDay = today();

    const existing = await loadResult(day, userId);
    if (existing) {
      const player = await loadPlayer(userId);
      return c.json<ClearResponse>({ result: existing, player: summarise(username, player, todayDay) });
    }

    // Time comes from the server's clock, from your first move to now
    const now = Date.now();
    const startedAt = Number(await redis.get(keys.start(day, userId)));
    const reported = Number(field(body, 'seconds'));
    const elapsedMs =
      startedAt > 0
        ? Math.max(1000, now - startedAt)
        : Math.max(3, Math.min(3600, Number.isFinite(reported) ? reported : 3600)) * 1000;
    const seconds = Math.round(elapsedMs / 1000);
    const hints = Math.min(MAX_HINTS, Number(await redis.get(keys.hints(day, userId))) || 0);
    const rank = rankFor(gate.difficulty, seconds, hints);
    const quests = questsFor(gate.difficulty, seconds, hints, rank);
    const practice = day !== todayDay;

    let player = await loadPlayer(userId);
    let xp: XpLine[] = [];
    let position: number | null = null;

    if (!practice) {
      const streak = nextStreak(player.lastClear, todayDay, player.streak);
      xp = xpForClear(rank, streak, quests);
      const gained = xp.reduce((sum, line) => sum + line.xp, 0);
      player = {
        streak,
        best: Math.max(player.best, streak),
        clears: player.clears + 1,
        lastClear: todayDay,
        xp: player.xp + gained,
        lastRank: rank,
      };
      await Promise.all([
        savePlayer(userId, player),
        redis.zAdd(keys.board(day), {
          member: username,
          score: elapsedMs + hints * HINT_PENALTY_SECONDS * 1000,
        }),
        redis.zAdd(keys.streaks, { member: username, score: player.best }),
        redis.hIncrBy(keys.stats(day), 'clears', 1),
        redis.hIncrBy(keys.stats(day), 'totalSeconds', scoredSeconds(seconds, hints)),
        addToArmy(userId, { day, gateNumber: gate.number, rank, seconds }),
      ]);
      position = await livePosition(day, username);
      await setFlair(username, levelFor(player.xp).level, rank);
    }

    const result: GateResult = {
      day,
      gateNumber: gate.number,
      seconds,
      hints,
      rank,
      xpGained: xp.reduce((sum, line) => sum + line.xp, 0),
      xp,
      quests,
      practice,
      position,
      players: await redis.zCard(keys.board(day)),
    };
    await saveResult(day, userId, result);
    return c.json<ClearResponse>({ result, player: summarise(username, player, todayDay) });
  } catch (error) {
    console.error('API clear error:', error);
    return fail(c, 500, 'Unable to save your clear. Check your connection and try again.');
  }
});

/** Shows level and rank next to your name. Skipped quietly when the subreddit has no user flair. */
async function setFlair(username: string, level: number, rank: string): Promise<void> {
  const subredditName = context.subredditName;
  if (!subredditName) return;
  try {
    await reddit.setUserFlair({ subredditName, username, text: `Lv ${level} · Rank ${rank}` });
  } catch (error) {
    console.error('Flair could not be set:', error);
  }
}

// ---------- Leaderboards and the shadow army ----------

api.get('/leaderboard', async (c) => {
  try {
    const day = await gateDayForPost();
    const gate = generateGate(day);
    const username = context.userId ? await currentUsername() : null;

    const toDaily = (member: string, score: number, position: number): BoardEntry => {
      const seconds = Math.round(score / 1000);
      return { position, username: member, seconds, rank: rankFor(gate.difficulty, seconds, 0), isYou: member === username };
    };
    const toStreak = (member: string, score: number, position: number): BoardEntry => ({
      position,
      username: member,
      streak: score,
      isYou: member === username,
    });

    const [daily, players, streaks, streakCount] = await Promise.all([
      redis.zRange(keys.board(day), 0, 9, { by: 'rank' }),
      redis.zCard(keys.board(day)),
      redis.zRange(keys.streaks, 0, 9, { by: 'rank', reverse: true }),
      redis.zCard(keys.streaks),
    ]);

    let dailyYou: BoardEntry | null = null;
    let streaksYou: BoardEntry | null = null;
    if (username) {
      const [dailyIndex, dailyScore, streakIndex, streakScore] = await Promise.all([
        redis.zRank(keys.board(day), username),
        redis.zScore(keys.board(day), username),
        redis.zRank(keys.streaks, username),
        redis.zScore(keys.streaks, username),
      ]);
      if (dailyIndex !== undefined && dailyScore !== undefined) {
        dailyYou = toDaily(username, dailyScore, dailyIndex + 1);
      }
      if (streakIndex !== undefined && streakScore !== undefined) {
        streaksYou = toStreak(username, streakScore, streakCount - streakIndex);
      }
    }

    return c.json<LeaderboardResponse>({
      day,
      gateNumber: gate.number,
      daily: daily.map((entry, i) => toDaily(entry.member, entry.score, i + 1)),
      dailyYou,
      players,
      streaks: streaks.map((entry, i) => toStreak(entry.member, entry.score, i + 1)),
      streaksYou,
    });
  } catch (error) {
    console.error('API leaderboard error:', error);
    return fail(c, 500, 'Unable to load the leaderboard. Try again in a moment.');
  }
});

api.get('/army', async (c) => {
  const { userId } = context;
  const entries = userId ? await loadArmy(userId) : [];
  return c.json<ArmyResponse>({ entries });
});

// ---------- Community actions ----------

api.post('/comment', async (c) => {
  const { userId, postId } = context;
  if (!userId || !postId) return fail(c, 401, 'Log in to Reddit to comment your result.');
  const day = await gateDayForPost();
  const result = await loadResult(day, userId);
  if (!result) return fail(c, 404, 'Clear the gate first, then comment your result.');
  if (await redis.get(keys.commented(day, userId))) {
    return fail(c, 409, 'You already commented your result on this gate.');
  }

  const player = await loadPlayer(userId);
  const hints =
    result.hints === 0 ? 'no hints' : result.hints === 1 ? '1 hint' : `${result.hints} hints`;
  const streak = summarise('', player, today()).streak;
  const streakText = !result.practice && streak > 1 ? ` ${streak}-day streak.` : '';
  const text = `Cleared gate #${result.gateNumber} with rank ${result.rank} in ${formatClock(scoredSeconds(result.seconds, result.hints))}, ${hints}.${streakText}`;

  try {
    await reddit.submitComment({ id: postId, text, runAs: 'USER' });
    await redis.set(keys.commented(day, userId), '1');
    return c.json<CommentResponse>({ status: 'ok', text });
  } catch (error) {
    console.error('Comment failed:', error);
    return fail(c, 500, 'Unable to post your comment. Try again in a moment.');
  }
});

api.post('/reminders', async (c) => {
  if (!context.userId) return fail(c, 401, 'Log in to Reddit to get reminders.');
  const on = field(await readBody(c), 'on') === true;
  try {
    const response = on
      ? await notifications.optInCurrentUser()
      : await notifications.optOutCurrentUser();
    if (!response.success) return fail(c, 500, response.message ?? 'Unable to change reminders.');
    return c.json<RemindersResponse>({ remindersOn: on });
  } catch (error) {
    console.error('Reminder change failed:', error);
    return fail(c, 500, 'Unable to change reminders. Try again in a moment.');
  }
});

api.post('/join', async (c) => {
  if (!context.userId) return fail(c, 401, 'Log in to Reddit to join the subreddit.');
  try {
    await reddit.subscribeToCurrentSubreddit();
    return c.json({ status: 'ok' });
  } catch (error) {
    console.error('Join failed:', error);
    return fail(c, 500, 'Unable to join the subreddit. Try again in a moment.');
  }
});
