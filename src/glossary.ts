// Sound glossary: accessible buttons that play each sound on demand, so players
// can learn the game's vocabulary before (or between) games.

import type { JointId, LimitAxis } from './sim/arm.ts';
import type { PerchId, Offsets, SurfaceId } from './sim/world.ts';
import type { ArmVoices, MotorFrames } from './audio/armVoices.ts';
import type { CatVoices } from './audio/cat.ts';
import type { AssistVoices } from './audio/assist.ts';

export interface AudioSet {
  arm: ArmVoices;
  cat: CatVoices;
  assist: AssistVoices;
}

type Runner = (seconds: number, frame: (t: number) => { frames: MotorFrames; push: number; pan: number }) => void;

interface Entry {
  label: string;
  play: (a: AudioSet, run: Runner) => void;
}

const zero = (): MotorFrames => ({
  yaw: { vel: 0, load: 0 },
  shoulder: { vel: 0, load: 0 },
  elbow: { vel: 0, load: 0 },
  sweep: { vel: 0, load: 0 },
  pitch: { vel: 0, load: 0 },
});

function motor(id: JointId, dir: 1 | -1, load: number, label: string): Entry {
  return {
    label,
    play: (_a, run) =>
      run(1.6, (t) => {
        const env = Math.min(t / 0.3, 1) * Math.min((1.6 - t) / 0.3, 1);
        const frames = zero();
        frames[id] = { vel: dir * 0.7 * env, load: load * env };
        return { frames, push: 0, pan: id === 'yaw' ? dir * 0.6 : 0 };
      }),
  };
}

const clunk = (axis: LimitAxis, label: string): Entry => ({ label, play: (a) => a.arm.clunk(axis, 1, 0) });
const touch = (surface: SurfaceId, label: string): Entry => ({ label, play: (a) => a.arm.touch(surface, 0.8) });
const land = (perch: PerchId, label: string): Entry => ({ label, play: (a) => a.cat.land(perch) });
const pingDemo = (label: string, o: Offsets): Entry => ({ label, play: (a) => void a.assist.ping(o, true) });
const beepDemo = (label: string, dz: number): Entry => ({ label, play: (a) => a.assist.beepDemo(dz) });

/** Play a meow with the cat placed relative to a hand at a fixed spot, facing forward. */
function meowAt(label: string, dx: number, dy: number, dz: number): Entry {
  return {
    label,
    play: (a) => {
      const hand = { hx: 0, hy: 0.7, hz: 0.5 };
      a.cat.setPose({ ...hand, yaw: 0, cx: hand.hx + dx, cy: hand.hy + dy, cz: hand.hz + dz }, true);
      a.cat.meow();
    },
  };
}

const GROUPS: { title: string; entries: Entry[] }[] = [
  {
    title: 'Arm motors',
    entries: [
      motor('yaw', 1, 0.1, 'Base swing right (low rumble, rising chirp, sound moves right)'),
      motor('yaw', -1, 0.1, 'Base swing left (low rumble, falling chirp, sound moves left)'),
      motor('shoulder', 1, 0.3, 'Shoulder raising (mid growl, rising chirp)'),
      motor('shoulder', -1, 0.3, 'Shoulder lowering (mid growl, falling chirp)'),
      motor('elbow', 1, 0.1, 'Elbow extending (higher whirr, rising chirp)'),
      motor('elbow', -1, 0.1, 'Elbow retracting (higher whirr, falling chirp)'),
      motor('sweep', 1, 0.05, 'Wrist sweeping right (fast stepper buzz, rising chirp)'),
      motor('sweep', -1, 0.05, 'Wrist sweeping left (fast stepper buzz, falling chirp)'),
      motor('pitch', 1, 0.05, 'Palm tilting up (small servo whine, rising chirp)'),
      motor('pitch', -1, 0.05, 'Palm tilting down (small servo whine, falling chirp)'),
      motor('elbow', 1, 0.95, 'Strained motor (darker, sagging pitch, wobble: it is working hard)'),
      {
        label: 'Pushing against a workspace limit (grinding)',
        play: (_a, run) => run(1.5, () => ({ frames: zero(), push: 1, pan: 0 })),
      },
      clunk('yaw', 'Clunk: swing limit (lowest pitch)'),
      clunk('reach', 'Clunk: reach limit (middle pitch)'),
      clunk('height', 'Clunk: height limit (highest pitch)'),
      {
        label: 'Position readout, example: swing 6, reach 4, height 2 (three notes, each counts 1 to 8 by pitch; P in game)',
        play: (a) => a.arm.positionCue({ yaw: 5, reach: 3, height: 1 }),
      },
    ],
  },
  {
    title: 'The cat, heard from the hand (use headphones)',
    entries: [
      meowAt('Meow: cat straight ahead, medium distance', 0, 0.5, 0),
      meowAt('Meow: cat behind the hand (duller)', 0, -0.5, 0),
      meowAt('Meow: cat to the left', -0.5, 0.1, 0),
      meowAt('Meow: cat to the right, close', 0.2, 0.1, 0),
      meowAt('Meow: cat far away', 0, 1.3, 0),
      meowAt('Meow: cat higher than the hand', 0.1, 0.3, 0.4),
      meowAt('Meow: cat lower than the hand', 0.1, 0.3, -0.4),
      {
        label: 'Mrrp (short chirp)',
        play: (a) => {
          a.cat.setPose({ hx: 0, hy: 0.7, hz: 0.5, yaw: 0, cx: 0, cy: 1.1, cz: 0.5 }, true);
          a.cat.mrrp();
        },
      },
      {
        label: 'Hiss (she is annoyed: you were rough, or just resting on her and not petting)',
        play: (a) => {
          a.cat.setPose({ hx: 0, hy: 0.7, hz: 0.5, yaw: 0, cx: 0, cy: 1.0, cz: 0.5 }, true);
          a.cat.hiss();
        },
      },
      {
        label: 'Warning hiss (short, growly: ease off, she is about to leave)',
        play: (a) => {
          a.cat.setPose({ hx: 0, hy: 0.7, hz: 0.5, yaw: 0, cx: 0, cy: 1.0, cz: 0.5 }, true);
          a.cat.hiss(true);
        },
      },
      {
        label: 'Bell jingling as she leaps (a quick run, then she lands)',
        play: (a) => {
          a.cat.setPose({ hx: 0, hy: 0.7, hz: 0.5, yaw: 0, cx: 0, cy: 1.1, cz: 0.5 }, true);
          a.cat.jingle();
          window.setTimeout(() => a.cat.land('rug'), 350);
        },
      },
      {
        label: 'Collar bell jingle',
        play: (a) => {
          a.cat.setPose({ hx: 0, hy: 0.7, hz: 0.5, yaw: 0, cx: 0, cy: 1.1, cz: 0.5 }, true);
          a.cat.bell();
        },
      },
      land('rug', 'She lands on the rug (soft thump, height step 1 or 2)'),
      land('ottoman', 'She lands on the ottoman (deep cushion thud, height step 4 or 5)'),
      land('shelf', 'She lands on the shelf (wooden knock, height step 6 or 7)'),
    ],
  },
  {
    title: 'Locating the cat',
    entries: [
      pingDemo('Ping: cat is to the right, farther out, and lower (rising, rising, falling)', { dyaw: 0.3, dr: 0.25, dz: -0.3, dist: 0.5 }),
      pingDemo('Ping: cat is to the left, nearer, and higher (falling, falling, rising)', { dyaw: -0.3, dr: -0.25, dz: 0.3, dist: 0.5 }),
      pingDemo('Ping: everything lined up (three steady notes, each with a fifth)', { dyaw: 0, dr: 0, dz: 0, dist: 0 }),
      { label: 'Alignment click: swing lines up (low tick)', play: (a) => a.assist.tick('yaw') },
      { label: 'Alignment click: reach lines up (mid tick)', play: (a) => a.assist.tick('reach') },
      { label: 'Alignment click: height lines up (high tick)', play: (a) => a.assist.tick('height') },
      { label: 'Lock chime: all three line up', play: (a) => a.assist.lock() },
      beepDemo('Close-range beep: cat is higher than the hand (high pitch)', 0.2),
      beepDemo('Close-range beep: cat is lower than the hand (low pitch)', -0.2),
      beepDemo('Close-range beep: level with the hand (middle pitch)', 0),
    ],
  },
  {
    title: 'Touching things',
    entries: [
      touch('shelf', 'Hand lands on the shelf (wood tap)'),
      touch('ottoman', 'Hand lands on the ottoman (cushion thud)'),
      touch('cat', 'Hand lands on the cat (soft fur)'),
      { label: 'Petting stroke (soft fur swish)', play: (a) => a.arm.stroke() },
      {
        label: 'Purr: she is enjoying it (low pulsing rumble, fuller the more she likes it)',
        play: (a) => {
          a.cat.setPose({ hx: 0, hy: 0.7, hz: 0.5, yaw: 0, cx: 0, cy: 0.7, cz: 0.45 }, true);
          a.cat.purr(1);
          window.setTimeout(() => a.cat.silence(), 2500);
        },
      },
    ],
  },
];

export function buildGlossary(root: HTMLElement, ensure: () => AudioSet): void {
  let timer: number | undefined;

  const run: Runner = (seconds, frame) => {
    window.clearInterval(timer);
    const a = ensure();
    const start = performance.now();
    const tick = (): void => {
      const t = (performance.now() - start) / 1000;
      if (t >= seconds) {
        window.clearInterval(timer);
        a.arm.silence();
        return;
      }
      const f = frame(t);
      a.arm.update(f.frames, f.push, f.pan);
    };
    timer = window.setInterval(tick, 16);
    tick();
  };

  for (const group of GROUPS) {
    const h = document.createElement('h3');
    h.textContent = group.title;
    const ul = document.createElement('ul');
    ul.className = 'glossary';
    for (const entry of group.entries) {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = entry.label;
      b.addEventListener('click', () => entry.play(ensure(), run));
      li.append(b);
      ul.append(li);
    }
    root.append(h, ul);
  }
}
