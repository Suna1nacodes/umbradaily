import { requestExpandedMode } from '@devvit/web/client';

const startButton = document.getElementById('start-button') as HTMLButtonElement;
const gateEl = document.getElementById('gate') as HTMLParagraphElement;
const statsEl = document.getElementById('stats') as HTMLParagraphElement;

startButton.addEventListener('click', (e) => {
  requestExpandedMode(e, 'game');
});

// Gate number 1 was Nov 26, 2026 (months start counting at 0)
const FIRST_DAY = Date.UTC(2026, 10, 26);

function showGate() {
  const now = new Date();
  const number = Math.max(1, Math.floor((now.getTime() - FIRST_DAY) / 86400000) + 1);
  const date = now.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
  gateEl.textContent = 'Gate #' + number + ' \u00b7 ' + date;
}

type PlayerInfo = {
  clearedToday: boolean;
  streak: number;
  rank: string;
  clears: number;
};

async function showStats() {
  try {
    const res = await fetch('/api/state');
    if (!res.ok) return;
    const info = (await res.json()) as PlayerInfo;
    const parts: string[] = [];
    if (info.clearedToday) {
      parts.push('Cleared today' + (info.rank ? ' \u00b7 Rank ' + info.rank : ''));
      startButton.textContent = 'See your result';
    } else {
      parts.push('Today\u2019s gate is waiting');
    }
    if (info.streak > 0) parts.push('Day ' + info.streak + ' streak');
    if (info.clears > 0) {
      parts.push(info.clears + (info.clears === 1 ? ' shadow' : ' shadows'));
    }
    statsEl.textContent = parts.join(' \u00b7 ');
  } catch {
    // The card still works without stats
  }
}

showGate();
void showStats();