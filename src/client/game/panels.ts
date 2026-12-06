// The result card, the leaderboards and the shadow army.
import type { ArmyEntry, BoardEntry, ChallengeData, GateResult, LeaderboardResponse, PlayerSummary } from '../../shared/api';
import { HINT_PENALTY_SECONDS, formatClock, generateGate, scoredSeconds, shadowShapes } from '../../shared/gate';
import type { Rank } from '../../shared/gate';
import { drawFitted, fillShapes, fitCanvas, token } from '../lib/silhouette';
import { formatCountdown, h, icon, ordinal, plural, shortDate } from './ui';

export function rankColor(rank: Rank): string {
  if (rank === 'S') return token('--lamp-300', '#fbc369');
  if (rank === 'A') return token('--moon-300', '#7dcaeb');
  if (rank === 'B' || rank === 'C') return token('--night-200', '#c3cadf');
  return token('--night-400', '#8891af');
}

// ---------- Result ----------

export type ResultView = {
  result: GateResult;
  player: PlayerSummary | null;
  /** Why the clear was not saved, when it was not. */
  notSaved: { message: string; action: 'login' | 'retry' } | null;
  challenge: ChallengeData | null;
  loggedIn: boolean;
  remindersOn: boolean;
  commented: boolean;
  nextGateAt: number;
};

export type ResultHandlers = {
  onComment(event: MouseEvent, button: HTMLButtonElement): void;
  onShare(): void;
  onBoard(): void;
  onReminders(on: boolean, input: HTMLInputElement): void;
  onLogin(): void;
  onRetry(): void;
};

function standing(result: GateResult): string {
  if (result.practice) return 'Practice gate: your time is not ranked';
  if (!result.position) return 'Your time is not ranked';
  if (result.players <= 1) return 'First clear of the day';
  if (result.position === 1) return 'Fastest clear so far today';
  const faster = Math.round(((result.players - result.position) / (result.players - 1)) * 100);
  return `Faster than ${faster}% of today’s players`;
}

function challengeLine(result: GateResult, challenge: ChallengeData | null): string | null {
  if (!challenge || challenge.day !== result.day) return null;
  const yours = scoredSeconds(result.seconds, result.hints);
  const gap = Math.abs(yours - challenge.seconds);
  if (yours < challenge.seconds) return `You beat u/${challenge.by} by ${formatClock(gap)}.`;
  if (yours === challenge.seconds) return `You tied u/${challenge.by}.`;
  return `u/${challenge.by} was ${formatClock(gap)} faster. Try again tomorrow.`;
}

let countdownTimer = 0;

export function renderResult(body: HTMLElement, view: ResultView, handlers: ResultHandlers): void {
  const { result, player } = view;
  window.clearInterval(countdownTimer);

  const hero = h(
    'div',
    { class: 'result-hero' },
    h('div', { class: 'rank-plate', role: 'img', 'aria-label': `Rank ${result.rank}` }, h('span', { class: 'rank-glyph', 'aria-hidden': 'true' }, result.rank)),
    h(
      'div',
      { class: 'result-headline' },
      h('p', { class: 'result-time' }, formatClock(scoredSeconds(result.seconds, result.hints))),
      h('p', { class: 'result-standing' }, standing(result))
    )
  );

  const hints = result.hints === 0 ? 'None' : `${result.hints} (+${formatClock(result.hints * HINT_PENALTY_SECONDS)})`;
  const place = result.position && !result.practice ? `${ordinal(result.position)} of ${result.players}` : '–';
  const streak = player && !result.practice ? `${player.streak} ${plural(player.streak, 'day', 'days')}` : '–';
  const stats = h(
    'dl',
    { class: 'result-stats' },
    h('div', {}, h('dt', {}, 'Hints'), h('dd', {}, hints)),
    h('div', {}, h('dt', {}, 'Place'), h('dd', {}, place)),
    h('div', {}, h('dt', {}, 'Streak'), h('dd', {}, streak))
  );

  const challenge = challengeLine(result, view.challenge);

  let notice: HTMLElement | null = null;
  if (view.notSaved) {
    const button = h('button', { class: 'button-secondary', type: 'button' }, view.notSaved.action === 'login' ? 'Log in' : 'Try again');
    button.addEventListener('click', view.notSaved.action === 'login' ? handlers.onLogin : handlers.onRetry);
    notice = h('div', { class: 'notice' }, h('p', {}, view.notSaved.message), button);
  }

  const comment = h('button', { class: 'button-primary', type: 'button' }, view.commented ? 'Comment posted' : 'Comment my result');
  if (view.commented || !view.loggedIn || view.notSaved) comment.disabled = true;
  comment.addEventListener('click', (event) => handlers.onComment(event, comment));
  const share = h('button', { class: 'button-secondary', type: 'button' }, 'Share');
  share.addEventListener('click', handlers.onShare);
  const board = h('button', { class: 'button-secondary', type: 'button' }, 'Leaderboard');
  board.addEventListener('click', handlers.onBoard);
  const actions = h('div', { class: 'result-actions' }, comment, h('div', { class: 'result-actions-row' }, share, board));

  let xpSection: HTMLElement | null = null;
  if (player && !result.practice && result.xp.length > 0) {
    const fill = h('div', { class: 'level-fill' });
    fill.style.setProperty('--progress', String(player.levelProgress / 100));
    xpSection = h(
      'section',
      { class: 'result-section', 'aria-labelledby': 'xp-title' },
      h('h3', { class: 'section-title', id: 'xp-title' }, `+${result.xpGained} XP`),
      h('ul', { class: 'xp-lines' }, ...result.xp.map((line) => h('li', {}, h('span', {}, line.label), h('span', { class: 'xp-value' }, `+${line.xp}`)))),
      h(
        'div',
        { class: 'level' },
        h('span', { class: 'level-label' }, `Level ${player.level}`),
        h('div', { class: 'level-track', role: 'progressbar', 'aria-label': `Progress to level ${player.level + 1}`, 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(player.levelProgress) }, fill),
        h('span', { class: 'level-next' }, `${100 - player.levelProgress} XP to level ${player.level + 1}`)
      )
    );
  }

  const quests = h(
    'section',
    { class: 'result-section', 'aria-labelledby': 'quest-title' },
    h('h3', { class: 'section-title', id: 'quest-title' }, 'Daily quests'),
    h(
      'ul',
      { class: 'quests' },
      ...result.quests.map((quest) =>
        h('li', { class: quest.done ? 'quest is-done' : 'quest' }, icon(quest.done ? 'i-check' : 'i-open', 'quest-icon'), h('span', {}, quest.label), h('span', { class: 'visually-hidden' }, quest.done ? 'Done' : 'Not done'))
      )
    )
  );

  const reminderInput = h('input', { type: 'checkbox', role: 'switch', id: 'reminder-switch' });
  reminderInput.checked = view.remindersOn;
  reminderInput.disabled = !view.loggedIn;
  reminderInput.addEventListener('change', () => handlers.onReminders(reminderInput.checked, reminderInput));
  const reminder = h('label', { class: 'switch', for: 'reminder-switch' }, reminderInput, h('span', { class: 'switch-track', 'aria-hidden': 'true' }), h('span', {}, 'Remind me when a new gate opens'));

  const clock = h('span', { class: 'countdown-value' }, formatCountdown(view.nextGateAt - Date.now()));
  const countdown = h('p', { class: 'countdown' }, 'The next gate opens in ', clock);
  countdownTimer = window.setInterval(() => {
    if (!body.isConnected) return;
    clock.textContent = formatCountdown(view.nextGateAt - Date.now());
  }, 1000);

  body.replaceChildren(
    hero,
    stats,
    challenge ? h('p', { class: 'challenge-line' }, challenge) : '',
    notice ?? '',
    actions,
    xpSection ?? '',
    quests,
    reminder,
    countdown
  );
}

// ---------- Leaderboards ----------

function boardRow(entry: BoardEntry, kind: 'daily' | 'streaks'): HTMLElement {
  const name = h('bdi', { class: 'board-name', title: `u/${entry.username}` }, `u/${entry.username}`);
  const value =
    kind === 'daily'
      ? h('span', { class: 'board-value' }, formatClock(entry.seconds ?? 0))
      : h('span', { class: 'board-value' }, icon('i-flame', 'board-flame'), `${entry.streak ?? 0}`);
  const rank =
    kind === 'daily' && entry.rank
      ? h('span', { class: 'rank-chip' }, h('span', { class: 'visually-hidden' }, 'Rank '), entry.rank)
      : h('span', { class: 'rank-chip is-empty', 'aria-hidden': 'true' });
  if (kind === 'daily' && entry.rank) rank.style.setProperty('--rank-color', rankColor(entry.rank));
  return h(
    'li',
    { class: entry.isYou ? 'board-row is-you' : 'board-row' },
    h('span', { class: 'board-pos' }, String(entry.position)),
    name,
    entry.isYou ? h('span', { class: 'you-tag' }, 'You') : null,
    rank,
    value
  );
}

function emptyState(title: string, text: string): HTMLElement {
  const back = h('button', { class: 'button-secondary', type: 'button', 'data-close': '' }, 'Back to the gate');
  return h('div', { class: 'empty' }, h('p', { class: 'empty-title' }, title), h('p', { class: 'empty-text' }, text), back);
}

export function renderBoards(daily: HTMLElement, streaks: HTMLElement, data: LeaderboardResponse): void {
  if (data.daily.length === 0) {
    daily.replaceChildren(emptyState(`No one has cleared gate ${data.gateNumber} yet`, 'Clear it first and you lead the board.'));
  } else {
    const list = h('ol', { class: 'board', 'aria-label': `Fastest clears of gate ${data.gateNumber}` }, ...data.daily.map((e) => boardRow(e, 'daily')));
    const you = data.dailyYou && !data.daily.some((e) => e.isYou) ? h('ol', { class: 'board board-you', 'aria-label': 'Your place' }, boardRow(data.dailyYou, 'daily')) : null;
    daily.replaceChildren(
      h('p', { class: 'board-caption' }, `${data.players} ${plural(data.players, 'player has', 'players have')} cleared gate ${data.gateNumber}. Times include hint penalties.`),
      list,
      you ?? ''
    );
  }

  if (data.streaks.length === 0) {
    streaks.replaceChildren(emptyState('No streaks yet', 'Clear gates on consecutive days to start one.'));
  } else {
    const list = h('ol', { class: 'board', 'aria-label': 'Longest streaks' }, ...data.streaks.map((e) => boardRow(e, 'streaks')));
    const you = data.streaksYou && !data.streaks.some((e) => e.isYou) ? h('ol', { class: 'board board-you', 'aria-label': 'Your place' }, boardRow(data.streaksYou, 'streaks')) : null;
    streaks.replaceChildren(h('p', { class: 'board-caption' }, 'Best streaks of daily clears, in days.'), list, you ?? '');
  }
}

export function renderBoardMessage(daily: HTMLElement, streaks: HTMLElement, message: string, onRetry?: () => void): void {
  for (const panel of [daily, streaks]) {
    const retry = onRetry ? h('button', { class: 'button-secondary', type: 'button' }, 'Try again') : null;
    if (retry && onRetry) retry.addEventListener('click', onRetry);
    panel.replaceChildren(h('div', { class: 'empty' }, h('p', { class: 'empty-text' }, message), retry));
  }
}

// ---------- Shadow army ----------

export async function renderArmy(body: HTMLElement, entries: ArmyEntry[]): Promise<void> {
  if (entries.length === 0) {
    body.replaceChildren(emptyState('Your army is empty', 'Clear today’s gate to add its shadow. Every gate you clear joins the army.'));
    return;
  }
  const grid = h('ul', { class: 'army-grid' });
  body.replaceChildren(h('p', { class: 'board-caption' }, `${entries.length} ${plural(entries.length, 'shadow', 'shadows')}, newest first.`), grid);

  const sorted = [...entries].sort((a, b) => b.day.localeCompare(a.day));
  for (const [i, entry] of sorted.entries()) {
    const canvas = h('canvas', { 'aria-hidden': 'true' });
    const size = fitCanvas(canvas, 88);
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const gate = generateGate(entry.day);
      const shapes = shadowShapes(gate, gate.target);
      const color = rankColor(entry.rank);
      drawFitted(ctx, size, size, shapes, 0.8, (art, artSize) => fillShapes(art, artSize, shapes, color));
    }
    const rank = h('span', { class: 'army-rank' }, entry.rank);
    rank.style.setProperty('--rank-color', rankColor(entry.rank));
    grid.append(
      h(
        'li',
        { class: 'army-tile' },
        canvas,
        h('span', { class: 'army-label', 'aria-hidden': 'true' }, h('span', {}, `Gate ${entry.gateNumber}`), rank),
        h('span', { class: 'visually-hidden' }, `Gate ${entry.gateNumber}, ${shortDate(entry.day)}: rank ${entry.rank} in ${formatClock(entry.seconds)}`)
      )
    );
    // Yield now and then so a long army never freezes the page
    if (i % 6 === 5) await new Promise((resolve) => window.setTimeout(resolve, 0));
  }
}
