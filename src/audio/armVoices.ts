// Procedural arm sounds. Reads simulation state; never writes back.
//
// Each joint has its own motor voice in its own register:
//   yaw      low rumble            shoulder  mid growl
//   elbow    higher whirr          sweep     fast stepper buzz
//   pitch    small servo whine
// Pitch rises with joint speed. A short chirp at the start of a movement
// tells you its direction: RISING chirp = swing right / raise / extend /
// sweep right / tilt up, FALLING chirp = the opposite.
// Motor load (acceleration + gravity) darkens the tone, sags the pitch and
// adds a strained wobble. Pushing into a workspace wall grinds; hitting one
// clunks, with a different pitch per axis.

import type { AudioEngine } from './engine.ts';
import { JOINT_IDS } from '../sim/arm.ts';
import type { JointId, LimitAxis } from '../sim/arm.ts';
import type { SurfaceId } from '../sim/world.ts';

export interface MotorFrame {
  vel: number; // signed, -1..1 of the joint's max speed
  load: number; // 0..1
}
export type MotorFrames = Record<JointId, MotorFrame>;

interface VoiceCfg {
  base: number; // Hz at rest speed
  span: number; // extra Hz at full speed
  wave: OscillatorType;
  noiseHz: number;
  gain: number;
  cutoff: number;
  pan: number;
}

const CFG: Record<JointId, VoiceCfg> = {
  yaw: { base: 48, span: 60, wave: 'sawtooth', noiseHz: 220, gain: 1.0, cutoff: 700, pan: 0 },
  shoulder: { base: 80, span: 140, wave: 'sawtooth', noiseHz: 400, gain: 1.0, cutoff: 1200, pan: -0.25 },
  elbow: { base: 140, span: 220, wave: 'sawtooth', noiseHz: 700, gain: 0.9, cutoff: 1800, pan: 0.25 },
  sweep: { base: 520, span: 520, wave: 'square', noiseHz: 2200, gain: 0.8, cutoff: 3200, pan: 0 },
  pitch: { base: 760, span: 420, wave: 'triangle', noiseHz: 3000, gain: 0.8, cutoff: 3600, pan: 0 },
};

const CLUNK_PITCH: Record<LimitAxis, number> = { yaw: 0.8, reach: 1.0, height: 1.25 };

class MotorVoice {
  private o1: OscillatorNode;
  private o2: OscillatorNode;
  private nf: BiquadFilterNode;
  private ng: GainNode;
  private lp: BiquadFilterNode;
  private out: GainNode;
  private lfo: OscillatorNode;
  private lfoGain: GainNode;
  readonly panner: StereoPannerNode;
  private lastDir = 0;
  private chirpUntil = 0;
  private cfg: VoiceCfg;

  constructor(eng: AudioEngine, cfg: VoiceCfg) {
    const ctx = eng.ctx;
    this.cfg = cfg;

    this.o1 = ctx.createOscillator();
    this.o1.type = cfg.wave;
    this.o1.frequency.value = cfg.base;
    this.o2 = ctx.createOscillator();
    this.o2.type = cfg.wave;
    this.o2.frequency.value = cfg.base;
    this.o2.detune.value = 9;
    const mix = ctx.createGain();
    mix.gain.value = 0.5;
    this.o1.connect(mix);
    this.o2.connect(mix);

    const noise = eng.noiseSource();
    this.nf = ctx.createBiquadFilter();
    this.nf.type = 'bandpass';
    this.nf.frequency.value = cfg.noiseHz;
    this.nf.Q.value = 1.2;
    this.ng = ctx.createGain();
    this.ng.gain.value = 0;
    noise.connect(this.nf).connect(this.ng);

    this.lp = ctx.createBiquadFilter();
    this.lp.type = 'lowpass';
    this.lp.frequency.value = cfg.cutoff;
    this.lp.Q.value = 0.7;
    mix.connect(this.lp);
    this.ng.connect(this.lp);

    this.out = ctx.createGain();
    this.out.gain.value = 0;
    this.lp.connect(this.out);

    // Strain wobble: an LFO added onto the output gain.
    this.lfo = ctx.createOscillator();
    this.lfo.frequency.value = 8;
    this.lfoGain = ctx.createGain();
    this.lfoGain.gain.value = 0;
    this.lfo.connect(this.lfoGain).connect(this.out.gain);

    this.panner = ctx.createStereoPanner();
    this.panner.pan.value = cfg.pan;
    this.out.connect(this.panner).connect(eng.buses.arm);

    for (const n of [this.o1, this.o2, noise, this.lfo]) n.start();
  }

  update(now: number, f: MotorFrame): void {
    const speed = Math.abs(f.vel);
    const moving = speed > 0.02;
    const dir = moving ? Math.sign(f.vel) : 0;
    const cfg = this.cfg;

    const g = moving ? cfg.gain * (0.06 + 0.22 * Math.pow(speed, 0.6)) : 0;
    this.out.gain.setTargetAtTime(g, now, 0.04);

    const freq = (cfg.base + cfg.span * speed) * (1 - 0.14 * f.load);
    if (moving && dir !== this.lastDir) {
      // Direction chirp: start below (rising) or above (falling), glide to pitch.
      for (const o of [this.o1, this.o2]) {
        o.frequency.cancelScheduledValues(now);
        o.frequency.setValueAtTime(freq * (1 - 0.2 * dir), now);
        o.frequency.setTargetAtTime(freq, now, 0.05);
      }
      this.chirpUntil = now + 0.15;
    } else if (now > this.chirpUntil) {
      this.o1.frequency.setTargetAtTime(freq, now, 0.04);
      this.o2.frequency.setTargetAtTime(freq, now, 0.04);
    }
    this.lastDir = dir;

    const cutoff = Math.max(250, cfg.cutoff * (0.5 + 0.8 * speed) * (1 - 0.55 * f.load));
    this.lp.frequency.setTargetAtTime(cutoff, now, 0.05);
    this.ng.gain.setTargetAtTime(0.3 * speed * (0.5 + f.load), now, 0.05);
    this.lfoGain.gain.setTargetAtTime(Math.max(0, f.load - 0.55) * g * 1.4, now, 0.05);
    this.lfo.frequency.setTargetAtTime(7 + f.load * 7, now, 0.1);
  }
}

export class ArmVoices {
  private eng: AudioEngine;
  private voices: Record<JointId, MotorVoice>;
  private humGain: GainNode;
  private hold: OscillatorNode;
  private holdGain: GainNode;
  private grindGain: GainNode;
  private grindPan: StereoPannerNode;

  constructor(eng: AudioEngine) {
    this.eng = eng;
    const ctx = eng.ctx;
    this.voices = {
      yaw: new MotorVoice(eng, CFG.yaw),
      shoulder: new MotorVoice(eng, CFG.shoulder),
      elbow: new MotorVoice(eng, CFG.elbow),
      sweep: new MotorVoice(eng, CFG.sweep),
      pitch: new MotorVoice(eng, CFG.pitch),
    };

    // Quiet always-on electronics hum: the machine is powered.
    const hum = ctx.createOscillator();
    hum.frequency.value = 110;
    this.humGain = ctx.createGain();
    this.humGain.gain.value = 0; // only audible while playing
    hum.connect(this.humGain).connect(eng.buses.arm);
    hum.start();

    // Holding hum: servos working against gravity while stationary.
    this.hold = ctx.createOscillator();
    this.hold.frequency.value = 240;
    this.holdGain = ctx.createGain();
    this.holdGain.gain.value = 0;
    this.hold.connect(this.holdGain).connect(eng.buses.arm);
    this.hold.start();

    // Grind: pushing against a workspace wall.
    const noise = eng.noiseSource();
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 380;
    bp.Q.value = 2;
    const saw = ctx.createOscillator();
    saw.type = 'sawtooth';
    saw.frequency.value = 85;
    const am = ctx.createGain();
    am.gain.value = 0.5;
    const amLfo = ctx.createOscillator();
    amLfo.type = 'square';
    amLfo.frequency.value = 21;
    const amDepth = ctx.createGain();
    amDepth.gain.value = 0.5;
    amLfo.connect(amDepth).connect(am.gain);
    noise.connect(bp).connect(am);
    saw.connect(am);
    this.grindGain = ctx.createGain();
    this.grindGain.gain.value = 0;
    this.grindPan = ctx.createStereoPanner();
    am.connect(this.grindGain).connect(this.grindPan).connect(eng.buses.arm);
    for (const n of [noise, saw, amLfo]) n.start();
  }

  /**
   * @param frames   per-joint speed and load
   * @param push     0..1 how hard the player pushes into a wall
   * @param yawPan   -1..1 where the base is pointing (left..right)
   */
  update(frames: MotorFrames, push: number, yawPan: number, powered = true): void {
    const now = this.eng.ctx.currentTime;
    this.humGain.gain.setTargetAtTime(powered ? 0.012 : 0, now, 0.08);
    for (const id of JOINT_IDS) this.voices[id].update(now, frames[id]);
    const pan = Math.max(-1, Math.min(1, yawPan)) * 0.7;
    this.voices.yaw.panner.pan.setTargetAtTime(pan, now, 0.05);
    this.grindPan.pan.setTargetAtTime(pan, now, 0.05);
    this.grindGain.gain.setTargetAtTime(push * 0.22, now, 0.03);

    const sh = frames.shoulder;
    const still = 1 - Math.min(1, Math.abs(sh.vel) * 4);
    this.holdGain.gain.setTargetAtTime(0.05 * sh.load * still, now, 0.1);
    this.hold.frequency.setTargetAtTime(240 + 200 * sh.load, now, 0.1);
  }

  silence(): void {
    const zero: MotorFrame = { vel: 0, load: 0 };
    this.update({ yaw: zero, shoulder: zero, elbow: zero, sweep: zero, pitch: zero }, 0, 0, false);
  }

  /**
   * "Where am I" readout: three short notes, one per axis, in the motors' timbres.
   * Pitch counts up a pentatonic scale from step 0 (low limit) to 7 (high limit).
   * Swing is low and dark and panned to where the arm points; reach is mid;
   * height is high and clear.
   */
  positionCue(steps: { yaw: number; reach: number; height: number }): void {
    const eng = this.eng;
    const ctx = eng.ctx;
    const t0 = ctx.currentTime + 0.03;
    const scale = [0, 2, 4, 7, 9, 12, 14, 16]; // semitones above base
    const notes = [
      { step: steps.yaw, base: 110, wave: 'sawtooth' as OscillatorType, cutoff: 900, pan: (steps.yaw / 7) * 1.4 - 0.7 },
      { step: steps.reach, base: 262, wave: 'sawtooth' as OscillatorType, cutoff: 2200, pan: 0 },
      { step: steps.height, base: 587, wave: 'triangle' as OscillatorType, cutoff: 4500, pan: 0 },
    ];
    notes.forEach((n, i) => {
      const t = t0 + i * 0.42;
      const f = n.base * Math.pow(2, scale[Math.max(0, Math.min(7, n.step))]! / 12);
      const osc = ctx.createOscillator();
      osc.type = n.wave;
      osc.frequency.value = f;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = n.cutoff;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.3, t + 0.015);
      g.gain.setValueAtTime(0.3, t + 0.22);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.34);
      const p = ctx.createStereoPanner();
      p.pan.value = n.pan;
      osc.connect(lp).connect(g).connect(p).connect(eng.buses.arm);
      osc.start(t);
      osc.stop(t + 0.36);
    });
  }

  /** The palm lands on something: wood knock (shelf), cushion thud (ottoman), soft fur (cat). */
  /** One petting stroke: a soft fur swish under the palm. */
  stroke(strength = 1): void {
    const eng = this.eng;
    const ctx = eng.ctx;
    const t = ctx.currentTime;
    const n = eng.noiseSource();
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 0.8;
    f.frequency.setValueAtTime(1800, t);
    f.frequency.linearRampToValueAtTime(3200, t + 0.16);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.22 * strength, t + 0.05);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
    n.connect(f).connect(g).connect(eng.buses.arm);
    n.start(t, Math.random());
    n.stop(t + 0.25);
  }

  touch(surface: SurfaceId, strength: number): void {
    const eng = this.eng;
    const ctx = eng.ctx;
    const t = ctx.currentTime;
    const out = ctx.createGain();
    out.gain.value = 0.7 * Math.max(0.25, Math.min(1, strength));
    out.connect(eng.buses.arm);
    const burst = (type: BiquadFilterType, freq: number, q: number, peak: number, attack: number, decay: number): void => {
      const n = eng.noiseSource();
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq;
      f.Q.value = q;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(peak, t + attack);
      g.gain.exponentialRampToValueAtTime(0.001, t + attack + decay);
      n.connect(f).connect(g).connect(out);
      n.start(t, Math.random());
      n.stop(t + attack + decay + 0.05);
    };
    const tone = (from: number, to: number, peak: number, decay: number): void => {
      const o = ctx.createOscillator();
      o.frequency.setValueAtTime(from, t);
      o.frequency.exponentialRampToValueAtTime(to, t + decay);
      const g = ctx.createGain();
      g.gain.setValueAtTime(peak, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + decay);
      o.connect(g).connect(out);
      o.start(t);
      o.stop(t + decay + 0.02);
    };
    if (surface === 'shelf') {
      burst('bandpass', 900, 3, 1.0, 0.002, 0.05);
      tone(240, 170, 0.5, 0.12);
    } else if (surface === 'ottoman') {
      tone(80, 45, 0.9, 0.16);
      burst('lowpass', 300, 0.7, 0.5, 0.004, 0.1);
    } else {
      burst('bandpass', 3200, 0.8, 0.8, 0.04, 0.14); // soft fur "fff"
    }
  }

  /** One-shot mechanical stop: thump + click + short buzzer. */
  clunk(axis: LimitAxis, strength: number, pan: number): void {
    const eng = this.eng;
    const ctx = eng.ctx;
    const t = ctx.currentTime;
    const p = CLUNK_PITCH[axis];
    const s = Math.max(0.3, Math.min(1, strength));

    const out = ctx.createGain();
    out.gain.value = 0.6 * s;
    const panner = ctx.createStereoPanner();
    panner.pan.value = Math.max(-1, Math.min(1, pan)) * 0.7;
    out.connect(panner).connect(eng.buses.arm);

    const thump = ctx.createOscillator();
    thump.frequency.setValueAtTime(110 * p, t);
    thump.frequency.exponentialRampToValueAtTime(45 * p, t + 0.12);
    const tg = ctx.createGain();
    tg.gain.setValueAtTime(1, t);
    tg.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    thump.connect(tg).connect(out);
    thump.start(t);
    thump.stop(t + 0.2);

    const click = eng.noiseSource();
    const cf = ctx.createBiquadFilter();
    cf.type = 'lowpass';
    cf.frequency.value = 1500 * p;
    const cg = ctx.createGain();
    cg.gain.setValueAtTime(0.7, t);
    cg.gain.exponentialRampToValueAtTime(0.001, t + 0.07);
    click.connect(cf).connect(cg).connect(out);
    click.start(t, Math.random());
    click.stop(t + 0.1);

    const buzz = ctx.createOscillator();
    buzz.type = 'square';
    buzz.frequency.value = 160 * p;
    const bf = ctx.createBiquadFilter();
    bf.type = 'lowpass';
    bf.frequency.value = 900;
    const bg = ctx.createGain();
    bg.gain.setValueAtTime(0.12, t);
    bg.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
    buzz.connect(bf).connect(bg).connect(out);
    buzz.start(t);
    buzz.stop(t + 0.16);
  }
}
