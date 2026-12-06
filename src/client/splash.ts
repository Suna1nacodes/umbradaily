// The feed card. It stays light: no Three.js here, only the 2D shadow math and a canvas.
import { navigateToPost, requestExpandedMode } from '@devvit/web/client';
import type { InitResponse } from '../shared/api';
import { dayKey, difficultyFor, formatClock, gateNumber, generateGate, msUntilNextGate, scoredSeconds, shadowShapes } from '../shared/gate';
import type { Difficulty } from '../shared/gate';
import { api } from './lib/api';
import { drawFitted, drawGoal, drawScreen, fillShapes, token } from './lib/silhouette';
import { byId, plural, shortDate } from './game/ui';

const card = byId('card', HTMLElement);
const screen = byId('screen', HTMLCanvasElement);
const screenRank = byId('screen-rank', HTMLElement);
const gateName = byId('gate-name', HTMLSpanElement);
const difficulty = byId('difficulty', HTMLSpanElement);
const difficultyLabel = byId('difficulty-label', HTMLSpanElement);
const pitch = byId('pitch', HTMLParagraphElement);
const play = byId('play', HTMLButtonElement);
const todayButton = byId('today', HTMLButtonElement);
const stats = byId('stats', HTMLParagraphElement);

const LEVELS: Record<Difficulty, { level: string; label: string }> = {
  easy: { level: '1', label: 'Easy' },
  medium: { level: '2', label: 'Medium' },
  hard: { level: '3', label: 'Hard' },
};

const count = new Intl.NumberFormat('en-US');

type View = { day: string; cleared: boolean; rank: string };

let view: View = { day: dayKey(new Date()), cleared: false, rank: '' };

/** Paints the lit wall and today's goal. Once cleared, the goal fills with your shadow. */
function paint(): void {
  const box = screen.getBoundingClientRect();
  if (box.width === 0 || box.height === 0) return;
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  const width = Math.round(box.width * ratio);
  const height = Math.round(box.height * ratio);
  screen.width = width;
  screen.height = height;
  const ctx = screen.getContext('2d');
  if (!ctx) return;

  drawScreen(ctx, width, height);

  const gate = generateGate(view.day);
  const shapes = shadowShapes(gate, gate.target);

  // Zoomed so the silhouette, not the whole wall, fills about three quarters of the screen
  const line = Math.max(2, Math.min(width, height) / 120);
  drawFitted(ctx, width, height, shapes, 0.74, (art, size) => {
    if (view.cleared) {
      // Your shadow fills the goal; a moonlit rim shows it matched.
      fillShapes(art, size, shapes, token('--color-shadow-ink', '#0d1226'));
      drawGoal(art, size, shapes, { color: token('--color-goal', '#7dcaeb'), line: line * 0.7, hatchAlpha: 0 });
    } else {
      const ink = token('--color-goal-ink', '#125b8a');
      drawGoal(art, size, shapes, { color: token('--color-goal', '#7dcaeb'), casing: ink, hatchColor: ink, line: line * 0.75, hatchAlpha: 0.6 });
    }
  });
}

function showGate(day: string): void {
  const level = LEVELS[difficultyFor(day)];
  const number = gateNumber(day);
  gateName.textContent = `Gate ${number}, ${shortDate(day)}`;
  difficulty.dataset.level = level.level;
  difficultyLabel.textContent = level.label;
  play.textContent = `Play gate ${number}`;
}

function describeCommunity(init: InitResponse): string {
  const { players, clears, averageSeconds } = init.community;
  if (players === 0) return 'Nobody has played this gate yet. Be the first to clear it.';
  const people = `${count.format(players)} ${plural(players, 'player', 'players')}`;
  if (clears === 0) return `${people} tried. Nobody has cleared it yet.`;
  const average = averageSeconds === null ? '' : ` Average time ${formatClock(averageSeconds)}.`;
  return `${count.format(clears)} of ${people} cleared it.${average}`;
}

function describeYou(init: InitResponse): string {
  if (init.result) {
    const practice = init.result.practice ? ' as practice' : '';
    return `You cleared it${practice} in ${formatClock(scoredSeconds(init.result.seconds, init.result.hints))} with rank ${init.result.rank}.`;
  }
  const streak = init.player?.streak ?? 0;
  if (streak > 0) return `Your streak is ${streak} ${plural(streak, 'day', 'days')}. Clear today to keep it.`;
  return '';
}

/** When the next gate opens, in whole hours, so a cleared card still has somewhere to point. */
function nextGateLine(number: number): string {
  const hours = Math.floor(msUntilNextGate(Date.now()) / 3_600_000);
  if (hours < 1) return `Gate ${number} opens in less than an hour. Come back to keep your streak.`;
  return `Gate ${number} opens in ${hours} ${plural(hours, 'hour', 'hours')}. Come back to keep your streak.`;
}

function showInit(init: InitResponse): void {
  const archive = init.day !== init.today;
  view = { day: init.day, cleared: init.result !== null, rank: init.result?.rank ?? '' };
  showGate(init.day);
  paint();

  if (init.result) {
    play.textContent = 'See your result';
    screenRank.textContent = init.result.rank;
    screenRank.setAttribute('aria-label', `Rank ${init.result.rank}`);
    screenRank.hidden = false;
    screen.setAttribute('aria-label', 'Your shadow filling today’s goal on a lamp-lit wall');
    if (!archive) pitch.textContent = nextGateLine(init.gateNumber + 1);
  } else if (archive) {
    play.textContent = `Practice gate ${init.gateNumber}`;
  }

  if (archive) {
    pitch.textContent = `This gate is from ${shortDate(init.day)}. Clears here are practice and won’t change your streak.`;
    const todayPost = init.todayPostId;
    if (todayPost) {
      todayButton.hidden = false;
      todayButton.addEventListener('click', () => navigateToPost(todayPost));
    }
  }

  stats.textContent = [describeYou(init), describeCommunity(init)].filter(Boolean).join(' ');
}

play.addEventListener('click', (event) => {
  requestExpandedMode(event, 'game');
});

showGate(view.day);
paint();
new ResizeObserver(() => paint()).observe(screen);

api
  .init()
  .then(showInit)
  .catch(() => {
    // The card still works without the server; the game explains what went wrong.
  })
  .finally(() => {
    card.removeAttribute('aria-busy');
    card.dataset.ready = '';
  });
