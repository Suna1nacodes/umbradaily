import { context, redis, reddit } from '@devvit/web/server';
import type { T3 } from '@devvit/web/shared';
import { dayKey, gateNumber, generateGate, isDayKey } from '../../shared/gate';

const DIFFICULTY_LABEL = { easy: 'easy', medium: 'medium', hard: 'hard' } as const;

export function today(): string {
  return dayKey(new Date());
}

export function isT3(value: unknown): value is T3 {
  return typeof value === 'string' && value.startsWith('t3_');
}

/** The gate a post belongs to: its post data, then our own record, then today for older posts. */
export async function gateDayForPost(): Promise<string> {
  const data = context.postData;
  if (data && isDayKey(data.day)) return data.day;
  if (context.postId) {
    const stored = await redis.get(`post:day:${context.postId}`);
    if (isDayKey(stored)) return stored;
  }
  return today();
}

export async function todayPostId(): Promise<T3 | null> {
  const id = await redis.get(`gate:post:${today()}`);
  return isT3(id) ? id : null;
}

/**
 * Post a gate. The daily scheduler passes `onlyIfMissing` so a retried job never posts twice;
 * moderators always get a fresh post, which becomes the one older posts link to.
 */
export async function postGate(
  day: string,
  options: { onlyIfMissing: boolean }
): Promise<{ postId: T3; created: boolean }> {
  if (options.onlyIfMissing) {
    const existing = await redis.get(`gate:post:${day}`);
    if (isT3(existing)) return { postId: existing, created: false };
  }

  const number = gateNumber(day);
  const difficulty = DIFFICULTY_LABEL[generateGate(day).difficulty];
  const date = new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });

  const post = await reddit.submitCustomPost({
    title: `Umbra Daily #${number}: ${date} (${difficulty})`,
    postData: { day, gateNumber: number },
    textFallback: {
      text: `Gate #${number} is open. Turn the relic until its shadow fills the outline. Play it in the Reddit app or on reddit.com.`,
    },
  });

  await Promise.all([
    redis.set(`gate:post:${day}`, post.id),
    redis.set(`post:day:${post.id}`, day),
  ]);
  return { postId: post.id, created: true };
}
