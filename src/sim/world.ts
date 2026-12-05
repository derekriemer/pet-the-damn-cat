// The room: a few surfaces the cat can sit on, and where she is.
// Coordinates as in arm.ts: +x right, +y forward from the arm base, +z up (meters).

import type { Rng } from './rng.ts';

export type PerchId = 'rug' | 'ottoman' | 'shelf';
export type SurfaceId = 'ottoman' | 'shelf' | 'cat';

export interface Perch {
  id: PerchId;
  label: string;
  top: number; // height of the surface
  cx: number;
  cy: number;
  hx: number; // half extents
  hy: number;
}

// The rug is the floor everywhere; furniture sits on top of it.
export const PERCHES: Perch[] = [
  { id: 'rug', label: 'rug', top: 0, cx: 0, cy: 0.8, hx: 5, hy: 5 },
  { id: 'ottoman', label: 'ottoman', top: 0.3, cx: -0.55, cy: 0.65, hx: 0.25, hy: 0.2 },
  { id: 'shelf', label: 'shelf', top: 0.55, cx: 0.5, cy: 0.9, hx: 0.3, hy: 0.15 },
];

export const CAT_BACK = 0.22; // back height above her perch
export const CAT_RADIUS = 0.12; // petting footprint (a disc, for now)
export const FLOOR_CLEAR = 0.05; // palm clearance above a bare surface
export const CAT_CLEAR = 0.02; // palm clearance above the cat's back

export interface Cat {
  x: number;
  y: number;
  perch: PerchId;
  back: number; // z of her back
}

const inRect = (p: Perch, x: number, y: number, margin = 0): boolean =>
  Math.abs(x - p.cx) <= p.hx + margin && Math.abs(y - p.cy) <= p.hy + margin;

/** Highest surface under (x, y). */
export function perchAt(x: number, y: number): Perch {
  let best = PERCHES[0]!;
  for (const p of PERCHES) if (p.id !== 'rug' && inRect(p, x, y) && p.top > best.top) best = p;
  return best;
}

/** Lowest z the palm may reach at (x, y): rides over furniture and over the cat's back. */
export function minHandZ(x: number, y: number, cat: Cat): { z: number; surface: SurfaceId | 'floor' } {
  const perch = perchAt(x, y);
  let z = perch.top + FLOOR_CLEAR;
  let surface: SurfaceId | 'floor' = perch.id === 'rug' ? 'floor' : perch.id;
  if (Math.hypot(x - cat.x, y - cat.y) < CAT_RADIUS) {
    const catZ = cat.back + CAT_CLEAR;
    if (catZ > z) {
      z = catZ;
      surface = 'cat';
    }
  }
  return { z, surface };
}

function reachable(x: number, y: number): boolean {
  const r = Math.hypot(x, y);
  return r >= 0.5 && r <= 1.05 && Math.abs(Math.atan2(x, y)) <= 1.1;
}

/** Pick a spot she can be reached at, on a random perch. */
export function placeCat(rng: Rng): Cat {
  for (;;) {
    const u = rng();
    const perch = PERCHES[u < 0.4 ? 0 : u < 0.7 ? 1 : 2]!;
    let x: number;
    let y: number;
    if (perch.id === 'rug') {
      const r = 0.55 + rng() * 0.45;
      const yaw = (rng() * 2 - 1) * 1.0;
      x = r * Math.sin(yaw);
      y = r * Math.cos(yaw);
      // Stay off the furniture.
      if (PERCHES.some((p) => p.id !== 'rug' && inRect(p, x, y, 0.2))) continue;
    } else {
      x = perch.cx + (rng() * 2 - 1) * (perch.hx - CAT_RADIUS * 0.5);
      y = perch.cy + (rng() * 2 - 1) * (perch.hy - CAT_RADIUS * 0.3);
    }
    if (!reachable(x, y)) continue;
    return { x, y, perch: perch.id, back: perch.top + CAT_BACK };
  }
}

/** Like placeCat, but prefers a spot a short hop (minD..maxD meters) from the hand. */
export function placeCatNear(rng: Rng, hx: number, hy: number, minD: number, maxD: number): Cat {
  let best = placeCat(rng);
  let bestErr = Infinity;
  for (let i = 0; i < 60; i++) {
    const c = placeCat(rng);
    const d = Math.hypot(c.x - hx, c.y - hy);
    const err = d < minD ? minD - d : d > maxD ? d - maxD : 0;
    if (err < bestErr) {
      best = c;
      bestErr = err;
      if (err === 0) break;
    }
  }
  return best;
}

export interface Offsets {
  dyaw: number; // + = cat is further right than the hand (radians, as seen from the base)
  dr: number; // + = cat is farther out than the hand
  dz: number; // + = cat's back is higher than the hand
  dist: number; // straight-line distance, meters
}

export const TOLERANCE = { dyaw: 0.06, dr: 0.05, dz: 0.04 } as const;

export function describeOffsets(o: Offsets): string {
  const part = (v: number, tol: number, pos: string, neg: string): string =>
    Math.abs(v) <= tol ? 'lined up' : v > 0 ? pos : neg;
  return [
    `Swing: ${part(o.dyaw, TOLERANCE.dyaw, 'cat is to the right', 'cat is to the left')}.`,
    `Reach: ${part(o.dr, TOLERANCE.dr, 'cat is farther out', 'cat is nearer')}.`,
    `Height: ${part(o.dz, TOLERANCE.dz, 'cat is higher', 'cat is lower')}.`,
  ].join(' ');
}
