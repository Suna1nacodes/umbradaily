import { Hono } from 'hono';
import { context, redis, reddit } from '@devvit/web/server';
import type {
  DecrementResponse,
  IncrementResponse,
  InitResponse,
} from '../../shared/api';

type ErrorResponse = {
  status: 'error';
  message: string;
};

export const api = new Hono();

api.get('/init', async (c) => {
  const { postId } = context;

  if (!postId) {
    console.error('API Init Error: postId not found in devvit context');
    return c.json<ErrorResponse>(
      {
        status: 'error',
        message: 'postId is required but missing from context',
      },
      400
    );
  }

  try {
    const [count, username] = await Promise.all([
      redis.get('count'),
      reddit.getCurrentUsername(),
    ]);

    return c.json<InitResponse>({
      type: 'init',
      postId: postId,
      count: count ? parseInt(count) : 0,
      username: username ?? 'anonymous',
    });
  } catch (error) {
    console.error(`API Init Error for post ${postId}:`, error);
    let errorMessage = 'Unknown error during initialization';
    if (error instanceof Error) {
      errorMessage = `Initialization failed: ${error.message}`;
    }
    return c.json<ErrorResponse>(
      { status: 'error', message: errorMessage },
      400
    );
  }
});

api.post('/increment', async (c) => {
  const { postId } = context;
  if (!postId) {
    return c.json<ErrorResponse>(
      {
        status: 'error',
        message: 'postId is required',
      },
      400
    );
  }

  const count = await redis.incrBy('count', 1);
  return c.json<IncrementResponse>({
    count,
    postId,
    type: 'increment',
  });
});

api.post('/decrement', async (c) => {
  const { postId } = context;
  if (!postId) {
    return c.json<ErrorResponse>(
      {
        status: 'error',
        message: 'postId is required',
      },
      400
    );
  }

  const count = await redis.incrBy('count', -1);
  return c.json<DecrementResponse>({
    count,
    postId,
    type: 'decrement',
  });
});

// ---------- Day 4 and 5: streaks, ranks, XP, shadow army and flair ----------
type PlayerState = {
  streak: number;
  best: number;
  clears: number;
  lastClear: string; // a day like 2026-11-26
  xp: number;
  lastRank: string;
};

const EMPTY_PLAYER: PlayerState = {
  streak: 0,
  best: 0,
  clears: 0,
  lastClear: '',
  xp: 0,
  lastRank: '',
};

type ArmyEntry = { day: string; rank: string; seconds: number; mask: string };

function dayString(offsetDays: number): string {
  return new Date(Date.now() + offsetDays * 86400000).toISOString().slice(0, 10);
}

function rankFor(seconds: number): string {
  if (seconds <= 20) return 'S';
  if (seconds <= 40) return 'A';
  if (seconds <= 70) return 'B';
  if (seconds <= 110) return 'C';
  if (seconds <= 160) return 'D';
  return 'E';
}

const RANK_XP: Record<string, number> = { S: 80, A: 60, B: 45, C: 30, D: 20, E: 10 };

async function loadPlayer(userId: string): Promise<PlayerState> {
  const raw = await redis.get(`player:${userId}`);
  if (raw) {
    try {
      return { ...EMPTY_PLAYER, ...(JSON.parse(raw) as Partial<PlayerState>) };
    } catch {
      return { ...EMPTY_PLAYER };
    }
  }
  return { ...EMPTY_PLAYER };
}

async function loadArmy(userId: string): Promise<ArmyEntry[]> {
  const raw = await redis.get(`army:${userId}`);
  if (!raw) return [];
  try {
    const list = JSON.parse(raw) as ArmyEntry[];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function cleanMask(value: unknown): string {
  if (typeof value !== 'string') return '';
  if (value.length > 200) return '';
  return /^[A-Za-z0-9+/=]+$/.test(value) ? value : '';
}

// Show rank and level next to the player's name (needs user flair turned on in the subreddit)
async function setFlair(username: string, level: number, rank: string) {
  const subredditName = context.subredditName;
  if (!subredditName) return;
  try {
    await reddit.setUserFlair({
      subredditName,
      username,
      text: `Lv ${level} \u00b7 Rank ${rank}`,
    });
  } catch (error) {
    console.error('Flair could not be set:', error);
  }
}

function publicInfo(username: string, p: PlayerState, xpGained: number) {
  const today = dayString(0);
  const yesterday = dayString(-1);
  const streakAlive = p.lastClear === today || p.lastClear === yesterday;
  return {
    username,
    clearedToday: p.lastClear === today,
    streak: streakAlive ? p.streak : 0,
    best: p.best,
    clears: p.clears,
    xp: p.xp,
    level: Math.floor(p.xp / 100) + 1,
    rank: p.lastRank,
    xpGained,
  };
}

api.get('/state', async (c) => {
  try {
    const { userId } = context;
    const username = (await reddit.getCurrentUsername()) ?? 'anonymous';
    const player = userId ? await loadPlayer(userId) : { ...EMPTY_PLAYER };
    return c.json(publicInfo(username, player, 0));
  } catch (error) {
    console.error('API State Error:', error);
    return c.json<ErrorResponse>({ status: 'error', message: 'Could not load state' }, 400);
  }
});

api.get('/army', async (c) => {
  try {
    const { userId } = context;
    const entries = userId ? await loadArmy(userId) : [];
    return c.json({ entries });
  } catch (error) {
    console.error('API Army Error:', error);
    return c.json<ErrorResponse>({ status: 'error', message: 'Could not load army' }, 400);
  }
});

api.post('/clear', async (c) => {
  try {
    const { userId } = context;
    const username = (await reddit.getCurrentUsername()) ?? 'anonymous';
    const player = userId ? await loadPlayer(userId) : { ...EMPTY_PLAYER };
    const today = dayString(0);

    if (!userId || player.lastClear === today) {
      return c.json(publicInfo(username, player, 0));
    }

    const body = (await c.req.json().catch(() => ({}))) as {
      seconds?: number;
      mask?: string;
    };
    const seconds = Math.min(9999, Math.max(1, Number(body.seconds) || 999));
    const rank = rankFor(seconds);

    player.streak = player.lastClear === dayString(-1) ? player.streak + 1 : 1;
    player.best = Math.max(player.best, player.streak);
    player.clears += 1;
    player.lastClear = today;
    const gained = (RANK_XP[rank] ?? 10) + 5 * Math.min(player.streak, 10);
    player.xp += gained;
    player.lastRank = rank;
    await redis.set(`player:${userId}`, JSON.stringify(player));

    // Add today's shadow to the army
    const mask = cleanMask(body.mask);
    if (mask) {
      const army = await loadArmy(userId);
      army.push({ day: today, rank, seconds, mask });
      await redis.set(`army:${userId}`, JSON.stringify(army.slice(-120)));
    }

    // Show rank and level as user flair (fails quietly if flair is not set up)
    await setFlair(username, Math.floor(player.xp / 100) + 1, rank);

    return c.json(publicInfo(username, player, gained));
  } catch (error) {
    console.error('API Clear Error:', error);
    return c.json<ErrorResponse>({ status: 'error', message: 'Could not save clear' }, 400);
  }
});

// TEST ONLY: delete this whole route before you submit
api.post('/reset', async (c) => {
  try {
    const { userId } = context;
    if (userId) {
      await redis.del(`player:${userId}`);
      await redis.del(`army:${userId}`);
    }
    return c.json({ status: 'ok' });
  } catch (error) {
    console.error('API Reset Error:', error);
    return c.json<ErrorResponse>({ status: 'error', message: 'Could not reset' }, 400);
  }
});