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
  closing: number; // m/s the palm is approaching her (negative = moving away)
  dist: number; // straight-line distance from palm to her back
  contact: boolean; // palm resting on her
  rough: boolean; // hand moving too fast while on her
  strokes: number; // total strokes so far
  hop(near: boolean): void; // she lands somewhere new (near = a short hop away from the hand)
  say(kind: 'meow' | 'mrrp' | 'bell' | 'hiss' | 'warn'): void;
}

export const BRAIN = {
  approach: 0.35, // within this she notices you coming
  idleBored: 5, // seconds of you not moving before she hops on her own
  allowHold: 6, // how long she waits if she decided to allow a pet
  warnTime: 0.12, // seconds of rough handling before she warns you with a short hiss
  spookTime: 0.8, // seconds of rough handling before she bolts (the warning gives you time to ease off)
  restWarn: 1.2, // seconds before her patience runs out that she warns if you have not been petting
  calm: 0.3, // m/s: approach slower than this and she is not alarmed (mercy raises it)
  trust: 0.8, // seconds of gentle approach within her near-miss range before she decides to allow you
  startle: 0.5, // m/s: sudden movement near her while she waits startles her away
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
  private trust = 0;
  private allowUntil = 0;
  private nextCall = 0.8;
  private idle = 0;
  private gap = 0;
  private roughT = 0;
  private warned = false;
  private restWarned = false;
  private patience = 0;
  private contactT = 0;
  private strokesAtStart = 0;

  update(w: BrainWorld, dt: number): void {
    this.idle = w.handSpeed < 0.02 ? this.idle + dt : 0;
    if (w.contact && w.rough) this.roughT += dt;
    else this.roughT = Math.max(0, this.roughT - dt);

    if (this.roughT > BRAIN.warnTime && !this.warned && this.mood !== 'call') {
      this.warned = true;
      w.say('warn');
    }
    if (this.roughT === 0) this.warned = false;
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
      this.dStar = (0.12 + 0.1 * w.rng()) * (1 - 0.6 * f); // near-miss distance
      if (w.rng() < 0.2 + 0.6 * f) {
        this.mood = 'allow';
        this.allowUntil = w.time + BRAIN.allowHold;
        this.nextCall = w.time + 0.6;
        return;
      }
    }
    if (this.approaching && this.dodgeAt < 0 && w.dist < this.dStar + 0.3 * Math.max(0, w.closing)) {
      // HOW you approach decides what she does. A lunge is noticed early (she reacts to the speed,
      // not just the distance); a gentle approach inside her near-miss range builds trust.
      const calm = BRAIN.calm * (1 + f);
      if (w.handSpeed > calm || w.closing > calm) {
        this.trust = 0;
        this.dodgeAt = w.time + (0.15 + 0.25 * w.rng()) * (1 + 2 * f); // reaction time, stretched by mercy
      } else if (w.dist < this.dStar) {
        this.trust += 1 / 60; // gentle: she starts to trust you
        if (this.trust >= BRAIN.trust * (1 - 0.5 * f)) {
          this.mood = 'allow';
          this.allowUntil = w.time + BRAIN.allowHold;
          this.nextCall = w.time + 0.3;
          w.say('mrrp'); // "alright, go on"
          return;
        }
      }
    } else if (w.dist >= this.dStar) {
      this.trust = Math.max(0, this.trust - 1 / 120);
    }
    if (w.contact) {
      this.startPet(w);
      return;
    }
    if (this.dodgeAt >= 0 && w.time >= this.dodgeAt) {
      this.dodges++;
      this.frustration = Math.min(1, f + 0.2);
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
    else if (w.dist < 0.25 && (w.handSpeed > BRAIN.startle || w.closing > BRAIN.startle)) {
      this.dodges++; // a sudden lunge startles her out of it
      w.say('hiss');
      this.frustration = Math.min(1, this.frustration + 0.2);
      this.hopAway(w, true);
      w.say('meow');
    }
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
    if (!this.restWarned && this.contactT >= this.patience - BRAIN.restWarn && w.strokes - this.strokesAtStart < 2) {
      this.restWarned = true;
      w.say('warn'); // "I'm getting bored of this"
    }
    if (this.contactT >= this.patience) {
      if (w.strokes - this.strokesAtStart >= 2) {
        this.pets++;
        this.frustration *= 0.6;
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
    this.restWarned = false;
    this.strokesAtStart = w.strokes;
  }

  private leave(w: BrainWorld, spooked: boolean): void {
    this.mood = 'call';
    this.approaching = false;
    this.dodgeAt = -1;
    this.trust = 0;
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
