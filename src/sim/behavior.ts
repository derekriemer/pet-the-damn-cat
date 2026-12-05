// The cat's mind. A small state machine that knows nothing about audio or the DOM; it
// reads a snapshot of the world and asks for sounds and hops through callbacks.
//
//   call  : she sits and calls (meow / mrrp / bell). Get close and she gets ready to tease.
//           She picks a near-miss distance, waits a short reaction time, then hops away.
//   allow : she has decided to let you. She stays put, inviting you with soft mrrps.
//   pet   : your palm is on her. She tolerates it for a while, then wanders off pleased.
//
// Mercy: every dodge raises her "frustration" (the player's, really). Frustration shrinks her
// near-miss distance, stretches her reaction time, and raises the odds she simply allows a pet.
// A satisfied pet lowers it again. Moving too fast on her spooks her; staying idle bores her.

import type { Rng } from './rng.ts';

export type Mood = 'call' | 'allow' | 'pet';

export interface BrainWorld {
  time: number;
  rng: Rng;
  handSpeed: number; // m/s
  dist: number; // straight-line distance from palm to her back
  contact: boolean; // palm resting on her
  rough: boolean; // hand moving too fast while on her
  strokes: number; // total strokes so far
  hop(near: boolean): void; // she lands somewhere new (near = a short hop away from the hand)
  say(kind: 'meow' | 'mrrp' | 'bell' | 'hiss'): void;
}

export const BRAIN = {
  approach: 0.35, // within this she notices you coming
  idleBored: 5, // seconds of you not moving before she hops on her own
  allowHold: 6, // how long she waits if she decided to allow a pet
  spookTime: 0.35, // seconds of rough handling before she bolts
};

export class CatBrain {
  mood: Mood = 'call';
  frustration = 0; // 0..1
  dodges = 0;
  pets = 0;
  spooks = 0;

  private approaching = false;
  private dStar = 0.12;
  private dodgeAt = -1;
  private allowUntil = 0;
  private nextCall = 0.8;
  private idle = 0;
  private gap = 0;
  private roughT = 0;
  private patience = 0;
  private contactT = 0;
  private strokesAtStart = 0;

  update(w: BrainWorld, dt: number): void {
    this.idle = w.handSpeed < 0.02 ? this.idle + dt : 0;
    if (w.contact && w.rough) this.roughT += dt;
    else this.roughT = Math.max(0, this.roughT - dt);

    if (this.roughT > BRAIN.spookTime && this.mood !== 'call') {
      this.spooks++;
      w.say('hiss');
      this.frustration = Math.min(1, this.frustration + 0.15);
      this.leave(w, true);
      return;
    }

    switch (this.mood) {
      case 'call':
        this.call(w);
        break;
      case 'allow':
        this.allow(w);
        break;
      case 'pet':
        this.pet(w, dt);
        break;
    }
  }

  private chatter(w: BrainWorld, every: number): void {
    if (w.time < this.nextCall) return;
    const u = w.rng();
    w.say(u < 0.4 ? 'meow' : u < 0.7 ? 'mrrp' : 'bell');
    this.nextCall = w.time + every + w.rng() * 1.6;
  }

  private call(w: BrainWorld): void {
    this.chatter(w, 1.2);
    const f = this.frustration;
    const near = w.dist < BRAIN.approach;
    if (!near) {
      this.approaching = false;
      this.dodgeAt = -1;
    } else if (!this.approaching) {
      // You are coming. Decide what she does about it.
      this.approaching = true;
      this.dStar = (0.14 + 0.12 * w.rng()) * (1 - 0.6 * f); // near-miss distance
      if (w.rng() < 0.06 + 0.6 * f) {
        this.mood = 'allow';
        this.allowUntil = w.time + BRAIN.allowHold;
        this.nextCall = w.time + 0.6;
        return;
      }
    }
    if (this.approaching && this.dodgeAt < 0 && w.dist < this.dStar) {
      this.dodgeAt = w.time + (0.15 + 0.25 * w.rng()) * (1 + 2 * f); // reaction time, stretched by mercy
    }
    if (w.contact) {
      this.startPet(w);
      return;
    }
    if (this.dodgeAt >= 0 && w.time >= this.dodgeAt) {
      this.dodges++;
      this.frustration = Math.min(1, f + 0.12);
      this.hopAway(w, true);
      w.say('meow'); // a taunt from the new spot
    } else if (this.idle >= BRAIN.idleBored && !near) {
      this.hopAway(w, false); // bored: a quiet hop; the landing is the clue
      this.idle = 0;
    }
  }

  private allow(w: BrainWorld): void {
    this.chatter(w, 1.8);
    if (w.contact) this.startPet(w);
    else if (w.time > this.allowUntil) {
      this.hopAway(w, true); // you took too long
      w.say('meow');
    }
  }

  private pet(w: BrainWorld, dt: number): void {
    if (!w.contact) {
      this.gap += dt;
      if (this.gap > 1.2) {
        this.mood = 'call';
        this.approaching = false;
        this.dodgeAt = -1;
      }
      return;
    }
    this.gap = 0;
    this.contactT += dt;
    if (this.contactT >= this.patience) {
      if (w.strokes - this.strokesAtStart >= 2) {
        this.pets++;
        this.frustration *= 0.4;
        w.say('meow'); // "that's enough"
      } else {
        w.say('hiss'); // you rested on her but did not pet: annoyed
      }
      this.leave(w, false);
    }
  }

  private startPet(w: BrainWorld): void {
    this.mood = 'pet';
    this.gap = 0;
    this.contactT = 0;
    this.patience = 4 + 4 * w.rng();
    this.strokesAtStart = w.strokes;
  }

  private leave(w: BrainWorld, spooked: boolean): void {
    this.mood = 'call';
    this.approaching = false;
    this.dodgeAt = -1;
    this.roughT = 0;
    this.hopAway(w, !spooked);
    this.nextCall = w.time + 1.5;
  }

  private hopAway(w: BrainWorld, near: boolean): void {
    this.mood = 'call';
    this.approaching = false;
    this.dodgeAt = -1;
    this.nextCall = w.time + 1.0 + w.rng() * 1.0;
    w.hop(near);
  }
}
