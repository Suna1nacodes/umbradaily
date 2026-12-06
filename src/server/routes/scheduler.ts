import { Hono } from 'hono';
import { notifications } from '@devvit/web/server';
import type { T2, T3 } from '@devvit/web/shared';
import { gateNumber } from '../../shared/gate';
import { postGate, today } from '../core/gates';

export const scheduler = new Hono();

function isT2(value: string): value is T2 {
  return value.startsWith('t2_');
}

/** Tells everyone who turned on reminders that the new gate is open. */
async function remindPlayers(day: string, postId: T3): Promise<number> {
  let after: string | undefined;
  let sent = 0;
  do {
    const page = await notifications.listOptedInUsers({ limit: 1000, after });
    const recipients = page.userIds
      .filter(isT2)
      .map((userId) => ({ userId, link: postId, data: { day } }));
    if (recipients.length > 0) {
      const response = await notifications.enqueue({
        title: `Gate #${gateNumber(day)} is open`,
        body: 'A new relic is waiting. Turn it until its shadow fits the outline.',
        recipients,
      });
      sent += response.successCount;
    }
    after = page.next;
  } while (after);
  return sent;
}

scheduler.post('/daily-post', async (c) => {
  try {
    const day = today();
    const { postId, created } = await postGate(day, { onlyIfMissing: true });
    if (created) {
      const sent = await remindPlayers(day, postId).catch((error: unknown) => {
        console.error('Reminders failed:', error);
        return 0;
      });
      console.log(`Gate ${day} posted as ${postId}; reminded ${sent} players`);
    }
    return c.json({ status: 'ok' }, 200);
  } catch (error) {
    console.error(`Daily post failed: ${error}`);
    return c.json({ status: 'error' }, 500);
  }
});
