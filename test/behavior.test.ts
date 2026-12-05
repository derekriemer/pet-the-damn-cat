import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Sim } from '../src/sim/sim.ts';
import { NO_INPUT } from '../src/sim/arm.ts';
import type { ArmInput } from '../src/sim/arm.ts';
import { CatBrain } from '../src/sim/behavior.ts';
import { mulberry32 } from '../src/sim/rng.ts';
import type { BrainWorld } from '../src/sim/behavior.ts';

/** A patient player: homes in on her gently, lowers the hand, and strokes with the wrist when on her. */
function chaser(sim: Sim, k: number): ArmInput {
  const o = sim.catOffsets();
  const yaw = Math.abs(o.dyaw) > 0.01 ? Math.sign(o.dyaw) : 0;
  const reach = Math.abs(o.dr) > 0.01 ? Math.sign(o.dr) : 0;
  const height = o.dz > 0.02 ? 1 : o.dz < -0.02 ? -1 : 0;
  if (sim.contact) return { ...NO_INPUT, sweep: Math.floor(k / 36) % 2 ? -1 : 1 };
  return { ...NO_INPUT, yaw: yaw * 0.5, reach: reach * 0.5, height, fine: true };
}

function play(seed: number, seconds: number): Sim {
  const sim = new Sim(seed);
  sim.teasing = true;
  for (let i = 0; i < seconds * 60; i++) {
    sim.step(chaser(sim, i));
    sim.drainEvents();
  }
  return sim;
}

test('she dodges a chasing player, and mercy eventually lets them pet her', () => {
  for (const seed of [1, 2, 3, 4]) {
    const sim = play(seed, 240);
    assert.ok(sim.stats.dodges >= 1, `seed ${seed}: she teased (${sim.stats.dodges} dodges)`);
    assert.ok(sim.stats.strokes >= 2, `seed ${seed}: eventually petted (${sim.stats.strokes} strokes)`);
  }
});

test('it is not trivial: a fresh chase gets dodged before any petting', () => {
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
  const w: BrainWorld = {
    time: 0, rng: mulberry32(1), handSpeed: 0.8, dist: 0.05, contact: true, rough: true, strokes: 0,
    hop: () => {
      hops++;
      w.contact = false; // she is gone from under the hand
      w.dist = 1;
    },
    say: () => {},
  };
  for (let i = 0; i < 60; i++) {
    w.time += 1 / 60;
    brain.update(w, 1 / 60);
  }
  assert.equal(hops, 1);
  assert.equal(brain.spooks, 1);
  assert.ok(brain.frustration > 0);
});
