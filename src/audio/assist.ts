// Precise location aids that do not depend on HRTF (so they work on speakers too).
//
// One rule everywhere in the game: a RISING chirp means "more" and a FALLING
// chirp means "less". The motors use it for direction; here it is used for where
// the cat is relative to the hand:
//   swing  rising = cat is further right      falling = further left
//   reach  rising = cat is farther out         falling = nearer
//   height rising = cat is higher              falling = lower
//   steady note (with a fifth on top) = lined up on that axis
//
// ping():  three notes, same order and timbres as the position readout (P).
// update(): close-range "parking sensor" beep within 0.4 m of the cat's back;
//           it speeds up as you close in, and its pitch says above/below.

import type { AudioEngine } from './engine.ts';
import { TOLERANCE } from '../sim/world.ts';
import type { Offsets } from '../sim/world.ts';

export type AssistLevel = 'off' | 'beep' | 'full';

interface Axis {
  key: 'dyaw' | 'dr' | 'dz';
  base: number;
  wave: OscillatorType;
  cutoff: number;
  scale: number; // offset at which the glide reaches its maximum
}

const AXES: Axis[] = [
  { key: 'dyaw', base: 165, wave: 'sawtooth', cutoff: 900, scale: 0.5 },
  { key: 'dr', base: 392, wave: 'sawtooth', cutoff: 2200, scale: 0.4 },
  { key: 'dz', base: 880, wave: 'triangle', cutoff: 4500, scale: 0.4 },
];

const BEEP_RANGE = 0.4; // meters
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

export class AssistVoices {
  level: AssistLevel = 'full';
  private eng: AudioEngine;
  private nextBeep = 0;

  constructor(eng: AudioEngine) {
    this.eng = eng;
  }

  /** Returns true if a ping was played. `force` is for glossary demos. */
  ping(o: Offsets, force = false): boolean {
    if (this.level !== 'full' && !force) return false;
    const eng = this.eng;
    const ctx = eng.ctx;
    const t0 = ctx.currentTime + 0.03;

    // Sonar click so you know a ping started.
    const click = ctx.createOscillator();
    click.frequency.value = 2000;
    const cg = ctx.createGain();
    cg.gain.setValueAtTime(0.25, t0);
    cg.gain.exponentialRampToValueAtTime(0.001, t0 + 0.05);
    click.connect(cg).connect(eng.buses.ui);
    click.start(t0);
    click.stop(t0 + 0.06);

    AXES.forEach((ax, i) => {
      const off = o[ax.key];
      const aligned = Math.abs(off) <= TOLERANCE[ax.key];
      // Beyond tolerance: at least a clear 3 semitone glide, up to 7.
      const st = aligned ? 0 : Math.sign(off) * (3 + 4 * clamp(Math.abs(off) / ax.scale, 0, 1));
      const t = t0 + 0.12 + i * 0.42;
      const notes = aligned ? [1, 1.5] : [1]; // lined up = note plus a fifth
      for (const mult of notes) {
        const osc = ctx.createOscillator();
        osc.type = ax.wave;
        osc.frequency.setValueAtTime(ax.base * mult * Math.pow(2, (-0.5 * st) / 12), t);
        osc.frequency.linearRampToValueAtTime(ax.base * mult * Math.pow(2, (0.5 * st) / 12), t + 0.3);
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = ax.cutoff;
        const g = ctx.createGain();
        const peak = mult === 1 ? 0.3 : 0.15;
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(peak, t + 0.015);
        g.gain.setValueAtTime(peak, t + 0.22);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.34);
        const pan = ctx.createStereoPanner();
        pan.pan.value = i === 0 ? clamp(off / 0.6, -1, 1) * 0.8 : 0;
        osc.connect(lp).connect(g).connect(pan).connect(eng.buses.ui);
        osc.start(t);
        osc.stop(t + 0.36);
      }
    });
    return true;
  }

  /** Call every frame while playing. */
  update(o: Offsets): void {
    if (this.level === 'off' || o.dist >= BEEP_RANGE) return;
    const now = this.eng.ctx.currentTime;
    if (now < this.nextBeep) return;
    this.beep(o.dz, now);
    this.nextBeep = now + 0.1 + 0.55 * Math.pow(o.dist / BEEP_RANGE, 1.2);
  }

  /** Subtle detent click when one axis lines up. Pitch matches that axis's ping note (low, mid, high). */
  tick(axis: 'yaw' | 'reach' | 'height'): void {
    if (this.level === 'off') return;
    const ctx = this.eng.ctx;
    const t = ctx.currentTime + 0.005;
    const osc = ctx.createOscillator();
    osc.frequency.value = axis === 'yaw' ? 330 : axis === 'reach' ? 784 : 1760;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.23, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.035);
    osc.connect(g).connect(this.eng.buses.ui);
    osc.start(t);
    osc.stop(t + 0.04);
  }

  /** Soft two-note chime when all three axes line up. */
  lock(): void {
    if (this.level === 'off') return;
    const ctx = this.eng.ctx;
    const t = ctx.currentTime + 0.01;
    [[784, 0], [1175, 0.07]].forEach(([f, dt]) => {
      const osc = ctx.createOscillator();
      osc.frequency.value = f!;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t + dt!);
      g.gain.linearRampToValueAtTime(0.14, t + dt! + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, t + dt! + 0.2);
      osc.connect(g).connect(this.eng.buses.ui);
      osc.start(t + dt!);
      osc.stop(t + dt! + 0.22);
    });
  }

  /** Glossary demo: a short run of beeps as if the cat were `dz` above (+) or below (-) the hand. */
  beepDemo(dz: number): void {
    const now = this.eng.ctx.currentTime;
    for (let i = 0; i < 6; i++) this.beep(dz, now + i * 0.2);
  }

  private beep(dz: number, t: number): void {
    const ctx = this.eng.ctx;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.value = 660 * Math.pow(2, clamp(dz / 0.2, -1, 1) * 0.5);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.33, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.07);
    osc.connect(g).connect(this.eng.buses.ui);
    osc.start(t);
    osc.stop(t + 0.08);
  }
}
