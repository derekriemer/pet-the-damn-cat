import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Sim } from '../src/sim/sim.ts';
import { NO_INPUT } from '../src/sim/arm.ts';
import type { ArmInput } from '../src/sim/arm.ts';

// Drive the hand onto the cat using the real controls, then stroke.
function settle(sim: Sim): void {
  for (let i = 0; i < 60 * 40; i++) {
    const o = sim.catOffsets();
    const yaw = Math.abs(o.dyaw) > 0.01 ? Math.sign(o.dyaw) : 0;
    const reach = Math.abs(o.dr) > 0.01 ? Math.sign(o.dr) : 0;
    const height = o.dz > 0.02 ? 1 : o.dz < -0.02 ? -1 : 0;
    sim.step({ ...NO_INPUT, yaw: yaw * 0.3, reach: reach * 0.3, height, fine: true });
    if (sim.contact && !yaw && !reach) break;
  }
  for (let i = 0; i < 60; i++) sim.step(NO_INPUT);
}

function stroke(sim: Sim, input: ArmInput, seconds: number): void {
  for (let i = 0; i < seconds * 60; i++) sim.step(input);
}

test('slow strokes on her back count and build the purr; resting still does not', () => {
  const sim = new Sim(3);
  settle(sim);
  assert.ok(sim.contact, 'hand rests on the cat');
  const base = sim.stats.strokes;
  stroke(sim, NO_INPUT, 2);
  assert.equal(sim.stats.strokes, base, 'holding still is not petting');
  assert.equal(sim.purr, 0);
  for (let k = 0; k < 4; k++) {
    stroke(sim, { ...NO_INPUT, yaw: k % 2 ? -1 : 1, fine: true }, 0.7);
  }
  assert.ok(sim.stats.strokes >= 3, `strokes counted: ${sim.stats.strokes}`);
  assert.ok(sim.purr > 0.3, `purr built: ${sim.purr}`);
});

test('fast swiping does not count, and the purr fades after you stop', () => {
  const sim = new Sim(3);
  settle(sim);
  const base = sim.stats.strokes;
  for (let k = 0; k < 4; k++) stroke(sim, { ...NO_INPUT, yaw: k % 2 ? -1 : 1 }, 0.5); // full speed
  assert.equal(sim.stats.strokes, base, 'full-speed swing is too rough to count');
  settle(sim); // the swipes carried her hand off her; come back
  for (let k = 0; k < 4; k++) stroke(sim, { ...NO_INPUT, yaw: k % 2 ? -1 : 1, fine: true }, 0.7);
  const peak = sim.purr;
  assert.ok(peak > 0.3);
  stroke(sim, { ...NO_INPUT, height: 1 }, 2);
  assert.ok(sim.purr < peak * 0.5, 'purr dies down once the hand lifts away');
});

test('a tilted palm does not count as petting', () => {
  const sim = new Sim(3);
  settle(sim);
  stroke(sim, { ...NO_INPUT, pitch: 1 }, 0.6); // tilt first
  const base = sim.stats.strokes;
  for (let k = 0; k < 4; k++) stroke(sim, { ...NO_INPUT, pitch: 1, yaw: k % 2 ? -1 : 1, fine: true }, 0.7);
  assert.equal(sim.stats.strokes, base);
});

test('the wrist alone can stroke her', () => {
  const sim = new Sim(3);
  settle(sim);
  const base = sim.stats.strokes;
  for (let k = 0; k < 4; k++) stroke(sim, { ...NO_INPUT, sweep: k % 2 ? -1 : 1 }, 0.6);
  assert.ok(sim.stats.strokes - base >= 3, `strokes from wrist: ${sim.stats.strokes - base}`);
});
