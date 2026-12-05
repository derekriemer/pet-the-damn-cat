// The cat's voice and where it comes from.
//
// The Web Audio listener sits on the HAND, facing along the arm's yaw, so the
// cat's pan, loudness and brightness are all relative to what you are steering.
// HRTF alone is weak for front/back and height, so on top of it:
//   - sound gets duller with distance, and extra dull when the cat is BEHIND the hand
//   - the precise cues come from the ping and the close-range beep (assist.ts)
//
// Audio frame: x right, y up, -z forward. Sim frame: x right, y forward, z up.

import type { AudioEngine } from './engine.ts';
import type { PerchId } from '../sim/world.ts';
import { virtualSource } from './spatial.ts';
import type { Pose } from './spatial.ts';

export type { Pose };

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

export class CatVoices {
  private eng: AudioEngine;
  private input: GainNode;
  private lp: BiquadFilterNode;
  private panner: PannerNode;
  private purrGain: GainNode | null = null;
  private purrOsc: OscillatorNode | null = null;

  constructor(eng: AudioEngine) {
    this.eng = eng;
    const ctx = eng.ctx;
    this.input = ctx.createGain();
    this.lp = ctx.createBiquadFilter();
    this.lp.type = 'lowpass';
    this.lp.frequency.value = 6000;
    this.panner = ctx.createPanner();
    this.panner.panningModel = 'HRTF';
    this.panner.distanceModel = 'inverse';
    this.panner.refDistance = 0.35;
    this.panner.rolloffFactor = 0.5;
    this.panner.maxDistance = 20;
    this.input.connect(this.lp).connect(this.panner).connect(eng.buses.cat);
  }

  private lastCat: { x: number; y: number; z: number } | null = null;

  /**
   * Update where the hand and the cat are. Movement is smoothed over a few frames, but a JUMP
   * (she hops, or a demo places her somewhere new) is applied at once, so the sound that
   * follows already comes from the right place instead of gliding in from the old one.
   */
  setPose(p: Pose, snap = false): void {
    const t = this.eng.ctx.currentTime;
    const L = this.eng.ctx.listener;
    const jumped = this.lastCat !== null && Math.hypot(p.cx - this.lastCat.x, p.cy - this.lastCat.y, p.cz - this.lastCat.z) > 0.15;
    this.lastCat = { x: p.cx, y: p.cy, z: p.cz };
    const now = snap || jumped;
    const set = (param: AudioParam, v: number): void => {
      if (now) {
        param.cancelScheduledValues(t);
        param.setValueAtTime(v, t);
      } else param.setTargetAtTime(v, t, 0.02);
    };
    const fx = Math.sin(p.yaw);
    const fz = -Math.cos(p.yaw);
    // Firefox lacks AudioListener.positionX/forwardX/... and may lack PannerNode.positionX,
    // so fall back to the older setPosition/setOrientation methods every browser has.
    if (L.positionX) {
      set(L.positionX, p.hx);
      set(L.positionY, p.hz);
      set(L.positionZ, -p.hy);
      set(L.forwardX, fx);
      set(L.forwardY, 0);
      set(L.forwardZ, fz);
      set(L.upX, 0);
      set(L.upY, 1);
      set(L.upZ, 0);
    } else {
      L.setPosition(p.hx, p.hz, -p.hy);
      L.setOrientation(fx, 0, fz, 0, 1, 0);
    }
    // Panner position: where she is, except centered when the hand is on her (see spatial.ts).
    const v = virtualSource(p);
    if (this.panner.positionX) {
      set(this.panner.positionX, v.x);
      set(this.panner.positionY, v.z);
      set(this.panner.positionZ, -v.y);
    } else {
      this.panner.setPosition(v.x, v.z, -v.y);
    }

    const dx = p.cx - p.hx;
    const dy = p.cy - p.hy;
    const dz = p.cz - p.hz;
    const dist = Math.hypot(dx, dy, dz);
    const forward = dx * Math.sin(p.yaw) + dy * Math.cos(p.yaw); // + = ahead of the hand
    const behind = clamp(-forward / 0.4, 0, 1);
    const cutoff = clamp((14000 / (1 + 1.2 * dist)) * (1 - 0.55 * behind), 900, 14000);
    if (now) {
      this.lp.frequency.cancelScheduledValues(t);
      this.lp.frequency.setValueAtTime(cutoff, t);
    } else this.lp.frequency.setTargetAtTime(cutoff, t, 0.05);
  }

  /**
   * "mee-ow": a sawtooth through gliding vowel formants, with vibrato and breath.
   * Higher and shorter than a yowl (about 640 Hz, half a second), with strong
   * upper formants so the vowel is bright. Pitch rises then falls.
   */
  meow(pitch = 1): void {
    const eng = this.eng;
    const ctx = eng.ctx;
    const t = ctx.currentTime + 0.01;
    const dur = MEOW.dur;
    const f0 = MEOW.pitchHz * pitch;

    const src = ctx.createOscillator();
    src.type = 'sawtooth';
    src.frequency.setValueAtTime(f0 * 0.9, t);
    src.frequency.linearRampToValueAtTime(f0 * 1.3, t + dur * 0.3);
    src.frequency.linearRampToValueAtTime(f0 * 0.85, t + dur);
    const vib = ctx.createOscillator();
    vib.frequency.value = 6.5;
    const vibDepth = ctx.createGain();
    vibDepth.gain.value = f0 * 0.02;
    vib.connect(vibDepth).connect(src.frequency);

    // Cut the low thickness that reads as a yowl.
    const hpf = ctx.createBiquadFilter();
    hpf.type = 'highpass';
    hpf.frequency.value = 300;
    src.connect(hpf);

    const sum = ctx.createGain();
    sum.gain.setValueAtTime(0, t);
    sum.gain.linearRampToValueAtTime(LEVEL.meow, t + 0.05);
    sum.gain.setValueAtTime(LEVEL.meow, t + dur - 0.15);
    sum.gain.exponentialRampToValueAtTime(0.001, t + dur + 0.04);

    // Vowel glide from "ee" (low F1, high F2) to "ow" (higher F1, lower F2).
    // The upper formants are strong, so there is plenty of energy above 2 kHz.
    const formants: [number, number, number, number][] = [
      [400, 850, 700, 1.0],
      [2500, 1500, 1200, 0.9],
      [3700, 3300, 3000, 0.6],
    ];
    for (const [a, b, c, gain] of formants) {
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 3;
      bp.frequency.setValueAtTime(a, t);
      bp.frequency.linearRampToValueAtTime(b, t + dur * 0.5);
      bp.frequency.linearRampToValueAtTime(c, t + dur);
      const g = ctx.createGain();
      g.gain.value = gain;
      hpf.connect(bp).connect(g).connect(sum);
    }

    // Breath: airy noise up high.
    const breath = eng.noiseSource();
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 3500;
    const bg = ctx.createGain();
    bg.gain.value = MEOW.breath;
    breath.connect(hp).connect(bg).connect(sum);

    // A little shelf lift on the highs overall.
    const shelf = ctx.createBiquadFilter();
    shelf.type = 'highshelf';
    shelf.frequency.value = 2500;
    shelf.gain.value = MEOW.shelfDb;
    sum.connect(shelf).connect(this.input);

    const end = t + dur + 0.1;
    for (const n of [src, vib, breath]) {
      n.start(t);
      n.stop(end);
    }
  }

  /**
   * Continuous purr: a low sawtooth, pulsed about 25 times a second, through a lowpass.
   * Call every frame with her 0..1 enjoyment; at 0 it is silent.
   */
  purr(level: number): void {
    const ctx = this.eng.ctx;
    const t = ctx.currentTime;
    if (!this.purrGain) {
      if (level <= 0.001) return;
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = 62;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 420;
      const pulse = ctx.createGain();
      pulse.gain.value = 0.5;
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 25;
      const depth = ctx.createGain();
      depth.gain.value = 0.5;
      lfo.connect(depth).connect(pulse.gain);
      const out = ctx.createGain();
      out.gain.value = 0;
      osc.connect(lp).connect(pulse).connect(out).connect(this.input);
      osc.start();
      lfo.start();
      this.purrGain = out;
      this.purrOsc = osc;
    }
    this.purrGain.gain.setTargetAtTime(LEVEL.purr * level * level, t, 0.06);
    this.purrOsc!.frequency.setTargetAtTime(58 + 14 * level, t, 0.1);
  }

  /** Stop everything continuous (pause, menu). */
  silence(): void {
    this.purrGain?.gain.setTargetAtTime(0, this.eng.ctx.currentTime, 0.02);
  }

  /**
   * "mrrp?": the short, rising chirp a cat makes when greeting you. Built like the meow (a
   * sawtooth through vowel formants, so it has a throat) but short, rising in pitch, and with a
   * soft rolled-r flutter in the amplitude. Pure oscillators (triangle through a fast hard
   * tremolo) just sound like a synthesizer glitch.
   */
  mrrp(): void {
    const eng = this.eng;
    const ctx = eng.ctx;
    const t = ctx.currentTime + 0.01;
    const dur = MRRP.dur;
    const f0 = MRRP.pitchHz * (0.95 + Math.random() * 0.1);

    const src = ctx.createOscillator();
    src.type = 'sawtooth';
    src.frequency.setValueAtTime(f0, t);
    src.frequency.linearRampToValueAtTime(f0 * 1.35, t + dur * 0.8);
    src.frequency.linearRampToValueAtTime(f0 * 1.2, t + dur);
    // Irregular little pitch wobble (a steady vibrato sounds synthetic).
    const wob = ctx.createOscillator();
    wob.frequency.value = 17;
    const wobDepth = ctx.createGain();
    wobDepth.gain.value = f0 * 0.035;
    wob.connect(wobDepth).connect(src.frequency);

    const hpf = ctx.createBiquadFilter();
    hpf.type = 'highpass';
    hpf.frequency.value = 280;
    src.connect(hpf);

    // The rolled r: a soft pulse in the loudness, not a hard on-off.
    const flutter = ctx.createGain();
    flutter.gain.value = 0.62;
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = MRRP.rollHz;
    const lfoDepth = ctx.createGain();
    lfoDepth.gain.value = 0.38;
    lfo.connect(lfoDepth).connect(flutter.gain);

    const sum = ctx.createGain();
    sum.gain.setValueAtTime(0, t);
    sum.gain.linearRampToValueAtTime(LEVEL.mrrp, t + 0.03);
    sum.gain.setValueAtTime(LEVEL.mrrp, t + dur - 0.07);
    sum.gain.exponentialRampToValueAtTime(0.001, t + dur + 0.03);

    // A closed "rr" opening to "ee": formants glide up with the pitch.
    const formants: [number, number, number][] = [
      [500, 700, 1.0],
      [1700, 2300, 0.9],
      [3200, 3500, 0.5],
    ];
    for (const [a, b, gain] of formants) {
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 3;
      bp.frequency.setValueAtTime(a, t);
      bp.frequency.linearRampToValueAtTime(b, t + dur);
      const g = ctx.createGain();
      g.gain.value = gain;
      hpf.connect(bp).connect(g).connect(flutter);
    }
    flutter.connect(sum);

    const breath = eng.noiseSource();
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 3500;
    const bg = ctx.createGain();
    bg.gain.value = 0.03;
    breath.connect(hp).connect(bg).connect(sum);

    sum.connect(this.input);
    const end = t + dur + 0.08;
    for (const n of [src, wob, lfo, breath]) {
      n.start(t);
      n.stop(end);
    }
  }

  /**
   * A hiss: she is annoyed. Smooth, steady, bright breath ("sss-hah") with a soft start and a
   * long fade, plus a faint throaty rasp underneath. No flutter: any amplitude wobble in noise
   * sounds like raking leaves.
   */
  hiss(warning = false): void {
    const eng = this.eng;
    const ctx = eng.ctx;
    const t = ctx.currentTime + 0.01;
    const dur = warning ? 0.38 : 0.8; // a warning is a short, lower "sss" with a growl
    const env = ctx.createGain();
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(LEVEL.hiss * (warning ? 0.7 : 1), t + 0.06);
    env.gain.setValueAtTime(LEVEL.hiss * (warning ? 0.7 : 1), t + (warning ? 0.14 : 0.25));
    env.gain.linearRampToValueAtTime(LEVEL.hiss * (warning ? 0.3 : 0.5), t + (warning ? 0.26 : 0.55));
    env.gain.exponentialRampToValueAtTime(0.001, t + dur);

    // Broad bright band: high-passed noise with a gentle lift around 6 kHz.
    const n = eng.noiseSource();
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 1100;
    hp.Q.value = 0.5;
    const peak = ctx.createBiquadFilter();
    peak.type = 'peaking';
    peak.frequency.value = 3200;
    peak.Q.value = 0.7;
    peak.gain.value = 5;
    // Roll off the very top so it is a breathy hiss, not a sizzle.
    const top = ctx.createBiquadFilter();
    top.type = 'lowpass';
    top.frequency.value = 6500;
    n.connect(hp).connect(peak).connect(top).connect(env);

    // Throaty rasp: low noise through a vowel-like band, kept quiet.
    const r = eng.noiseSource();
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1000, t);
    bp.frequency.linearRampToValueAtTime(650, t + dur);
    bp.Q.value = 1.5;
    const rg = ctx.createGain();
    rg.gain.value = warning ? 0.9 : 0.5; // the warning is more growl than breath
    r.connect(bp).connect(rg).connect(env);

    env.connect(this.input);
    for (const src of [n, r]) {
      src.start(t, Math.random());
      src.stop(t + dur + 0.05);
    }
  }

  /** Collar bell: a quick three-part jingle of inharmonic partials. */
  bell(): void {
    const ctx = this.eng.ctx;
    const t0 = ctx.currentTime + 0.01;
    const strikes = [0, 0.07 + Math.random() * 0.03, 0.15 + Math.random() * 0.04];
    for (const dt of strikes) {
      const t = t0 + dt;
      for (const [f, g] of [[2637, 1], [3800, 0.6], [5200, 0.3]] as const) {
        const o = ctx.createOscillator();
        o.frequency.value = f * (1 + (Math.random() - 0.5) * 0.02);
        const env = ctx.createGain();
        env.gain.setValueAtTime(LEVEL.bell * g, t);
        env.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
        o.connect(env).connect(this.input);
        o.start(t);
        o.stop(t + 0.3);
      }
    }
  }

  /** The collar bell jingling as she leaps: a quick run of strikes that fades as she lands. */
  jingle(): void {
    const ctx = this.eng.ctx;
    const t0 = ctx.currentTime + 0.01;
    let at = 0;
    for (let i = 0; at < 0.34; i++) {
      const t = t0 + at;
      const amp = LEVEL.bell * (1 - at / 0.5) * (0.7 + Math.random() * 0.3);
      for (const [f, g] of [[2637, 1], [3800, 0.6], [5200, 0.3]] as const) {
        const o = ctx.createOscillator();
        o.frequency.value = f * (1 + (Math.random() - 0.5) * 0.03);
        const env = ctx.createGain();
        env.gain.setValueAtTime(amp * g, t);
        env.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
        o.connect(env).connect(this.input);
        o.start(t);
        o.stop(t + 0.14);
      }
      at += 0.04 + Math.random() * 0.035;
    }
  }

  /** She lands on a perch: the surface tells you which one (and so how high). */
  land(perch: PerchId): void {
    const eng = this.eng;
    const ctx = eng.ctx;
    const t = ctx.currentTime + 0.01;
    const noise = (type: BiquadFilterType, freq: number, peak: number, decay: number): void => {
      const n = eng.noiseSource();
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq;
      f.Q.value = 1.5;
      const g = ctx.createGain();
      g.gain.setValueAtTime(peak, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + decay);
      n.connect(f).connect(g).connect(this.input);
      n.start(t, Math.random());
      n.stop(t + decay + 0.05);
    };
    const tone = (from: number, to: number, peak: number, decay: number): void => {
      const o = ctx.createOscillator();
      o.frequency.setValueAtTime(from, t);
      o.frequency.exponentialRampToValueAtTime(to, t + decay);
      const g = ctx.createGain();
      g.gain.setValueAtTime(peak, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + decay);
      o.connect(g).connect(this.input);
      o.start(t);
      o.stop(t + decay + 0.02);
    };
    // Low thumps alone are hard to hear (small speakers, and the ear is dull down there), so each
    // landing also gets a short mid-range "pad" of noise that carries the sound.
    if (perch === 'rug') {
      // Soft carpet: no pitched thump (that reads as a drum), just a muffled, slightly
      // scuffy "fwup" of noise with a soft attack.
      const n = eng.noiseSource();
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(1400, t);
      lp.frequency.exponentialRampToValueAtTime(350, t + 0.16);
      lp.Q.value = 0.4;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(LEVEL.land * 1.6, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
      n.connect(lp).connect(g).connect(this.input);
      n.start(t, Math.random());
      n.stop(t + 0.22);
    } else if (perch === 'ottoman') {
      // Cushion: a deep, round thud with a pitch drop, clearly lower and longer than the rug.
      tone(75, 36, LEVEL.land * 1.1, 0.3);
      noise('lowpass', 220, LEVEL.land * 0.5, 0.18);
    } else {
      noise('bandpass', 900, LEVEL.land * 1.2, 0.05);
      tone(220, 160, LEVEL.land * 0.6, 0.12);
    }
  }
}

// Meow character. Raise pitchHz for a squeakier cat, dur for a longer one; breath and
// shelfDb add air and brightness (too much reads as hiss). Check with `npm run audio-check`.
const MEOW = { pitchHz: 640, dur: 0.5, breath: 0.05, shelfDb: 3 };

// Per-voice level trims, tuned with `npm run audio-check`.
const LEVEL = { meow: 1.4, mrrp: 1.3, bell: 0.4, land: 1.8, purr: 0.2, hiss: 0.5 };

// Chirp character: pitch, length, and how fast the rolled r flutters.
const MRRP = { pitchHz: 420, dur: 0.26, rollHz: 22 };
