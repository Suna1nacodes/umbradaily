import { Hono } from 'hono';
import type { UiResponse } from '@devvit/web/shared';
import { context } from '@devvit/web/server';
import { postGate, today } from '../core/gates';

export const menu = new Hono();

menu.post('/post-create', async (c) => {
  try {
    const { postId } = await postGate(today(), { onlyIfMissing: false });
    return c.json<UiResponse>(
      {
        showToast: 'Today’s gate is posted',
        navigateTo: `https://reddit.com/r/${context.subredditName}/comments/${postId}`,
      },
      200
    );
  } catch (error) {
    console.error(`Error creating post: ${error}`);
    return c.json<UiResponse>({ showToast: 'Unable to post today’s gate. Try again.' }, 400);
  }
});
