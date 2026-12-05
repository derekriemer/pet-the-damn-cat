import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Sim, DT } from '../src/sim/sim.ts';
import { fkPlanar, ikPlanar, JOINT_IDS, NO_INPUT, positionSteps, SPECS, WORKSPACE } from '../src/sim/arm.ts';
import type { ArmInput } from '../src/sim/arm.ts';

const input = (p: Partial<ArmInput>): ArmInput => ({ ...NO_INPUT, ...p });

test('IK round-trips and stays inside joint limits across the whole workspace', () => {
  for (let r = WORKSPACE.rMin; r <= WORKSPACE.rMax + 1e-9; r += 0.05) {
    for (let z = WORKSPACE.zMin; z <= WORKSPACE.zMax + 1e-9; z += 0.05) {
      const { q1, q2 } = ikPlanar(r, z);
      const back = fkPlanar(q1, q2);
      assert.ok(Math.abs(back.r - r) < 1e-9 && Math.abs(back.z - z) < 1e-9, `fk(ik(${r},${z}))`);
      assert.ok(q1 >= SPECS.shoulder.min && q1 <= SPECS.shoulder.max, `shoulder at ${r},${z}: ${q1}`);
      assert.ok(q2 >= SPECS.elbow.min && q2 <= SPECS.elbow.max, `elbow at ${r},${z}: ${q2}`);
    }
  }
});

test('arm has inertia: no instant speed, no teleporting', () => {
  const sim = new Sim();
  for (let i = 0; i < 3; i++) sim.step(input({ reach: 1 }));
  const elbow = sim.arm.joints.elbow;
  assert.ok(elbow.v > 0, 'elbow should be moving');
  assert.ok(elbow.v <= SPECS.elbow.aMax * 3 * DT + 1e-9, `elbow accel-limited, v=${elbow.v}`);
});

test('pushing into the workspace edge stops at the edge and raises a limit event', () => {
  const sim = new Sim();
  for (let i = 0; i < 60 * 8; i++) sim.step(input({ reach: 1 }));
  assert.ok(sim.arm.hand.r <= WORKSPACE.rMax + 0.03, `r=${sim.arm.hand.r}`);
  assert.ok(sim.arm.hand.r >= WORKSPACE.rMax - 0.03, `r=${sim.arm.hand.r}`);
  const events = sim.drainEvents();
  assert.equal(events.filter((e) => e.kind === 'limit' && e.axis === 'reach').length, 1, 'one edge-triggered event, not one per tick');
  assert.ok(sim.arm.push > 0.9, 'still pushing');
  for (let i = 0; i < 120; i++) sim.step(NO_INPUT);
  assert.ok(sim.arm.hand.speed < 1e-3, 'settles when released');
});

test('releasing the sticks leaves the arm where it is (no drift)', () => {
  const sim = new Sim();
  for (let i = 0; i < 90; i++) sim.step(input({ yaw: 0.6, height: -0.5 }));
  for (let i = 0; i < 120; i++) sim.step(NO_INPUT);
  const before = { ...sim.arm.hand };
  for (let i = 0; i < 120; i++) sim.step(NO_INPUT);
  const h = sim.arm.hand;
  assert.ok(Math.hypot(h.x - before.x, h.y - before.y, h.z - before.z) < 1e-4);
});

test('wrist sweep is slow, stays where you leave it, and stops at its limit', () => {
  const sim = new Sim();
  for (let i = 0; i < 30; i++) sim.step(input({ sweep: 1 }));
  const q = sim.arm.joints.sweep.q;
  assert.ok(q > 0.15 && q < 0.27, `after 0.5 s at full deflection: ${q}`);
  for (let i = 0; i < 120; i++) sim.step(NO_INPUT);
  assert.ok(Math.abs(sim.arm.joints.sweep.q - q) < 0.02, 'held, no spring-back');
  for (let i = 0; i < 300; i++) sim.step(input({ sweep: 1 }));
  assert.ok(sim.arm.joints.sweep.q <= 0.45 + 1e-9);
});

function scripted(tick: number): ArmInput {
  const t = tick * DT;
  return {
    yaw: Math.sin(t * 1.3),
    reach: Math.sin(t * 0.7 + 1),
    height: Math.sin(t * 0.9 + 2),
    sweep: Math.sin(t * 5),
    pitch: Math.cos(t * 2),
    fine: Math.sin(t * 0.3) > 0.5,
  };
}

test('deterministic and within physical bounds under chaotic input', () => {
  const a = new Sim();
  const b = new Sim();
  let px = a.arm.hand.x;
  let py = a.arm.hand.y;
  let pz = a.arm.hand.z;
  for (let i = 0; i < 60 * 30; i++) {
    a.step(scripted(i));
    b.step(scripted(i));
    for (const id of JOINT_IDS) {
      const jt = a.arm.joints[id];
      assert.ok(Math.abs(jt.v) <= SPECS[id].vMax + 1e-9, `${id} speed ${jt.v}`);
      assert.ok(jt.q >= SPECS[id].min - 1e-9 && jt.q <= SPECS[id].max + 1e-9, `${id} range ${jt.q}`);
    }
    const h = a.arm.hand;
    assert.ok(Math.hypot(h.x - px, h.y - py, h.z - pz) < 0.1, 'no teleport');
    assert.ok(h.z >= 0, `hand must never go below the floor, z=${h.z}`);
    px = h.x;
    py = h.y;
    pz = h.z;
  }
  assert.deepEqual(a.arm.joints, b.arm.joints);
  assert.deepEqual(a.stats, b.stats);
});

test('position steps span 0..7 and hit the ends at the limits', () => {
  const sim = new Sim();
  const mid = positionSteps(sim.arm);
  for (const v of Object.values(mid)) assert.ok(v >= 0 && v <= 7);
  for (let i = 0; i < 60 * 12; i++) sim.step(input({ yaw: 1, reach: 1, height: 1 }));
  const hi = positionSteps(sim.arm);
  assert.deepEqual(hi, { yaw: 7, reach: 7, height: 7 });
  for (let i = 0; i < 60 * 25; i++) sim.step(input({ yaw: -1, reach: -1, height: -1 }));
  const lo = positionSteps(sim.arm);
  assert.deepEqual(lo, { yaw: 0, reach: 0, height: 0 });
});

// ---- world and cat ---------------------------------------------------------

import { CAT_BACK, CAT_CLEAR, FLOOR_CLEAR, PERCHES, placeCat } from '../src/sim/world.ts';
import { mulberry32 } from '../src/sim/rng.ts';
import type { SimEvent } from '../src/sim/sim.ts';

/** Drive the hand to (yaw, r) with proportional control, then press down. */
function goTo(sim: Sim, yaw: number, r: number, ticks = 900): SimEvent[] {
  const events: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) {
    const a = sim.arm;
    sim.step(
      input({
        yaw: Math.max(-1, Math.min(1, (yaw - a.joints.yaw.q) * 4)),
        reach: Math.max(-1, Math.min(1, (r - a.hand.r) * 4)),
        height: i > 300 ? -1 : 0,
      }),
    );
    events.push(...sim.drainEvents());
  }
  return events;
}

test('the cat is always placed where the arm can reach, and placement is seeded', () => {
  const rng = mulberry32(42);
  for (let i = 0; i < 300; i++) {
    const c = placeCat(rng);
    const r = Math.hypot(c.x, c.y);
    assert.ok(r >= 0.5 && r <= 1.05, `r=${r}`);
    assert.ok(Math.abs(Math.atan2(c.x, c.y)) <= 1.1);
    assert.ok(c.back + CAT_CLEAR <= WORKSPACE.zMax, 'cat back within hand height range');
  }
  const a = new Sim(7).cat;
  const b = new Sim(7).cat;
  assert.deepEqual(a, b);
});

test('the hand rides on the ottoman instead of passing through it', () => {
  const sim = new Sim(1);
  sim.cat = { x: 0.6, y: 0.7, perch: 'rug', back: CAT_BACK }; // keep her out of the way
  const ott = PERCHES.find((p) => p.id === 'ottoman')!;
  const events = goTo(sim, Math.atan2(ott.cx, ott.cy), Math.hypot(ott.cx, ott.cy));
  const expected = ott.top + FLOOR_CLEAR;
  assert.ok(Math.abs(sim.arm.hand.z - expected) < 0.02, `z=${sim.arm.hand.z}, expected ${expected}`);
  assert.equal(events.filter((e) => e.kind === 'touch' && e.surface === 'ottoman').length, 1, 'one landing sound');
});

test('the hand rests on the cat\'s back and never presses into her', () => {
  const sim = new Sim(1);
  sim.cat = { x: 0, y: 0.8, perch: 'rug', back: CAT_BACK };
  const events = goTo(sim, 0, 0.8);
  const rest = CAT_BACK + CAT_CLEAR;
  assert.ok(sim.arm.hand.z >= rest - 0.015, `z=${sim.arm.hand.z} must stay above ${rest}`);
  assert.ok(sim.arm.hand.z <= rest + 0.02, `z=${sim.arm.hand.z}`);
  assert.equal(events.filter((e) => e.kind === 'touch' && e.surface === 'cat').length, 1);
  const o = sim.catOffsets();
  assert.ok(Math.abs(o.dz) < 0.04 && Math.abs(o.dr) < 0.05 && Math.abs(o.dyaw) < 0.06, 'lined up on every axis');
});

test('the cat is never silent for more than 3 seconds', () => {
  const sim = new Sim(3);
  let lastVoice = 0;
  let maxGap = 0;
  for (let i = 0; i < 60 * 120; i++) {
    sim.step(NO_INPUT);
    for (const e of sim.drainEvents()) {
      if (e.kind === 'meow' || e.kind === 'mrrp' || e.kind === 'bell') {
        maxGap = Math.max(maxGap, sim.time - lastVoice);
        lastVoice = sim.time;
      }
    }
  }
  assert.ok(maxGap > 0 && maxGap <= 3, `longest silence ${maxGap.toFixed(2)}s`);
});

test('offsets follow the "rising = more" rule', () => {
  const sim = new Sim(1);
  sim.cat = { x: 0.5, y: 0.8, perch: 'rug', back: CAT_BACK }; // right of and farther than the hand
  const o = sim.catOffsets();
  assert.ok(o.dyaw > 0, 'cat is to the right: positive');
  assert.ok(o.dr > 0, 'cat is farther out: positive');
  assert.ok(o.dz < 0, 'cat back is lower than the starting hand: negative');
  sim.cat = { x: -0.3, y: 0.4, perch: 'rug', back: CAT_BACK };
  const o2 = sim.catOffsets();
  assert.ok(o2.dyaw < 0 && o2.dr < 0, 'left and nearer: negative');
});

test('same seed and input give the same cat chatter', () => {
  const run = (): string => {
    const sim = new Sim(11);
    const out: string[] = [];
    for (let i = 0; i < 60 * 30; i++) {
      sim.step(scripted(i));
      for (const e of sim.drainEvents()) out.push(`${i}:${e.kind}`);
    }
    return out.join(',');
  };
  assert.equal(run(), run());
});

test('alignment clicks: one per axis as it lines up, then a single lock; none for a new position', () => {
  const sim = new Sim(1);
  sim.cat = { x: 0, y: 0.8, perch: 'rug', back: CAT_BACK }; // already in line in swing (yaw 0)
  const events = goTo(sim, 0, 0.8);
  const count = (f: (e: SimEvent) => boolean): number => events.filter(f).length;
  assert.equal(count((e) => e.kind === 'align' && e.axis === 'reach'), 1, 'reach clicks once');
  assert.equal(count((e) => e.kind === 'align' && e.axis === 'height'), 1, 'height clicks once');
  assert.ok(count((e) => e.kind === 'align' && e.axis === 'yaw') <= 1, 'swing was aligned from the start');
  assert.equal(count((e) => e.kind === 'lock'), 1, 'one lock when the last axis lines up');

  // Relocating must not click for wherever she lands.
  sim.relocateCat();
  const after: SimEvent[] = [];
  sim.step(NO_INPUT);
  after.push(...sim.drainEvents());
  assert.equal(after.filter((e) => e.kind === 'align' || e.kind === 'lock').length, 0);
});

test('hovering at the edge of alignment does not chatter', () => {
  const sim = new Sim(1);
  sim.cat = { x: 0, y: 0.8, perch: 'rug', back: CAT_BACK };
  let aligns = 0;
  // Wobble the swing back and forth across the tolerance edge for 10 seconds.
  for (let i = 0; i < 60 * 10; i++) {
    sim.step(input({ yaw: Math.sin(i * 0.15) * 0.12 }));
    for (const e of sim.drainEvents()) if (e.kind === 'align' && e.axis === 'yaw') aligns++;
  }
  assert.ok(aligns <= 12, `${aligns} swing clicks in 10 s of wobbling; hysteresis should keep this modest`);
});

test('holding the center-wrist control straightens the wrist and stops there', () => {
  const sim = new Sim();
  for (let i = 0; i < 40; i++) sim.step(input({ sweep: 1 }));
  assert.ok(sim.arm.joints.sweep.q > 0.15);
  for (let i = 0; i < 120; i++) sim.step({ ...NO_INPUT, centerWrist: true });
  assert.ok(Math.abs(sim.arm.joints.sweep.q) < 0.005, `wrist ${sim.arm.joints.sweep.q}`);
});
