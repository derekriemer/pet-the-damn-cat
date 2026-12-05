// Audio graph shared by every sound in the game:
//
//   voices -> bus (arm | cat | ui) -> master gain (mute) -> limiter -> speakers
//
// Created lazily from a user gesture (browser autoplay policy).

export type BusName = 'arm' | 'cat' | 'ui';

export class AudioEngine {
  readonly ctx: AudioContext;
  readonly buses: Record<BusName, GainNode>;
  readonly noise: AudioBuffer;
  private master: GainNode;
  private volumes: Record<'master' | BusName, number> = { master: 0.7, arm: 0.8, cat: 0.8, ui: 0.8 };
  private muted = false;

  constructor() {
    this.ctx = new AudioContext({ latencyHint: 'interactive' });
    const ctx = this.ctx;

    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -10;
    limiter.knee.value = 6;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.12;
    limiter.connect(ctx.destination);

    this.master = ctx.createGain();
    this.master.connect(limiter);

    // Voices are synthesized conservatively; this trim (+6 dB) brings the default
    // slider positions to a comfortable level while the limiter guards the top.
    const trim = ctx.createGain();
    trim.gain.value = 2;
    trim.connect(this.master);
    const mkBus = (): GainNode => {
      const g = ctx.createGain();
      g.connect(trim);
      return g;
    };
    this.buses = { arm: mkBus(), cat: mkBus(), ui: mkBus() };

    // Two seconds of looping white noise, shared by every noise-based voice.
    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

    this.applyGains();
  }

  async resume(): Promise<void> {
    if (this.ctx.state !== 'running') await this.ctx.resume();
  }

  setVolume(name: 'master' | BusName, v: number): void {
    this.volumes[name] = Math.max(0, Math.min(1, v));
    this.applyGains();
  }

  setMuted(m: boolean): void {
    this.muted = m;
    this.applyGains();
  }

  noiseSource(): AudioBufferSourceNode {
    const s = this.ctx.createBufferSource();
    s.buffer = this.noise;
    s.loop = true;
    return s;
  }

  private applyGains(): void {
    const t = this.ctx.currentTime;
    // Squared slider curve: closer to perceived loudness than linear.
    const g = (v: number): number => v * v;
    this.master.gain.setTargetAtTime(this.muted ? 0 : g(this.volumes.master), t, 0.03);
    for (const name of ['arm', 'cat', 'ui'] as const) {
      this.buses[name].gain.setTargetAtTime(g(this.volumes[name]), t, 0.03);
    }
  }
}
