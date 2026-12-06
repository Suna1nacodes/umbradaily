import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addDays,
  difficultyFor,
  formatClock,
  gateNumber,
  generateGate,
  hintFor,
  isDayKey,
  isPose,
  levelFor,
  liveStreak,
  matchScore,
  nextStreak,
  questsFor,
  rankFor,
  rasterize,
  shadowMask,
  targetMask,
  wrapAngle,
  xpForClear,
} from './gate.ts';

test('gate numbers count up from 26 November 2026', () => {
  assert.equal(gateNumber('2026-11-26'), 1);
  assert.equal(gateNumber('2026-12-06'), 11);
  assert.equal(gateNumber('2027-01-01'), 37);
});

test('day keys are validated and shifted in UTC', () => {
  assert.ok(isDayKey('2026-12-06'));
  assert.ok(!isDayKey('2026-13-45'));
  assert.ok(!isDayKey('yesterday'));
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
});

test('difficulty follows the week: easy, medium, then hard', () => {
  assert.equal(difficultyFor('2026-11-30'), 'easy'); // Monday
  assert.equal(difficultyFor('2026-12-01'), 'easy'); // Tuesday
  assert.equal(difficultyFor('2026-12-02'), 'medium'); // Wednesday
  assert.equal(difficultyFor('2026-12-03'), 'medium'); // Thursday
  assert.equal(difficultyFor('2026-12-04'), 'hard'); // Friday
  assert.equal(difficultyFor('2026-12-06'), 'hard'); // Sunday
});

test('the same day always builds the same gate', () => {
  const a = generateGate('2026-12-02');
  const b = JSON.parse(JSON.stringify(generateGate('2026-12-02')));
  assert.deepEqual(JSON.parse(JSON.stringify(a)), b);
  assert.notDeepEqual(generateGate('2026-12-03').target, a.target);
});

test('only hard gates spin', () => {
  assert.equal(generateGate('2026-11-30').spin, false);
  assert.equal(generateGate('2026-11-30').target.roll, 0);
  assert.equal(generateGate('2026-12-05').spin, true);
});

test('every gate in a year casts a fair puzzle', () => {
  let day = '2026-11-26';
  for (let i = 0; i < 365; i++) {
    const gate = generateGate(day);
    const target = targetMask(gate);
    const area = target.reduce((sum, v) => sum + v, 0);
    // The target shadow is big enough to read and fits on the wall
    assert.ok(area > 1200, `${day}: target shadow too small (${area} px)`);
    for (let col = 0; col < 128; col++) {
      assert.equal(target[col], 0, `${day}: shadow touches the top edge`);
      assert.equal(target[127 * 128 + col], 0, `${day}: shadow touches the bottom edge`);
    }
    // The target pose clears the gate and the start pose does not
    assert.equal(matchScore(gate, gate.target), 1);
    assert.ok(matchScore(gate, gate.start) < gate.threshold - 0.15, `${day}: start pose is too close`);
    day = addDays(day, 1);
  }
});

test('small pose errors still score close to a match', () => {
  const gate = generateGate('2026-12-02');
  const nudged = { ...gate.target, yaw: gate.target.yaw + 0.02 };
  assert.ok(matchScore(gate, nudged) > 0.9);
});

test('rasterize fills a circle with the expected area', () => {
  const mask = rasterize([{ type: 'circle', x: 0, y: 0, r: 1 }]);
  const area = mask.reduce((sum, v) => sum + v, 0);
  const expected = Math.PI * (128 / 5) ** 2;
  assert.ok(Math.abs(area - expected) / expected < 0.02);
});

test('shadow masks change when the relic turns', () => {
  const gate = generateGate('2026-12-04');
  const a = shadowMask(gate, gate.target);
  const b = shadowMask(gate, { ...gate.target, pitch: gate.target.pitch + 0.6 });
  assert.notDeepEqual(a, b);
});

test('hints point toward the target', () => {
  const gate = generateGate('2026-11-30');
  assert.equal(hintFor(gate, { ...gate.target, yaw: gate.target.yaw - 1 }), 'turn-right');
  assert.equal(hintFor(gate, { ...gate.target, yaw: gate.target.yaw + 1 }), 'turn-left');
  assert.equal(hintFor(gate, { ...gate.target, pitch: gate.target.pitch - 0.8 }), 'tilt-down');
  assert.equal(hintFor(gate, { ...gate.target, pitch: gate.target.pitch + 0.8 }), 'tilt-up');
  const hard = generateGate('2026-12-05');
  assert.equal(hintFor(hard, { ...hard.target, roll: hard.target.roll - 1.5 }), 'spin-left');
});

test('angles wrap so a full turn counts as no turn', () => {
  assert.ok(Math.abs(wrapAngle(Math.PI * 2 + 0.25) - 0.25) < 1e-9);
  assert.ok(Math.abs(wrapAngle(-Math.PI * 2 - 0.25) + 0.25) < 1e-9);
});

test('ranks scale with difficulty and hints cost time', () => {
  assert.equal(rankFor('easy', 18, 0), 'S');
  assert.equal(rankFor('easy', 18, 1), 'A');
  assert.equal(rankFor('hard', 44, 0), 'S');
  assert.equal(rankFor('medium', 500, 0), 'E');
});

test('quests and XP add up', () => {
  const quests = questsFor('easy', 15, 0, 'S');
  assert.deepEqual(quests.map((q) => q.done), [true, true, true]);
  const lines = xpForClear('S', 3, quests);
  assert.deepEqual(lines, [
    { label: 'Rank S', xp: 80 },
    { label: '3-day streak', xp: 15 },
    { label: 'Quests 3 of 3', xp: 30 },
  ]);
  assert.deepEqual(levelFor(245), { level: 3, progress: 45 });
});

test('streaks grow on consecutive days and reset after a gap', () => {
  assert.equal(nextStreak('2026-12-05', '2026-12-06', 4), 5);
  assert.equal(nextStreak('2026-12-03', '2026-12-06', 4), 1);
  assert.equal(nextStreak('2026-12-06', '2026-12-06', 4), 4);
  assert.equal(liveStreak('2026-12-04', '2026-12-06', 4), 0);
  assert.equal(liveStreak('2026-12-05', '2026-12-06', 4), 4);
});

test('clock formatting and pose validation', () => {
  assert.equal(formatClock(0), '0:00');
  assert.equal(formatClock(75.9), '1:15');
  assert.ok(isPose({ yaw: 1, pitch: 0, roll: -1 }));
  assert.ok(!isPose({ yaw: 1, pitch: 'x', roll: 0 }));
  assert.ok(!isPose({ yaw: Number.NaN, pitch: 0, roll: 0 }));
});
