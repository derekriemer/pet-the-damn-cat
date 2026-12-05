// Keyboard is the primary input. Digital keys are slew-limited so they feel
// like a (slightly sluggish) analog stick instead of a switch.

import type { ArmInput } from '../sim/arm.ts';

const GAME_KEYS = new Set([
  'KeyA', 'KeyD', 'KeyW', 'KeyS', 'KeyR', 'KeyF',
  'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown',
  'ShiftLeft', 'ShiftRight', 'KeyC',
]);

const RAMP_UP = 7; // axis units per second toward a pressed key
const RAMP_DOWN = 10; // ... and back to center on release

export class KeyboardInput {
  private enabled = false;
  private down = new Set<string>();
  private axes = { yaw: 0, reach: 0, height: 0, sweep: 0, pitch: 0 };

  constructor() {
    window.addEventListener('keydown', (e) => {
      if (!this.enabled || e.ctrlKey || e.metaKey || e.altKey) return;
      if (GAME_KEYS.has(e.code)) {
        e.preventDefault();
        this.down.add(e.code);
      }
    });
    window.addEventListener('keyup', (e) => this.down.delete(e.code));
    window.addEventListener('blur', () => this.down.clear());
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (!on) this.down.clear();
  }

  private key(neg: string, pos: string): number {
    return (this.down.has(pos) ? 1 : 0) - (this.down.has(neg) ? 1 : 0);
  }

  private slew(cur: number, target: number, dt: number): number {
    const rate = target === 0 || Math.sign(target) !== Math.sign(cur) ? RAMP_DOWN : RAMP_UP;
    const d = target - cur;
    return cur + Math.max(-rate * dt, Math.min(rate * dt, d));
  }

  read(dt: number): ArmInput {
    const a = this.axes;
    a.yaw = this.slew(a.yaw, this.key('KeyA', 'KeyD'), dt);
    a.reach = this.slew(a.reach, this.key('KeyS', 'KeyW'), dt);
    a.height = this.slew(a.height, this.key('KeyF', 'KeyR'), dt);
    a.sweep = this.slew(a.sweep, this.key('ArrowLeft', 'ArrowRight'), dt);
    a.pitch = this.slew(a.pitch, this.key('ArrowDown', 'ArrowUp'), dt);
    return { ...a, fine: !(this.down.has('ShiftLeft') || this.down.has('ShiftRight')), centerWrist: this.down.has('KeyC') };
  }
}
