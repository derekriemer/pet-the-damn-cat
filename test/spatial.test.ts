import { test } from 'node:test';
import assert from 'node:assert/strict';
import { virtualSource } from '../src/audio/spatial.ts';
import type { Pose } from '../src/audio/spatial.ts';

const pose = (over: Partial<Pose>): Pose => ({ hx: 0, hy: 0.8, hz: 0.3, yaw: 0, cx: 0, cy: 0.8, cz: 0.25, ...over });

test('close in, pan follows the real sideways offset: centered only when lined up, no dead zone', () => {
  assert.ok(Math.abs(virtualSource(pose({ cx: 0 })).lat) < 1e-9, 'lined up is dead center');
  let prev = 0;
  for (const dx of [0.01, 0.02, 0.04, 0.06, 0.1]) {
    const v = virtualSource(pose({ cx: dx }));
    const az = Math.atan2(v.lat, v.fwd);
    assert.ok(az > prev, `offset ${dx} must pan further than the smaller one`);
    prev = az;
  }
  assert.ok(Math.atan2(0.03, virtualSource(pose({ cx: 0.03 })).fwd) > 0.05, '3 cm off is clearly audible');
  const l = virtualSource(pose({ cx: -0.05 }));
  const r = virtualSource(pose({ cx: 0.05 }));
  assert.ok(Math.abs(l.lat + r.lat) < 1e-9 && l.fwd === r.fwd, 'symmetric');
});

test('a cat well off to the side still pans to that side, left and right alike', () => {
  const right = virtualSource(pose({ cx: 0.5 }));
  const left = virtualSource(pose({ cx: -0.5 }));
  assert.ok(Math.abs(right.lat - 0.5) < 1e-9 && Math.abs(left.lat + 0.5) < 1e-9, 'unchanged beyond 35 cm');
  assert.ok(right.x > 0 && left.x < 0);
});

test('the pan fades in smoothly between "on her" and "beside her"', () => {
  let prev = 0;
  for (let d = 0; d <= 0.5; d += 0.01) {
    const lat = virtualSource(pose({ cx: d })).lat;
    assert.ok(lat >= prev - 1e-9, `lateral never decreases as she moves right (d=${d})`);
    assert.ok(lat - prev < 0.06, `no jump (d=${d}, step ${lat - prev})`);
    prev = lat;
  }
});

test('works when the arm is swung to one side', () => {
  const yaw = 0.8;
  // Cat 5 cm to the hand's right while the arm points along yaw.
  const hx = 0.7 * Math.sin(yaw);
  const hy = 0.7 * Math.cos(yaw);
  const v = virtualSource({ hx, hy, hz: 0.3, yaw, cx: hx + 0.05 * Math.cos(yaw), cy: hy - 0.05 * Math.sin(yaw), cz: 0.25 });
  assert.ok(Math.abs(v.lat - 0.05) < 1e-9, 'offset kept along the swung arm axis');
  const far = virtualSource({ hx, hy, hz: 0.3, yaw, cx: hx + 0.6 * Math.cos(yaw), cy: hy - 0.6 * Math.sin(yaw), cz: 0.25 });
  assert.ok(Math.abs(far.lat - 0.6) < 1e-9, 'a cat to the right of the swung arm is still to its right');
});
