// Fixed-step simulation wrapper. Knows nothing about audio or the DOM.

import { Arm, WORKSPACE } from './arm.ts';
import type { ArmEvent, ArmInput, LimitAxis } from './arm.ts';
import { mulberry32 } from './rng.ts';
import type { Rng } from './rng.ts';
import { CAT_BACK, CAT_CLEAR, TOLERANCE, minHandZ, placeCat, placeCatNear } from './world.ts';
import { CatBrain } from './behavior.ts';
import type { Cat, Offsets, PerchId, SurfaceId } from './world.ts';

export const DT = 1 / 60;

export type CatEvent =
  | { kind: 'meow' | 'mrrp' | 'bell' | 'hiss' | 'warn' }
  | { kind: 'land'; perch: PerchId }
  | { kind: 'touch'; surface: SurfaceId; strength: number }
  | { kind: 'align'; axis: LimitAxis } // one axis just lined up with the cat
  | { kind: 'lock' } // all three just lined up
  | { kind: 'leap' } // she starts a hop: the bell jingles while she is in the air
  | { kind: 'stroke' }; // one good petting stroke completed
export type SimEvent = ArmEvent | CatEvent;

export interface SessionStats {
  limitHits: number;
  distance: number; // meters traveled by the hand
  maxSpeed: number; // m/s
  strokes: number;
  dodges: number;
  pets: number; // pets she allowed and enjoyed
}

// Petting: palm resting on her back, roughly flat, moving along her spine (sideways to the player)
// at a gentle speed. Each STROKE_LEN of such motion is one stroke; about two strokes in three
// seconds make her purr fully.
export const HOP_TIME = 0.35; // seconds in the air
export const PETTING = { minSpeed: 0.05, maxSpeed: 0.4, strokeLen: 0.08, maxPitch: 0.61, window: 3, full: 2 } as const;

export class Sim {
  arm = new Arm();
  tick = 0;
  time = 0;
  stats: SessionStats = { limitHits: 0, distance: 0, maxSpeed: 0, strokes: 0, dodges: 0, pets: 0 };
  cat: Cat;
  private rng: Rng;
  private catEvents: CatEvent[] = [];
  private nextIdle: number;
  private touching = '';
  private aligned = { yaw: false, reach: false, height: false };
  private alignReady = false;
  /** 0..1: how much she is enjoying being petted (smoothed; lingers after you stop). */
  purr = 0;
  /** True while the palm rests on her back. */
  contact = false;
  private strokeLen = 0;
  private strokeDir = 0;
  private strokeTimes: number[] = [];
  private lateralV = 0;
  private lastDist = 0;
  private closing = 0;
  /** When true she teases, dodges, relocates and gets bored (free play). When false she sits and chatters. */
  teasing = false;
  brain = new CatBrain();
  private pendingHop: { start: number; at: number; from: Cat; to: Cat; then: CatEvent[] } | null = null;

  constructor(seed = 1) {
    this.rng = mulberry32(seed);
    this.cat = placeCat(this.rng);
    this.nextIdle = 0.8;
  }

  step(input: ArmInput): void {
    this.fly();
    const h = this.arm.hand;
    const px = h.x;
    const py = h.y;
    const pz = h.z;
    const floor = minHandZ(h.x, h.y, this.cat);
    const before = this.arm.events.length;
    this.arm.step(input, DT, Math.max(WORKSPACE.zMin, floor.z));
    this.tick++;
    this.time += DT;
    this.stats.distance += Math.hypot(h.x - px, h.y - py, h.z - pz);
    this.stats.maxSpeed = Math.max(this.stats.maxSpeed, h.speed);
    this.stats.limitHits += this.arm.events.length - before;

    // Landing on a surface (furniture or the cat) makes a sound; the bare floor does not.
    const resting = floor.surface !== 'floor' && h.z - floor.z < 0.012;
    const key = resting ? floor.surface : '';
    if (key && key !== this.touching && floor.surface !== 'floor') {
      const vz = Math.max(0, (pz - h.z) / DT);
      this.catEvents.push({ kind: 'touch', surface: floor.surface, strength: Math.max(0.25, Math.min(1, vz / 0.4)) });
    }
    this.touching = key;

    this.updateAlignment(this.alignReady && !this.pendingHop);
    this.alignReady = true;
    this.updatePetting(h.x - px, h.y - py, resting && floor.surface === 'cat' && !this.pendingHop);

    if (this.pendingHop && this.time >= this.pendingHop.at) {
      const hop = this.pendingHop;
      this.pendingHop = null;
      this.landCat(hop.to);
      this.catEvents.push(...hop.then); // whatever she said is heard from the new spot
    }
    const dist = this.catOffsets().dist;
    this.closing += ((this.lastDist - dist) / DT - this.closing) * 0.2;
    this.lastDist = dist;
    if (this.teasing && !this.pendingHop) {
      this.brain.update(
        {
          time: this.time,
          rng: this.rng,
          handSpeed: h.speed,
          closing: this.closing,
          dist,
          contact: this.contact,
          rough: this.contact && Math.abs(this.lateralV) > 0.6,
          strokes: this.stats.strokes,
          hop: (near) => this.hopCat(near),
          say: (kind) => void (this.pendingHop ? this.pendingHop.then : this.catEvents).push({ kind }),
        },
        DT,
      );
      this.stats.dodges = this.brain.dodges;
      this.stats.pets = this.brain.pets;
    } else if (this.time >= this.nextIdle) {
      // Practice mode: she chatters at random, never going quiet for long.
      const u = this.rng();
      this.catEvents.push({ kind: u < 0.4 ? 'meow' : u < 0.7 ? 'mrrp' : 'bell' });
      this.nextIdle = this.time + 1.2 + this.rng() * 1.6;
    }
  }

  private updatePetting(dx: number, dy: number, onCat: boolean): void {
    const c = this.cat;
    const th = Math.atan2(c.x, c.y);
    // Her spine runs sideways to the player: along the tangent at her position (+ = right).
    const along = dx * Math.cos(th) - dy * Math.sin(th);
    this.lateralV += (along / DT - this.lateralV) * 0.3;
    this.contact = onCat;
    const flat = Math.abs(this.arm.hand.pitch) <= PETTING.maxPitch;
    const speed = Math.abs(this.lateralV);
    const gentle = speed >= PETTING.minSpeed && speed <= PETTING.maxSpeed;
    if (onCat && flat && gentle) {
      const dir = Math.sign(this.lateralV);
      if (dir !== this.strokeDir) {
        this.strokeDir = dir;
        this.strokeLen = 0;
      }
      this.strokeLen += Math.abs(along);
      if (this.strokeLen >= PETTING.strokeLen) {
        this.strokeLen = 0;
        this.stats.strokes++;
        this.strokeTimes.push(this.time);
        this.catEvents.push({ kind: 'stroke' });
      }
    } else if (!onCat || !flat || speed > PETTING.maxSpeed || speed < PETTING.minSpeed) {
      this.strokeLen = 0;
      this.strokeDir = 0;
    }
    while (this.strokeTimes.length && this.time - this.strokeTimes[0]! > PETTING.window) this.strokeTimes.shift();
    const target = onCat ? Math.min(1, this.strokeTimes.length / PETTING.full) : 0;
    const rate = target > this.purr ? 1.5 : onCat ? 0.5 : 1.2;
    this.purr += Math.max(-rate * DT, Math.min(rate * DT, target - this.purr));
  }

  /** She hops: lands with a sound, usually a short way from your hand. */
  private hopCat(near: boolean): void {
    // The bell jingles as she leaps; she travels to the new spot over HOP_TIME and lands there.
    const h = this.arm.hand;
    const to = near ? placeCatNear(this.rng, h.x, h.y, 0.3, 0.6) : placeCat(this.rng);
    this.catEvents.push({ kind: 'leap' });
    this.pendingHop = { start: this.time, at: this.time + HOP_TIME, from: this.cat, to, then: [] };
    this.nextIdle = this.time + 1.2;
  }

  /** While she is in the air she moves along a smooth path, so her voice travels with her. */
  private fly(): void {
    const hop = this.pendingHop;
    if (!hop) return;
    const u = Math.min(1, Math.max(0, (this.time + DT - hop.start) / HOP_TIME));
    const e = u * u * (3 - 2 * u);
    const lerp = (a: number, b: number): number => a + (b - a) * e;
    this.cat = {
      x: lerp(hop.from.x, hop.to.x),
      y: lerp(hop.from.y, hop.to.y),
      perch: hop.from.perch,
      back: lerp(hop.from.back, hop.to.back) + 0.12 * Math.sin(Math.PI * u), // a little arc
    };
  }

  private landCat(to: Cat): void {
    this.cat = to;
    this.catEvents.push({ kind: 'land', perch: this.cat.perch });
    this.purr = 0;
    this.strokeTimes.length = 0;
    this.contact = false;
    this.lastDist = this.catOffsets().dist;
    this.closing = 0;
    this.updateAlignment(false);
  }

  /** Practice helper: put the cat somewhere new (she lands with a sound). */
  relocateCat(): void {
    this.cat = placeCat(this.rng);
    this.catEvents.push({ kind: 'leap' }, { kind: 'land', perch: this.cat.perch });
    this.nextIdle = this.time + 1.2;
    this.purr = 0;
    this.strokeTimes.length = 0;
    this.updateAlignment(false); // no click for a position she just moved to
  }

  /**
   * Detents: a click when an axis comes into line with the cat. Entering uses the ping's
   * tolerance; leaving needs 1.6x that, so hovering at the edge does not chatter.
   */
  private updateAlignment(emit: boolean): void {
    const o = this.catOffsets();
    const test = (was: boolean, off: number, tol: number): boolean => Math.abs(off) <= (was ? tol * 1.6 : tol);
    const next = {
      yaw: test(this.aligned.yaw, o.dyaw, TOLERANCE.dyaw),
      reach: test(this.aligned.reach, o.dr, TOLERANCE.dr),
      height: test(this.aligned.height, o.dz, TOLERANCE.dz),
    };
    if (emit) {
      for (const axis of ['yaw', 'reach', 'height'] as const) {
        if (next[axis] && !this.aligned[axis]) this.catEvents.push({ kind: 'align', axis });
      }
      const all = (a: typeof next): boolean => a.yaw && a.reach && a.height;
      if (all(next) && !all(this.aligned)) this.catEvents.push({ kind: 'lock' });
    }
    this.aligned = next;
  }

  /** Where the cat's back is relative to the palm, along the controls' own axes. */
  catOffsets(): Offsets {
    const h = this.arm.hand;
    const c = this.cat;
    const tz = c.back + CAT_CLEAR;
    return {
      dyaw: Math.atan2(c.x, c.y) - Math.atan2(h.x, h.y),
      dr: Math.hypot(c.x, c.y) - Math.hypot(h.x, h.y),
      dz: tz - h.z,
      dist: Math.hypot(c.x - h.x, c.y - h.y, tz - h.z),
    };
  }

  /** Events since the last drain; the audio layer consumes these. */
  drainEvents(): SimEvent[] {
    const out: SimEvent[] = [...this.arm.events, ...this.catEvents];
    this.arm.events.length = 0;
    this.catEvents.length = 0;
    return out;
  }
}

export { CAT_BACK };
