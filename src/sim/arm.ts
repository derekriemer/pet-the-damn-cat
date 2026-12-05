// Robotic arm model. Pure simulation: no DOM, no audio.
//
// Coordinates (meters): +x right, +y forward from the arm base, +z up.
// The base is the origin. Yaw 0 points along +y; positive yaw swings right.
//
// Five joints: base yaw, shoulder, elbow (together a planar 2-link arm that
// the player drives in cylindrical coordinates via IK), plus a fast wrist
// sweep a held rate control, wrist pitch a spring-centered servo.
//
// Positive joint velocity convention (used for audio direction chirps):
//   yaw + = swing right, shoulder + = raise, elbow + = extend,
//   sweep + = hand right, pitch + = tilt up.

export const GEOM = { zs: 0.7, L1: 0.7, L2: 0.7, Lh: 0.12, Ls: 0.5 } as const;

export const WORKSPACE = {
  rMin: 0.35,
  rMax: 1.2,
  zMin: 0.05,
  zMax: 0.9,
} as const;

export const JOINT_IDS = ['yaw', 'shoulder', 'elbow', 'sweep', 'pitch'] as const;
export type JointId = (typeof JOINT_IDS)[number];

export interface JointSpec {
  min: number;
  max: number;
  vMax: number; // rad/s
  aMax: number; // rad/s^2
}

export const SPECS: Record<JointId, JointSpec> = {
  yaw: { min: -1.75, max: 1.75, vMax: 1.2, aMax: 3.0 },
  shoulder: { min: -0.5, max: 2.2, vMax: 1.0, aMax: 2.2 },
  elbow: { min: -2.7, max: -0.05, vMax: 1.3, aMax: 3.0 },
  sweep: { min: -0.45, max: 0.45, vMax: 5, aMax: 30 },
  pitch: { min: -0.8, max: 0.8, vMax: 3, aMax: 20 },
};

// Full-stick hand speeds (before the fine gear).
export const SWEEP_RATE = 0.5; // rad/s at full deflection: about 0.25 m/s at the palm
export const CMD = { yaw: 0.9, reach: 0.6, height: 0.5, fineGear: 0.3 } as const;

export interface ArmInput {
  yaw: number; // -1..1, + = swing right
  reach: number; // -1..1, + = extend
  height: number; // -1..1, + = up
  sweep: number; // -1..1 wrist target, + = right
  pitch: number; // -1..1 wrist target, + = tilt up
  fine: boolean;
  centerWrist?: boolean; // hold: drive the wrist sweep back to straight
}

export const NO_INPUT: ArmInput = { yaw: 0, reach: 0, height: 0, sweep: 0, pitch: 0, fine: false };

export interface Joint {
  q: number;
  v: number;
  a: number;
  load: number; // 0..1 motor strain, drives audio
}

export type LimitAxis = 'yaw' | 'reach' | 'height';

export interface ArmEvent {
  kind: 'limit';
  axis: LimitAxis;
  dir: 1 | -1;
  strength: number; // 0..1
}

export interface HandState {
  x: number;
  y: number;
  z: number;
  r: number; // horizontal distance from base, along the arm
  yaw: number;
  speed: number; // m/s, lightly smoothed
  sweep: number;
  pitch: number;
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** Elbow-up 2-link IK. (r, z) is the palm center; the wrist sits Lh above it. */
export function ikPlanar(r: number, z: number): { q1: number; q2: number } {
  const { zs, L1, L2, Lh } = GEOM;
  const wz = z + Lh - zs;
  const d = Math.max(1e-6, Math.hypot(r, wz));
  const gamma = Math.acos(clamp((L1 * L1 + L2 * L2 - d * d) / (2 * L1 * L2), -1, 1));
  const alpha = Math.acos(clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1));
  return { q1: Math.atan2(wz, r) + alpha, q2: -(Math.PI - gamma) };
}

export function fkPlanar(q1: number, q2: number): { r: number; z: number; elbowR: number } {
  const { zs, L1, L2, Lh } = GEOM;
  return {
    r: L1 * Math.cos(q1) + L2 * Math.cos(q1 + q2),
    z: zs + L1 * Math.sin(q1) + L2 * Math.sin(q1 + q2) - Lh,
    elbowR: L1 * Math.cos(q1),
  };
}

export class Arm {
  joints: Record<JointId, Joint>;
  hand: HandState;
  /** How hard the player is currently pushing against a workspace limit, 0..1. */
  push = 0;
  events: ArmEvent[] = [];
  private pushing: Record<LimitAxis, boolean> = { yaw: false, reach: false, height: false };

  constructor() {
    const { q1, q2 } = ikPlanar(0.7, 0.4);
    const mk = (q: number): Joint => ({ q, v: 0, a: 0, load: 0 });
    this.joints = { yaw: mk(0), shoulder: mk(q1), elbow: mk(q2), sweep: mk(0), pitch: mk(0) };
    this.hand = { x: 0, y: 0, z: 0, r: 0, yaw: 0, speed: 0, sweep: 0, pitch: 0 };
    this.updateHand(1);
    this.hand.speed = 0;
    this.updateLoads();
  }

  /** @param minZ lowest allowed palm height here (furniture and the cat raise it) */
  step(input: ArmInput, dt: number, minZ: number = WORKSPACE.zMin): void {
    const j = this.joints;
    const gear = input.fine ? CMD.fineGear : 1;
    const cmdYaw = clamp(input.yaw, -1, 1);
    const cmdReach = clamp(input.reach, -1, 1);
    const cmdHeight = clamp(input.height, -1, 1);

    const here = fkPlanar(j.shoulder.q, j.elbow.q);

    // Workspace walls are enforced as a deceleration profile (allowed speed
    // sqrt(2*a*gap)) so the joints can really stop in time: no chatter against
    // the wall, and the hand never dips below the floor.
    const vReach = this.approach(here.r, cmdReach * CMD.reach * gear, WORKSPACE.rMin, WORKSPACE.rMax, 0.7);
    const vHeight = this.approach(here.z, cmdHeight * CMD.height * gear, minZ, WORKSPACE.zMax, 0.7);
    const vYaw = this.approach(j.yaw.q, cmdYaw * CMD.yaw * gear, SPECS.yaw.min, SPECS.yaw.max, 1.8);

    // Note (edge-triggered) when the player is pushing into a wall.
    this.push = Math.max(
      this.wallPush('reach', here.r, cmdReach, WORKSPACE.rMin, WORKSPACE.rMax, 0.04),
      this.wallPush('height', here.z, cmdHeight, WORKSPACE.zMin, WORKSPACE.zMax, 0.04),
      this.wallPush('yaw', j.yaw.q, cmdYaw, SPECS.yaw.min, SPECS.yaw.max, 0.08),
    );

    // Resolved-rate control: aim a little ahead, then respect joint speed limits.
    const tr = here.r + vReach * dt;
    const tz = here.z + vHeight * dt;
    const ty = j.yaw.q + vYaw * dt;
    const { q1, q2 } = ikPlanar(tr, tz);
    const want = {
      yaw: (ty - j.yaw.q) / dt,
      shoulder: (q1 - j.shoulder.q) / dt,
      elbow: (q2 - j.elbow.q) / dt,
    };
    let scale = 1;
    for (const id of ['yaw', 'shoulder', 'elbow'] as const) {
      const m = Math.abs(want[id]);
      if (m > SPECS[id].vMax) scale = Math.min(scale, SPECS[id].vMax / m);
    }
    this.drive('yaw', want.yaw * scale, dt);
    this.drive('shoulder', want.shoulder * scale, dt);
    this.drive('elbow', want.elbow * scale, dt);

    // Wrist pitch: a spring-centered position servo (the palm is flat unless you tilt it).
    // The sweep is a rate control (slow enough to stroke with) that HOLDS where you leave it.
    const sw = SPECS.sweep;
    const swRate = input.centerWrist
      ? clamp(-this.joints.sweep.q * 8, -SWEEP_RATE, SWEEP_RATE)
      : clamp(input.sweep, -1, 1) * SWEEP_RATE; // the wrist has one gentle speed, whatever the gear
    this.drive('sweep', this.approach(this.joints.sweep.q, swRate, sw.min, sw.max, sw.aMax * 0.5), dt);
    this.drive('pitch', this.servo('pitch', clamp(input.pitch, -1, 1) * SPECS.pitch.max), dt);

    this.updateLoads();
    this.updateHand(dt);
  }

  /** Limit a commanded axis velocity so the axis can still stop before [lo, hi]. */
  private approach(cur: number, v: number, lo: number, hi: number, aStop: number): number {
    const back = 8; // spring-back rate (1/s) when already outside the bounds
    if (v > 0) {
      const gap = hi - cur;
      return Math.min(v, gap > 0 ? Math.sqrt(2 * aStop * gap) : back * gap);
    }
    if (v < 0) {
      const gap = cur - lo;
      return Math.max(v, gap > 0 ? -Math.sqrt(2 * aStop * gap) : -back * gap);
    }
    if (cur > hi) return back * (hi - cur);
    if (cur < lo) return back * (lo - cur);
    return 0;
  }

  /** Push strength (0..1) against a wall; emits one event per push. */
  private wallPush(axis: LimitAxis, cur: number, cmd: number, lo: number, hi: number, margin: number): number {
    let dir: 1 | -1 | 0 = 0;
    if (cmd > 0.05 && hi - cur < margin) dir = 1;
    else if (cmd < -0.05 && cur - lo < margin) dir = -1;
    const strength = dir === 0 ? 0 : Math.abs(cmd);
    if (strength > 0.3 && !this.pushing[axis]) {
      this.pushing[axis] = true;
      this.events.push({ kind: 'limit', axis, dir: dir as 1 | -1, strength });
    } else if (strength < 0.1) {
      this.pushing[axis] = false;
    }
    return strength;
  }

  private servo(id: JointId, target: number): number {
    const sp = SPECS[id];
    const err = target - this.joints[id].q;
    const mag = Math.abs(err);
    const v = Math.min(sp.vMax, 14 * mag, Math.sqrt(2 * sp.aMax * 0.7 * mag));
    return Math.sign(err) * v;
  }

  private drive(id: JointId, vDes: number, dt: number): void {
    const sp = SPECS[id];
    const jt = this.joints[id];
    const dvMax = sp.aMax * dt;
    const vNew = jt.v + clamp(vDes - jt.v, -dvMax, dvMax);
    jt.a = (vNew - jt.v) / dt;
    jt.v = vNew;
    let q = jt.q + jt.v * dt;
    if (q < sp.min || q > sp.max) {
      const dir: 1 | -1 = q > sp.max ? 1 : -1;
      q = clamp(q, sp.min, sp.max);
      const strength = Math.abs(jt.v) / sp.vMax;
      if (strength > 0.15) {
        const axis: LimitAxis | null =
          id === 'yaw' ? 'yaw' : id === 'shoulder' ? 'height' : id === 'elbow' ? 'reach' : null;
        if (axis) this.events.push({ kind: 'limit', axis, dir, strength });
      }
      jt.v = 0;
    }
    jt.q = q;
  }

  private updateLoads(): void {
    const j = this.joints;
    const { L1, L2 } = GEOM;
    const c1 = Math.cos(j.shoulder.q);
    const c12 = Math.cos(j.shoulder.q + j.elbow.q);
    // Gravity moments about each joint (arbitrary masses), normalized to 0..1.
    const shoulderMoment = 3 * (L1 / 2) * c1 + 2 * (L1 * c1 + (L2 / 2) * c12) + 0.8 * (L1 * c1 + L2 * c12);
    const elbowMoment = 2 * (L2 / 2) * c12 + 0.8 * L2 * c12;
    const grav: Record<JointId, number> = {
      yaw: 0,
      shoulder: Math.abs(shoulderMoment) / 4.27,
      elbow: Math.abs(elbowMoment) / 1.26,
      sweep: 0,
      pitch: 0,
    };
    for (const id of JOINT_IDS) {
      j[id].load = clamp(0.7 * (Math.abs(j[id].a) / SPECS[id].aMax) + 0.5 * grav[id], 0, 1);
    }
  }

  private updateHand(dt: number): void {
    const j = this.joints;
    const { r, z } = fkPlanar(j.shoulder.q, j.elbow.q);
    const yaw = j.yaw.q;
    const lateral = GEOM.Ls * Math.sin(j.sweep.q);
    const x = r * Math.sin(yaw) + lateral * Math.cos(yaw);
    const y = r * Math.cos(yaw) - lateral * Math.sin(yaw);
    const h = this.hand;
    const inst = Math.hypot(x - h.x, y - h.y, z - h.z) / dt;
    h.speed = h.speed + (inst - h.speed) * 0.3;
    h.x = x;
    h.y = y;
    h.z = z;
    h.r = r;
    h.yaw = yaw;
    h.sweep = j.sweep.q;
    h.pitch = j.pitch.q;
  }
}

/** Where the hand is along each axis, as a step 0..7 (0 = at the low limit, 7 = at the high limit). */
export function positionSteps(arm: Arm): { yaw: number; reach: number; height: number } {
  const q = (v: number, lo: number, hi: number): number =>
    Math.max(0, Math.min(7, Math.round(((v - lo) / (hi - lo)) * 7)));
  return {
    yaw: q(arm.joints.yaw.q, SPECS.yaw.min, SPECS.yaw.max),
    reach: q(arm.hand.r, WORKSPACE.rMin, WORKSPACE.rMax),
    height: q(arm.hand.z, WORKSPACE.zMin, WORKSPACE.zMax),
  };
}
