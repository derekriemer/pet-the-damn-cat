// Pure geometry for placing the cat's voice relative to the hand (no Web Audio here, so it
// is unit-testable). Sim frame: x right, y forward from the arm base, z up (meters).

export interface Pose {
  hx: number; // hand
  hy: number;
  hz: number;
  yaw: number; // direction the arm points
  cx: number; // cat's voice
  cy: number;
  cz: number;
}

const FAR = 0.35; // beyond this horizontal distance the cat is placed exactly where she is
const NEAR = 0.1; // within this she is placed straight ahead (centered)
const AHEAD = 0.3; // virtual forward distance when close: pan angle ~ lateral offset / 0.3 m, no dead zone

const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * Where to put the panner. Web Audio's HRTF uses only the DIRECTION to the source, so when the hand
 * is nearly on top of the cat a 3 cm sideways offset becomes a large pan angle, and she sounds
 * wildly left or right. So as the hand gets close, push her forward to a fixed virtual distance: the pan
 * angle then grows smoothly with the real sideways offset (dead center only when truly lined up).
 * Far away, nothing changes.
 */
export function virtualSource(p: Pose): { x: number; y: number; z: number; lat: number; fwd: number } {
  const dx = p.cx - p.hx;
  const dy = p.cy - p.hy;
  const sin = Math.sin(p.yaw);
  const cos = Math.cos(p.yaw);
  const lat = dx * cos - dy * sin; // + = to the hand's right
  const fwd = dx * sin + dy * cos; // + = ahead of the hand
  const w = 1 - smoothstep(NEAR, FAR, Math.hypot(lat, fwd)); // 1 = on her, 0 = away from her
  const lat2 = lat; // sideways offset is kept, so being off-center is always audible
  const fwd2 = fwd * (1 - w) + AHEAD * w;
  return {
    x: p.hx + lat2 * cos + fwd2 * sin,
    y: p.hy - lat2 * sin + fwd2 * cos,
    z: p.cz,
    lat: lat2,
    fwd: fwd2,
  };
}
