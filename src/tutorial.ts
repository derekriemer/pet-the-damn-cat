// Guided practice. Each step is announced once (caption + live region + optional
// speech) and completes when the player does what was asked.
//   'arm' : learn the machine's sound vocabulary
//   'cat' : find the cat by ear, then with the ping and beep

import { announce } from './announce.ts';
import type { Sim } from './sim/sim.ts';

export type Script = 'arm' | 'cat';

interface Step {
  text: string;
  done: (sim: Sim, startLimitHits: number, flags: Set<string>) => boolean;
}

const ARM_STEPS: Step[] = [
  {
    text: 'Movement is gentle and slow by default. Hold Shift, or the left bumper, to move fast. Hold D, or push the left stick right, to swing the arm right. The low rumble is the base motor. A rising chirp at the start means right.',
    done: (s) => s.arm.joints.yaw.q > 0.35,
  },
  {
    text: 'Now hold A, or push the left stick left, to swing left. The chirp falls, and the sound moves to the left speaker.',
    done: (s) => s.arm.joints.yaw.q < -0.35,
  },
  {
    text: 'Hold W, or push the left stick up, to extend the arm. This is the elbow, a higher whirr.',
    done: (s) => s.arm.hand.r > 0.95,
  },
  { text: 'Hold S, or pull the left stick down, to retract the arm.', done: (s) => s.arm.hand.r < 0.6 },
  {
    text: 'Hold F, or squeeze the right trigger, to lower the hand. This is the shoulder, a growl. Notice the quiet holding hum when it carries weight.',
    done: (s) => s.arm.hand.z < 0.2,
  },
  { text: 'Hold R, or squeeze the left trigger, to raise the hand.', done: (s) => s.arm.hand.z > 0.6 },
  {
    text: 'Press the right arrow, or push the right stick right, to sweep the wrist. This buzzing wrist is how you will stroke a cat. It moves slowly, and it stays where you leave it. Hold C, or press in the right stick, to straighten it again.',
    done: (s) => s.arm.joints.sweep.q > 0.3,
  },
  {
    text: 'Now the left arrow, or right stick left, to sweep the wrist the other way.',
    done: (s) => s.arm.joints.sweep.q < -0.3,
  },
  {
    text: 'Up and down arrows, or right stick up and down, tilt the palm. Tilt it up. The palm springs back to flat when you let go. A cat only likes being stroked with a flat palm.',
    done: (s) => s.arm.joints.pitch.q > 0.4,
  },
  {
    text: 'Press P, or the Y button, to hear where the arm is. Three notes play: swing, reach, then height. Each note counts from 1 at the lowest pitch to 8 at the highest. Swing also pans left or right. A note at 1 or 8 means you are at a limit.',
    done: (_s, _b, flags) => flags.has('position'),
  },
  {
    text: 'Last one. Push the arm into its limit: hold W until it stops. You will hear a grinding sound while you keep pushing, and a clunk when you arrive. Higher clunk pitch means height, lower means swing.',
    done: (s, start) => s.stats.limitHits > start,
  },
];

const near = (v: number, tol: number): boolean => Math.abs(v) < tol;

const CAT_STEPS: Step[] = [
  {
    text: 'A cat is somewhere in the room. Listen for her meow, her mrrp, and the jingle of her collar bell. Swing toward the sound with A and D until it is centered in your ears.',
    done: (s) => near(s.catOffsets().dyaw, 0.2),
  },
  {
    text: 'Now find her distance. Extend with W or retract with S. She gets louder and brighter as you get closer, and duller when she is behind your hand. Stop when she sounds closest.',
    done: (s) => {
      const o = s.catOffsets();
      return near(o.dyaw, 0.2) && near(o.dr, 0.2);
    },
  },
  {
    text: 'Press Space, or the A button, to ping. Three notes play: swing, reach, then height. A rising chirp means the cat is further right, farther out, or higher than your hand. A falling chirp means the opposite. A steady note with a fifth on top means lined up.',
    done: (_s, _b, flags) => flags.has('ping'),
  },
  {
    text: 'Use the ping and the sticks to line up all three. A subtle click tells you each time one axis lines up, and a soft chime when all three do. Get close and a beep starts, faster as you approach. A higher beep means she is higher than your hand, so lower the hand. A middle pitch means level. If the hand stops going down, you are resting on her back, or on furniture.',
    done: (s) => {
      const o = s.catOffsets();
      return near(o.dyaw, 0.08) && near(o.dr, 0.08) && near(o.dz, 0.08);
    },
  },
  {
    text: 'You are resting just above her back. Now stroke her. Keep the palm flat and move slowly along her, sideways, with A and D, or with the wrist arrows. Each stroke makes a soft fur swish, and a few in a row make her purr. Move too fast and nothing counts.',
    done: (s) => s.stats.strokes >= 4,
  },
  {
    text: 'She purrs. Press N, or the Back button, to move her somewhere new and find her again. Escape opens the menu.',
    done: () => false,
  },
];

const SCRIPTS: Record<Script, Step[]> = { arm: ARM_STEPS, cat: CAT_STEPS };

// Screen readers stop speaking when a key goes down. So a step that is completed
// while a key is still held must not advance (and announce the next instruction)
// until the player lets go. Success is latched, then we wait for all input to be
// released for a moment. Each step also stays up for a minimum time so an
// already-satisfied step is never skipped unheard.
const MIN_DWELL = 2.0; // seconds a step stays up before it may pass
const RELEASE_WAIT = 0.2; // seconds of no input after success before advancing

export class Tutorial {
  active = false;
  private steps: Step[] = [];
  private index = 0;
  private startLimitHits = 0;
  private flags = new Set<string>();
  private passed = false; // success latched, waiting for release
  private stepStart = 0;
  private lastBusy = 0;

  /** Tell the tutorial the player did something that is not visible in the sim (e.g. pressed P). */
  notify(flag: string): void {
    this.flags.add(flag);
  }

  start(sim: Sim, script: Script): void {
    this.flags.clear();
    this.steps = SCRIPTS[script];
    this.active = true;
    this.index = 0;
    this.startLimitHits = sim.stats.limitHits;
    this.say(sim);
  }

  stop(): void {
    this.active = false;
  }

  /**
   * Call once per rendered frame.
   * @param inputIdle true when no key or gamepad control is being held
   */
  update(sim: Sim, inputIdle: boolean): void {
    if (!this.active) return;
    const step = this.steps[this.index];
    if (!step) return;
    if (!inputIdle) this.lastBusy = sim.time;
    if (!this.passed && step.done(sim, this.startLimitHits, this.flags)) this.passed = true;
    if (!this.passed) return;
    if (sim.time - this.stepStart < MIN_DWELL) return;
    if (sim.time - this.lastBusy < RELEASE_WAIT || !inputIdle) return;

    this.index++;
    this.startLimitHits = sim.stats.limitHits;
    if (this.index >= this.steps.length) {
      this.active = false;
      announce('Training complete. You can keep playing freely. Press Escape to pause and open the menu.', {
        force: true,
        key: 'tutorial',
      });
    } else {
      this.say(sim);
    }
  }

  private say(sim: Sim): void {
    this.passed = false;
    this.stepStart = sim.time;
    this.lastBusy = sim.time;
    announce(`Step ${this.index + 1} of ${this.steps.length}. ${this.steps[this.index]!.text}`, {
      force: true,
      key: 'tutorial',
    });
  }
}
