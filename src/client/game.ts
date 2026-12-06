import { canRunAsUser, getShareData, navigateToPost, showLoginPrompt, showShareSheet } from '@devvit/web/client';
import type { ChallengeData, ClearResponse, GateResult, InitResponse, PlayerSummary } from '../shared/api';
import {
  HINT_PENALTY_SECONDS,
  MASK_SIZE,
  MAX_HINTS,
  dayKey,
  formatClock,
  gateNumber,
  generateGate,
  hintFor,
  isDayKey,
  msUntilNextGate,
  overlap,
  questsFor,
  rankFor,
  scoredSeconds,
  shadowMask,
  targetMask,
  wrapAngle,
} from '../shared/gate';
import type { HintMove, Pose } from '../shared/gate';
import { ApiError, api } from './lib/api';
import { token } from './lib/silhouette';
import { createControls } from './game/controls';
import { createSound } from './game/audio';
import { createStage } from './game/scene';
import { renderArmy, renderBoardMessage, renderBoards, renderResult } from './game/panels';
import type { ResultView } from './game/panels';
import { announce, byId, hexToRgb, shortDate, toast, wireDialog } from './game/ui';

const LOCK_SECONDS = 0.5;
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const HINT_TEXT: Record<HintMove, string> = {
  'turn-left': 'Turn it left',
  'turn-right': 'Turn it right',
  'tilt-up': 'Tilt it up',
  'tilt-down': 'Tilt it down',
  'spin-left': 'Spin it left',
  'spin-right': 'Spin it right',
};
const HINT_ICON: Record<HintMove, string> = {
  'turn-left': 'i-left',
  'turn-right': 'i-right',
  'tilt-up': 'i-up',
  'tilt-down': 'i-down',
  'spin-left': 'i-spin-left',
  'spin-right': 'i-spin-right',
};
const MOVES: HintMove[] = ['turn-left', 'turn-right', 'tilt-up', 'tilt-down', 'spin-left', 'spin-right'];
const DIFFICULTY_LABEL = { easy: 'Easy', medium: 'Medium', hard: 'Hard' } as const;
const DIFFICULTY_LEVEL = { easy: '1', medium: '2', hard: '3' } as const;

// ---------- Elements ----------

const game = byId('game', HTMLElement);
const stageHost = byId('stage', HTMLDivElement);
const timerEl = byId('timer', HTMLSpanElement);
const penaltyEl = byId('penalty', HTMLSpanElement);
const matchValue = byId('match-value', HTMLSpanElement);
const matchLabel = byId('match-label', HTMLSpanElement);
const meterFill = byId('meter-fill', HTMLDivElement);
const meterGoal = byId('meter-goal', HTMLDivElement);
const coach = byId('coach', HTMLParagraphElement);
const callout = byId('callout', HTMLParagraphElement);
const calloutText = byId('callout-text', HTMLSpanElement);
const calloutIcon = byId('callout-icon', SVGUseElement);
const minimap = byId('minimap', HTMLCanvasElement);
const hintButton = byId('hint-button', HTMLButtonElement);
const hintLabel = byId('hint-label', HTMLSpanElement);
const resultButton = byId('result-button', HTMLButtonElement);
const boardButton = byId('board-button', HTMLButtonElement);
const armyButton = byId('army-button', HTMLButtonElement);
const helpButton = byId('help-button', HTMLButtonElement);
const soundButton = byId('sound-button', HTMLButtonElement);
const soundIcon = byId('sound-icon', SVGUseElement);
const banner = byId('banner', HTMLDivElement);
const bannerText = byId('banner-text', HTMLParagraphElement);
const bannerAction = byId('banner-action', HTMLButtonElement);
const resultDialog = byId('result-dialog', HTMLDialogElement);
const resultBody = byId('result-body', HTMLDivElement);
const boardDialog = byId('board-dialog', HTMLDialogElement);
const armyDialog = byId('army-dialog', HTMLDialogElement);
const armyBody = byId('army-body', HTMLDivElement);
const helpDialog = byId('help-dialog', HTMLDialogElement);
const joinButton = byId('join-button', HTMLButtonElement);
const tabDaily = byId('tab-daily', HTMLButtonElement);
const tabStreaks = byId('tab-streaks', HTMLButtonElement);
const panelDaily = byId('panel-daily', HTMLDivElement);
const panelStreaks = byId('panel-streaks', HTMLDivElement);

for (const dialog of [resultDialog, boardDialog, armyDialog, helpDialog]) wireDialog(dialog);

// ---------- Small helpers ----------

function readChallenge(): ChallengeData | null {
  try {
    const raw = getShareData();
    if (!raw) return null;
    const data: unknown = JSON.parse(raw);
    if (typeof data !== 'object' || data === null) return null;
    if (!('by' in data) || !('day' in data) || !('seconds' in data) || !('rank' in data)) return null;
    const { by, day, seconds, rank } = data;
    if (typeof by !== 'string' || !isDayKey(day) || typeof seconds !== 'number') return null;
    if (rank !== 'S' && rank !== 'A' && rank !== 'B' && rank !== 'C' && rank !== 'D' && rank !== 'E') return null;
    return { by, day, seconds, rank };
  } catch {
    return null;
  }
}

function offlineInit(): InitResponse {
  const day = dayKey(new Date());
  const gate = generateGate(day);
  return {
    day,
    today: day,
    gateNumber: gateNumber(day),
    difficulty: gate.difficulty,
    loggedIn: false,
    player: null,
    result: null,
    startedAt: null,
    hintsUsed: 0,
    serverNow: Date.now(),
    community: { players: 0, clears: 0, averageSeconds: null },
    todayPostId: null,
    remindersOn: false,
    commented: false,
    subredditName: '',
  };
}

function setBanner(text: string | null, action?: { label: string; run(): void }): void {
  banner.hidden = !text;
  bannerText.textContent = text ?? '';
  bannerAction.hidden = !action;
  bannerAction.onclick = action ? () => action.run() : null;
  if (action) bannerAction.textContent = action.label;
}

// ---------- Boot ----------

async function boot(): Promise<void> {
  let init: InitResponse;
  let offline = false;
  try {
    init = await api.init();
  } catch {
    init = offlineInit();
    offline = true;
  }

  const gate = generateGate(init.day);
  const target = targetMask(gate);
  const challenge = readChallenge();
  const sound = createSound();
  let player: PlayerSummary | null = init.player;
  let remindersOn = init.remindersOn;
  let commented = init.commented;

  // Header
  byId('gate-label', HTMLSpanElement).textContent = `Gate ${gate.number}`;
  byId('difficulty-label', HTMLSpanElement).textContent = DIFFICULTY_LABEL[gate.difficulty];
  byId('difficulty', HTMLSpanElement).dataset.level = DIFFICULTY_LEVEL[gate.difficulty];
  meterGoal.style.left = `${gate.threshold * 100}%`;
  if (gate.spin) {
    game.dataset.spin = '';
    stageHost.setAttribute('aria-label', 'The relic. Drag or use the arrow keys to turn it, and Q or E to spin it.');
  }

  // One banner at a time, the most important first
  if (offline) {
    setBanner('Unable to reach the game, so this clear will not be saved.', { label: 'Try again', run: () => void reconnect() });
  } else if (init.day !== init.today) {
    const todayPost = init.todayPostId;
    setBanner(
      `This is gate ${gate.number} from ${shortDate(init.day)}. It’s practice, so it won’t change your streak or XP.`,
      todayPost ? { label: 'Play today’s gate', run: () => navigateToPost(todayPost) } : undefined
    );
  } else if (challenge && challenge.day === init.day) {
    setBanner(`u/${challenge.by} cleared this gate in ${formatClock(challenge.seconds)} with rank ${challenge.rank}. Beat that time.`);
  } else if (!init.loggedIn) {
    setBanner('Log in to save your time and streak.', { label: 'Log in', run: () => showLoginPrompt() });
  }

  /** After a failed start, try the server again so this clear can still be saved. */
  async function reconnect(): Promise<void> {
    let fresh: InitResponse;
    try {
      fresh = await api.init();
    } catch {
      toast('Still unable to reach the game. Check your connection and try again.');
      return;
    }
    if (fresh.day !== init.day || fresh.result) {
      setBanner('Connected again. Close and reopen the post to load your saved progress.');
      return;
    }
    init = fresh;
    offline = false;
    player = fresh.player;
    remindersOn = fresh.remindersOn;
    if (fresh.loggedIn) {
      setBanner(null);
      toast('Connected. Your clear will be saved.');
      if (phase === 'playing') void api.start(fresh.day).catch(() => undefined);
    } else {
      setBanner('Log in to save your time and streak.', { label: 'Log in', run: () => showLoginPrompt() });
    }
  }

  // Scene and controls
  const stage = createStage(stageHost, gate);
  let phase: 'ready' | 'playing' | 'cleared' = init.result ? 'cleared' : 'ready';
  let clockStart: number | null = null; // performance.now() at the moment the clock read 0
  let frozenSeconds: number | null = init.result ? init.result.seconds : null;
  let hintsUsed = init.hintsUsed;
  let lockProgress = 0;
  let lockPose: Pose | null = null;
  let lockBest = 0;
  let score = 0;
  let announced = 0;
  let settle: Pose | null = null;

  if (init.startedAt && !init.result) {
    clockStart = performance.now() - (init.serverNow - init.startedAt);
    phase = 'playing';
  }

  const startClock = () => {
    sound.unlock();
    coach.dataset.hidden = '';
    if (phase !== 'ready') return;
    phase = 'playing';
    clockStart = performance.now();
    if (!offline && init.loggedIn) {
      api
        .start(init.day)
        .then((response) => {
          // The server's clock is the one that counts
          if (phase === 'playing') clockStart = performance.now() - (response.serverNow - response.startedAt);
        })
        .catch(() => undefined);
    }
  };

  const controls = createControls(stageHost, init.result ? gate.target : gate.start, {
    spin: gate.spin,
    reducedMotion,
    onFirstInput: startClock,
  });
  stage.setPose(controls.pose);

  const elapsedSeconds = (): number => {
    if (frozenSeconds !== null) return frozenSeconds;
    if (clockStart === null) return 0;
    return Math.max(0, (performance.now() - clockStart) / 1000);
  };

  const renderHints = () => {
    const left = MAX_HINTS - hintsUsed;
    hintLabel.textContent = left > 0 ? `Hint (${left} left)` : 'No hints left';
    hintButton.disabled = left <= 0 || phase === 'cleared';
    penaltyEl.hidden = hintsUsed === 0;
    penaltyEl.textContent = `+${formatClock(hintsUsed * HINT_PENALTY_SECONDS)}`;
  };
  renderHints();

  // ---------- Step pad ----------
  for (const button of byId('pad', HTMLDivElement).querySelectorAll('button')) {
    const typed = MOVES.find((m) => m === button.dataset.move);
    if (!typed) continue;
    button.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      button.setPointerCapture(event.pointerId);
      controls.step(typed);
      controls.hold(typed);
    });
    const stop = () => controls.hold(null);
    button.addEventListener('pointerup', stop);
    button.addEventListener('pointercancel', stop);
    button.addEventListener('lostpointercapture', stop);
    // Keyboard activation sends a click with no pointer
    button.addEventListener('click', (event) => {
      if (event.detail === 0) controls.step(typed);
    });
  }

  // ---------- Minimap ----------
  const mapCtx = minimap.getContext('2d');
  const mapImage = mapCtx?.createImageData(MASK_SIZE, MASK_SIZE);
  const colours = {
    bg: hexToRgb(token('--night-800', '#161c35')),
    you: hexToRgb(token('--lamp-600', '#c56c21')),
    goal: hexToRgb(token('--moon-500', '#3d9cd3')),
    match: hexToRgb(token('--night-50', '#f0f3fc')),
  };
  const drawMinimap = (live: Uint8Array) => {
    if (!mapCtx || !mapImage) return;
    const data = mapImage.data;
    for (let i = 0; i < live.length; i++) {
      const isGoal = target[i] === 1;
      const isYou = live[i] === 1;
      const c = isGoal && isYou ? colours.match : isGoal ? colours.goal : isYou ? colours.you : colours.bg;
      data[i * 4] = c[0];
      data[i * 4 + 1] = c[1];
      data[i * 4 + 2] = c[2];
      data[i * 4 + 3] = 255;
    }
    mapCtx.putImageData(mapImage, 0, 0);
  };

  const showScore = (value: number) => {
    const percent = Math.round(value * 100);
    matchValue.textContent = `${percent}%`;
    meterFill.style.width = `${Math.min(100, percent)}%`;
    for (const step of [50, 75]) {
      if (percent >= step && announced < step) {
        announced = step;
        announce(`Shadow ${step}% matched`);
      }
    }
  };

  // ---------- Results ----------
  let lastView: ResultView | null = null;

  const openResult = (view: ResultView) => {
    lastView = view;
    renderResult(resultBody, view, {
      onComment: (event, button) => void commentResult(event, button),
      onShare: () => void shareResult(view.result),
      onBoard: () => {
        resultDialog.close();
        void openBoard();
      },
      onReminders: (on, input) => void setReminders(on, input),
      onLogin: () => showLoginPrompt(),
      onRetry: () => void submitClear(),
    });
    resultButton.hidden = false;
    hintButton.hidden = true;
    if (!resultDialog.open) resultDialog.showModal();
  };

  const localResult = (seconds: number): GateResult => {
    const rank = rankFor(gate.difficulty, seconds, hintsUsed);
    return {
      day: init.day,
      gateNumber: gate.number,
      seconds,
      hints: hintsUsed,
      rank,
      xpGained: 0,
      xp: [],
      quests: questsFor(gate.difficulty, seconds, hintsUsed, rank),
      practice: init.day !== init.today,
      position: null,
      players: 0,
    };
  };

  const baseView = (result: GateResult): ResultView => ({
    result,
    player,
    notSaved: null,
    challenge,
    loggedIn: init.loggedIn && !offline,
    remindersOn,
    commented,
    nextGateAt: Date.now() + msUntilNextGate(Date.now()),
  });

  const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

  /** Saves the clear right away, so the server's clock stops now, and shows the result after `showAfterMs`. */
  const submitClear = async (showAfterMs = 0): Promise<void> => {
    const seconds = Math.round(elapsedSeconds());
    const pose = lockPose ?? gate.target;
    if (offline || !init.loggedIn) {
      await wait(showAfterMs);
      openResult({
        ...baseView(localResult(seconds)),
        notSaved: offline
          ? { message: 'Unable to reach the game, so this clear was not saved.', action: 'retry' }
          : { message: 'Log in to save this clear to your streak and the leaderboard.', action: 'login' },
      });
      return;
    }
    const outcome = api.clear({ day: init.day, pose, seconds }).then(
      (response: ClearResponse) => ({ response }),
      (error: unknown) => ({ error })
    );
    await wait(showAfterMs);
    const settled = await outcome;
    if ('response' in settled) {
      const { response } = settled;
      player = response.player;
      frozenSeconds = response.result.seconds;
      hintsUsed = response.result.hints;
      timerEl.textContent = formatClock(response.result.seconds);
      openResult(baseView(response.result));
    } else {
      const message = settled.error instanceof ApiError ? settled.error.message : 'Unable to save your clear.';
      openResult({ ...baseView(localResult(seconds)), notSaved: { message, action: 'retry' } });
    }
  };

  const clearGate = () => {
    phase = 'cleared';
    frozenSeconds = elapsedSeconds();
    controls.lock();
    delete game.dataset.locking;
    game.dataset.cleared = '';
    renderHints();
    showScore(1);
    matchLabel.textContent = 'Locked in';
    // Slide into the exact pose when the solution found is the intended one
    const p = controls.pose;
    const dy = wrapAngle(gate.target.yaw - p.yaw);
    const dr = wrapAngle(gate.target.roll - p.roll);
    if (Math.abs(dy) < 0.35 && Math.abs(gate.target.pitch - p.pitch) < 0.35 && Math.abs(dr) < 0.35) {
      settle = { yaw: p.yaw + dy, pitch: gate.target.pitch, roll: p.roll + dr };
    }
    stage.celebrate(reducedMotion);
    sound.clear();
    navigator.vibrate?.([14, 50, 28]);
    announce('Gate cleared');
    void submitClear(reducedMotion ? 250 : 1100);
  };

  // ---------- Actions ----------

  async function commentResult(event: MouseEvent, button: HTMLButtonElement): Promise<void> {
    let allowed: boolean;
    try {
      allowed = await canRunAsUser(event);
    } catch {
      allowed = true; // Outside Reddit there is nothing to ask; the server decides
    }
    if (!allowed) {
      toast('Allow Umbra Daily to comment for you, then try again.');
      return;
    }
    button.disabled = true;
    button.textContent = 'Posting your comment…';
    try {
      await api.comment();
      commented = true;
      button.textContent = 'Comment posted';
      toast('Comment posted');
    } catch (error) {
      button.disabled = false;
      button.textContent = 'Comment my result';
      toast(error instanceof ApiError ? error.message : 'Unable to post your comment.');
    }
  }

  async function shareResult(result: GateResult): Promise<void> {
    const total = scoredSeconds(result.seconds, result.hints);
    const text = `I cleared Umbra Daily gate ${result.gateNumber} with rank ${result.rank} in ${formatClock(total)}. Can you beat it?`;
    const data: ChallengeData = {
      by: player?.username ?? 'someone',
      day: result.day,
      seconds: total,
      rank: result.rank,
    };
    try {
      await showShareSheet({ title: 'Umbra Daily', text, data: JSON.stringify(data) });
      return;
    } catch {
      // Not inside Reddit: fall back to the clipboard
    }
    try {
      await navigator.clipboard.writeText(text);
      toast('Result copied. Paste it anywhere.');
    } catch {
      toast('Unable to share from here.');
    }
  }

  async function setReminders(on: boolean, input: HTMLInputElement): Promise<void> {
    input.disabled = true;
    try {
      const response = await api.reminders(on);
      remindersOn = response.remindersOn;
      if (lastView) lastView.remindersOn = remindersOn;
      toast(remindersOn ? 'Reminders on. You’ll get a notification when each gate opens.' : 'Reminders off');
    } catch (error) {
      input.checked = !on;
      toast(error instanceof ApiError ? error.message : 'Unable to change reminders.');
    } finally {
      input.disabled = false;
    }
  }

  const selectTab = (which: 'daily' | 'streaks', focus = false) => {
    const daily = which === 'daily';
    tabDaily.setAttribute('aria-selected', String(daily));
    tabStreaks.setAttribute('aria-selected', String(!daily));
    tabDaily.tabIndex = daily ? 0 : -1;
    tabStreaks.tabIndex = daily ? -1 : 0;
    panelDaily.hidden = !daily;
    panelStreaks.hidden = daily;
    if (focus) (daily ? tabDaily : tabStreaks).focus();
  };
  tabDaily.addEventListener('click', () => selectTab('daily'));
  tabStreaks.addEventListener('click', () => selectTab('streaks'));
  for (const tab of [tabDaily, tabStreaks]) {
    tab.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft' || event.key === 'Home' || event.key === 'End') {
        event.preventDefault();
        const next = event.key === 'Home' ? 'daily' : event.key === 'End' ? 'streaks' : tab === tabDaily ? 'streaks' : 'daily';
        selectTab(next, true);
      }
    });
  }

  async function openBoard(): Promise<void> {
    selectTab('daily');
    renderBoardMessage(panelDaily, panelStreaks, 'Loading the leaderboard…');
    if (!boardDialog.open) boardDialog.showModal();
    if (offline) {
      renderBoardMessage(panelDaily, panelStreaks, 'Unable to reach the game. Check your connection and try again.', () => void openBoard());
      return;
    }
    try {
      renderBoards(panelDaily, panelStreaks, await api.leaderboard());
    } catch (error) {
      renderBoardMessage(panelDaily, panelStreaks, error instanceof ApiError ? error.message : 'Unable to load the leaderboard.', () => void openBoard());
    }
  }

  async function openArmy(): Promise<void> {
    armyBody.replaceChildren('Gathering your shadows…');
    if (!armyDialog.open) armyDialog.showModal();
    try {
      await renderArmy(armyBody, offline ? [] : (await api.army()).entries);
    } catch (error) {
      armyBody.replaceChildren(error instanceof ApiError ? error.message : 'Unable to load your shadow army.');
    }
  }

  hintButton.addEventListener('click', async () => {
    if (phase === 'cleared' || hintsUsed >= MAX_HINTS) return;
    startClock();
    const move = hintFor(gate, controls.pose);
    if (!offline && init.loggedIn) {
      try {
        hintsUsed = (await api.hint(init.day)).hintsUsed;
      } catch (error) {
        toast(error instanceof ApiError ? error.message : 'Unable to get a hint.');
        return;
      }
    } else {
      hintsUsed += 1;
    }
    renderHints();
    calloutText.textContent = HINT_TEXT[move];
    calloutIcon.setAttribute('href', `#${HINT_ICON[move]}`);
    callout.hidden = false;
    sound.hint();
    announce(`Hint: ${HINT_TEXT[move]}. Your time grows by ${HINT_PENALTY_SECONDS} seconds.`);
    window.setTimeout(() => {
      callout.hidden = true;
    }, 2800);
  });
  resultButton.addEventListener('click', () => {
    if (lastView) openResult(lastView);
  });
  boardButton.addEventListener('click', () => void openBoard());
  armyButton.addEventListener('click', () => void openArmy());
  helpButton.addEventListener('click', () => helpDialog.showModal());

  const renderSound = () => {
    soundButton.setAttribute('aria-pressed', String(!sound.muted));
    soundIcon.setAttribute('href', sound.muted ? '#i-sound-off' : '#i-sound-on');
  };
  renderSound();
  soundButton.addEventListener('click', () => {
    sound.setMuted(!sound.muted);
    sound.unlock();
    renderSound();
  });

  if (init.loggedIn && init.subredditName && !offline) {
    joinButton.hidden = false;
    joinButton.textContent = `Join r/${init.subredditName}`;
    joinButton.addEventListener('click', async () => {
      try {
        await api.join();
        joinButton.hidden = true;
        toast(`Joined r/${init.subredditName}`);
      } catch (error) {
        toast(error instanceof ApiError ? error.message : 'Unable to join the subreddit.');
      }
    });
  }
  helpDialog.addEventListener('close', () => {
    try {
      localStorage.setItem('umbra:seen-help', '1');
    } catch {
      // Storage can be unavailable inside some webviews
    }
    if (phase !== 'cleared') stageHost.focus({ preventScroll: true });
  });

  // ---------- Layout ----------
  const readout = game.querySelector('.readout');
  const dock = game.querySelector('.dock');
  // The wall fills the space between the readout and the controls. On landscape screens the map
  // and step pad sit beside the wall, so it can reach down to the toolbar.
  const toolbar = document.querySelector('.toolbar');
  const PILL_SPACE = 52;
  const layout = () => {
    const top = readout instanceof HTMLElement ? readout.getBoundingClientRect().bottom : 120;
    const wide = window.innerWidth >= window.innerHeight * 1.25;
    const edge = wide ? toolbar : dock;
    const bottom = edge instanceof HTMLElement ? window.innerHeight - edge.getBoundingClientRect().top : 200;
    // Keep a strip free for the coaching and hint pills, so they never cover the wall
    stage.layout(top + 8, bottom + PILL_SPACE);
  };
  new ResizeObserver(layout).observe(game);
  layout();

  // ---------- Already cleared ----------
  if (init.result) {
    stage.showSolved();
    game.dataset.cleared = '';
    coach.dataset.hidden = '';
    timerEl.textContent = formatClock(init.result.seconds);
    hintsUsed = init.result.hints;
    renderHints();
    showScore(1);
    matchLabel.textContent = 'Locked in';
    drawMinimap(target);
    openResult(baseView(init.result));
  } else if (!localStorageFlag('umbra:seen-help')) {
    helpDialog.showModal();
  }

  // Arrow keys work straight away: with nothing focused yet, the first game key moves focus to the relic
  const GAME_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'q', 'Q', 'e', 'E']);
  document.addEventListener('keydown', (event) => {
    if (document.activeElement !== document.body || !GAME_KEYS.has(event.key)) return;
    event.preventDefault();
    stageHost.focus({ preventScroll: true });
    stageHost.dispatchEvent(new KeyboardEvent('keydown', event));
  });

  game.setAttribute('aria-busy', 'false');
  coach.textContent = gate.spin ? 'Drag to turn. Twist or scroll to spin.' : 'Drag the relic to turn it';

  // ---------- The loop ----------
  let last = performance.now();
  let sinceCheck = 1;
  const frame = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;

    if (phase !== 'cleared') {
      controls.update(dt);
      stage.setPose(controls.pose);
      sinceCheck += dt;
      if (sinceCheck >= 0.08) {
        sinceCheck = 0;
        const live = shadowMask(gate, controls.pose);
        score = overlap(live, target);
        drawMinimap(live);
        showScore(score);
      }
      if (phase === 'playing') {
        if (score >= gate.threshold) {
          if (lockProgress === 0) {
            sound.lock();
            announce('Hold it there');
          }
          if (score >= lockBest) {
            lockBest = score;
            lockPose = { ...controls.pose };
          }
          lockProgress += dt / LOCK_SECONDS;
          game.dataset.locking = '';
          matchLabel.textContent = 'Hold it…';
        } else if (lockProgress > 0) {
          lockProgress = Math.max(0, lockProgress - dt / 0.25);
          if (lockProgress === 0) {
            delete game.dataset.locking;
            matchLabel.textContent = 'Match';
            lockBest = 0;
          }
        }
        stage.setLocking(Math.min(1, lockProgress));
        if (lockProgress >= 1) clearGate();
      }
    } else if (settle) {
      const p = controls.pose;
      const k = 1 - Math.exp(-dt / (reducedMotion ? 0.001 : 0.09));
      const next = { yaw: p.yaw + (settle.yaw - p.yaw) * k, pitch: p.pitch + (settle.pitch - p.pitch) * k, roll: p.roll + (settle.roll - p.roll) * k };
      controls.setPose(next);
      stage.setPose(next);
      if (Math.abs(settle.yaw - next.yaw) + Math.abs(settle.pitch - next.pitch) + Math.abs(settle.roll - next.roll) < 0.001) settle = null;
    }

    timerEl.textContent = formatClock(elapsedSeconds());
    stage.frame(dt);
    window.requestAnimationFrame(frame);
  };
  window.requestAnimationFrame(frame);
}

function localStorageFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return true;
  }
}

void boot().catch((error: unknown) => {
  console.error(error);
  const coachEl = document.getElementById('coach');
  if (coachEl) coachEl.textContent = 'Unable to open the gate. Reload the post to try again.';
});
