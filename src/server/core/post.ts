import { reddit } from '@devvit/web/server';

// Gate number 1 was Nov 26, 2026 (in this code, months start counting at 0)
const FIRST_DAY = Date.UTC(2026, 10, 26);

export const createPost = async () => {
  const now = new Date();
  const number = Math.max(1, Math.floor((now.getTime() - FIRST_DAY) / 86400000) + 1);
  const date = now.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });

  return await reddit.submitCustomPost({
    title: `Umbra Daily #${number}: ${date}`,
  });
};