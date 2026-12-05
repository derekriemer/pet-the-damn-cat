import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Sim } from '../src/sim/sim.ts';
import { NO_INPUT } from '../src/sim/arm.ts';
import type { ArmInput } from '../src/sim/arm.ts';
import { CatBrain } from '../src/sim/behavior.ts';
import { mulberry32 } from '../src/sim/rng.ts';
import type { BrainWorld } from '../src/sim/behavior.ts';

/** A patient player: homes in on her gently, lowers the hand, and strokes with the wrist when on her. */
function chaser(sim: Sim, k: number, gentle = false): ArmInput {
  const o = sim.catOffsets();
  const yaw = Math.abs(o.dyaw) > 0.01 ? Math.sign(o.dyaw) : 0;
  const reach = Math.abs(o.dr) > 0.01 ? Math.sign(o.dr) : 0;
  const height = o.dz > 0.02 ? 1 : o.dz < -0.02 ? -1 : 0;
  if (sim.contact) return { ...NO_INPUT, sweep: Math.floor(k / 36) % 2 ? -1 : 1 };
  return { ...NO_INPUT, yaw: yaw * 0.5, reach: reach * 0.5, height, fine: gentle };
}

function play(seed: number, seconds: number, gentle = false): Sim {
  const sim = new Sim(seed);
  sim.teasing = true;
  for (let i = 0; i < seconds * 60; i++) {
    sim.step(chaser(sim, i, gentle));
    sim.drainEvents();
  }
  return sim;
}

test('she dodges a fast chasing player, and mercy eventually lets them pet her', () => {
  for (const seed of [1, 2, 3, 4]) {
    const sim = play(seed, 240);
    assert.ok(sim.stats.dodges >= 1, `seed ${seed}: she teased (${sim.stats.dodges} dodges)`);
    assert.ok(sim.stats.strokes >= 2, `seed ${seed}: eventually petted (${sim.stats.strokes} strokes)`);
  }
});

test('it is not trivial: a fresh FAST chase gets dodged before any petting', () => {
  let dodgedFirst = 0;
  for (let seed = 1; seed <= 8; seed++) {
    const sim = new Sim(seed);
    sim.teasing = true;
    let firstEvent = '';
    for (let i = 0; i < 60 * 60 && !firstEvent; i++) {
      sim.step(chaser(sim, i));
      sim.drainEvents();
      if (sim.stats.dodges > 0) firstEvent = 'dodge';
      else if (sim.stats.strokes > 0) firstEvent = 'pet';
    }
    if (firstEvent === 'dodge') dodgedFirst++;
  }
  assert.ok(dodgedFirst >= 5, `dodged first in ${dodgedFirst}/8 runs`);
});

test('same seed, same chase', () => {
  const a = play(5, 60);
  const b = play(5, 60);
  assert.equal(a.cat.x, b.cat.x);
  assert.equal(a.stats.dodges, b.stats.dodges);
});

test('doing nothing bores her: she hops on her own after a few seconds', () => {
  const sim = new Sim(2);
  sim.teasing = true;
  const start = { x: sim.cat.x, y: sim.cat.y };
  let landed = 0;
  for (let i = 0; i < 60 * 9; i++) {
    sim.step(NO_INPUT);
    for (const e of sim.drainEvents()) if (e.kind === 'land') landed++;
  }
  assert.ok(landed >= 1, 'she hopped');
  assert.ok(sim.cat.x !== start.x || sim.cat.y !== start.y);
});

test('she keeps talking while she waits', () => {
  const sim = new Sim(2);
  sim.teasing = true;
  let voice = 0;
  for (let i = 0; i < 60 * 30; i++) {
    sim.step(NO_INPUT);
    for (const e of sim.drainEvents()) if (e.kind === 'meow' || e.kind === 'mrrp' || e.kind === 'bell') voice++;
  }
  assert.ok(voice >= 8, `${voice} calls in 30 s`);
});

test('rough handling on her back spooks her away', () => {
  const brain = new CatBrain();
  let hops = 0;
  const said: string[] = [];
  const w: BrainWorld = {
    time: 0, rng: mulberry32(1), handSpeed: 0.8, closing: 0, dist: 0.05, contact: true, rough: true, strokes: 0,
    hop: () => {
      hops++;
      w.contact = false; // she is gone from under the hand
      w.dist = 1;
    },
    say: (k) => void said.push(k),
  };
  for (let i = 0; i < 60; i++) {
    w.time += 1 / 60;
    brain.update(w, 1 / 60);
  }
  assert.equal(hops, 1);
  assert.ok(said.includes('warn'), 'she warns first');
  assert.ok(said.indexOf('warn') < said.indexOf('hiss'), 'the warning comes before the bolt');
  assert.ok(said.includes('hiss'), 'she hisses as she bolts');
  assert.equal(brain.spooks, 1);
  assert.ok(brain.frustration > 0);
});

test('a slow, gentle approach is rewarded: she lets you pet her, with almost no dodging', () => {
  let dodges = 0;
  for (let seed = 1; seed <= 8; seed++) {
    const sim = play(seed, 60, true);
    assert.ok(sim.stats.strokes >= 2, `seed ${seed}: petted within a minute (${sim.stats.strokes} strokes)`);
    dodges += sim.stats.dodges;
  }
  assert.ok(dodges <= 8, `gentle approaches cause few dodges (${dodges} over 8 runs)`);
});

test('the same approach at full speed makes her dodge far more', () => {
  let slow = 0;
  let fast = 0;
  for (let seed = 1; seed <= 8; seed++) {
    slow += play(seed, 60, true).stats.dodges;
    fast += play(seed, 60, false).stats.dodges;
  }
  assert.ok(fast > slow * 2, `fast ${fast} vs slow ${slow}`);
});

test('resting on her without petting annoys her: she hisses and leaves', () => {
  const sim = new Sim(3);
  sim.teasing = true;
  let hissed = false;
  let warned = false;
  let rested = 0;
  for (let i = 0; i < 60 * 120 && !hissed; i++) {
    sim.step(sim.contact ? NO_INPUT : chaser(sim, i, true)); // approach gently, then just sit on her
    if (sim.contact) rested++;
    for (const e of sim.drainEvents()) {
      if (e.kind === 'warn') warned = true;
      if (e.kind === 'hiss') hissed = true;
    }
  }
  assert.ok(warned, 'she warned before leaving');
  assert.ok(hissed, `no hiss after resting ${(rested / 60).toFixed(1)} s on her`);
});

test('a hop is a smooth flight, not a teleport: no big jumps, and she ends where she lands', () => {
  const sim = new Sim(2);
  sim.teasing = true;
  let prev = { x: sim.cat.x, y: sim.cat.y };
  let maxStep = 0;
  let leaped = false;
  let landedAt: { x: number; y: number } | null = null;
  for (let i = 0; i < 60 * 12 && !landedAt; i++) {
    sim.step(NO_INPUT);
    maxStep = Math.max(maxStep, Math.hypot(sim.cat.x - prev.x, sim.cat.y - prev.y));
    prev = { x: sim.cat.x, y: sim.cat.y };
    for (const e of sim.drainEvents()) {
      if (e.kind === 'leap') leaped = true;
      if (e.kind === 'land') landedAt = { x: sim.cat.x, y: sim.cat.y };
    }
  }
  assert.ok(leaped && landedAt, 'she hopped');
  assert.ok(maxStep < 0.04, `largest single-step move ${maxStep.toFixed(3)} m`);
});
