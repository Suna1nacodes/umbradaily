import { context, reddit, redis } from '@devvit/web/server';
import type { ArmyEntry, GateResult, PlayerSummary } from '../../shared/api';
import { RANKS, isDayKey, levelFor, liveStreak } from '../../shared/gate';
import type { Rank } from '../../shared/gate';

export type PlayerState = {
  streak: number;
  best: number;
  clears: number;
  /** The last UTC day you cleared today's gate. */
  lastClear: string;
  xp: number;
  lastRank: Rank | '';
};

export const EMPTY_PLAYER: PlayerState = {
  streak: 0,
  best: 0,
  clears: 0,
  lastClear: '',
  xp: 0,
  lastRank: '',
};

function field(value: object, key: string): unknown {
  return Object.getOwnPropertyDescriptor(value, key)?.value;
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
}

export function isRank(value: unknown): value is Rank {
  return typeof value === 'string' && RANKS.some((rank) => rank === value);
}

function parseJson(raw: string | undefined): unknown {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

/** Reads player state, including records saved by earlier versions of the game. */
export async function loadPlayer(userId: string): Promise<PlayerState> {
  const data = parseJson(await redis.get(`player:${userId}`));
  if (typeof data !== 'object' || data === null) return { ...EMPTY_PLAYER };
  const lastClear = field(data, 'lastClear');
  const lastRank = field(data, 'lastRank');
  return {
    streak: count(field(data, 'streak')),
    best: count(field(data, 'best')),
    clears: count(field(data, 'clears')),
    lastClear: isDayKey(lastClear) ? lastClear : '',
    xp: count(field(data, 'xp')),
    lastRank: isRank(lastRank) ? lastRank : '',
  };
}

export async function savePlayer(userId: string, player: PlayerState): Promise<void> {
  await redis.set(`player:${userId}`, JSON.stringify(player));
}

export function summarise(username: string, player: PlayerState, today: string): PlayerSummary {
  const { level, progress } = levelFor(player.xp);
  return {
    username,
    streak: liveStreak(player.lastClear, today, player.streak),
    best: player.best,
    clears: player.clears,
    xp: player.xp,
    level,
    levelProgress: progress,
    lastRank: player.lastRank,
  };
}

export async function currentUsername(): Promise<string | null> {
  if (context.username) return context.username;
  try {
    return (await reddit.getCurrentUsername()) ?? null;
  } catch {
    return null;
  }
}

function isGateResult(value: unknown): value is GateResult {
  if (typeof value !== 'object' || value === null) return false;
  return (
    isDayKey(field(value, 'day')) &&
    typeof field(value, 'seconds') === 'number' &&
    isRank(field(value, 'rank')) &&
    Array.isArray(field(value, 'quests')) &&
    Array.isArray(field(value, 'xp'))
  );
}

export async function loadResult(day: string, userId: string): Promise<GateResult | null> {
  const data = parseJson(await redis.get(`clear:${day}:${userId}`));
  return isGateResult(data) ? data : null;
}

export async function saveResult(day: string, userId: string, result: GateResult): Promise<void> {
  await redis.set(`clear:${day}:${userId}`, JSON.stringify(result));
}

function isArmyEntry(value: unknown): value is ArmyEntry {
  if (typeof value !== 'object' || value === null) return false;
  return (
    isDayKey(field(value, 'day')) &&
    isRank(field(value, 'rank')) &&
    typeof field(value, 'seconds') === 'number'
  );
}

export async function loadArmy(userId: string): Promise<ArmyEntry[]> {
  const data = parseJson(await redis.get(`army:${userId}`));
  return Array.isArray(data) ? data.filter(isArmyEntry) : [];
}

export async function addToArmy(userId: string, entry: ArmyEntry): Promise<void> {
  const army = (await loadArmy(userId)).filter((e) => e.day !== entry.day);
  army.push(entry);
  await redis.set(`army:${userId}`, JSON.stringify(army.slice(-366)));
}
