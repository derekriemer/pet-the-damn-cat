// Gamepad is the backup input (standard mapping). Untested on hardware so far.
//   Left stick   : X = swing, Y = reach
//   RT / LT      : lower / raise (analog)
//   Right stick  : X = wrist sweep, Y = wrist pitch
//   R3 (press in): hold to straighten the wrist
//   LB (hold)    : fast gear (the default is the gentle fine gear)
//   A            : ping (where is the cat)
//   Y            : where am I (position readout)
//   Back/Select  : move the cat to a new spot (practice)
//   Start        : pause

import { NO_INPUT } from '../sim/arm.ts';
import type { ArmInput } from '../sim/arm.ts';

/** No pad connected: contributes nothing, and does not ask for the fast gear. */
const IDLE: ArmInput = { ...NO_INPUT, fine: true };

const DEADZONE = 0.15;

function shape(v: number): number {
  const m = Math.abs(v);
  if (m < DEADZONE) return 0;
  const x = (m - DEADZONE) / (1 - DEADZONE);
  return Math.sign(v) * Math.pow(x, 1.5);
}

export interface PadReading {
  input: ArmInput;
  startPressed: boolean; // edge
  positionPressed: boolean; // edge
  pingPressed: boolean; // edge
  relocatePressed: boolean; // edge
  idle: boolean; // nothing held: sticks centered, triggers and buttons up
}

export class GamepadInput {
  private startWas = false;
  private yWas = false;
  private aWas = false;
  private backWas = false;

  constructor(onConnect: (id: string) => void, onDisconnect: () => void) {
    window.addEventListener('gamepadconnected', (e) => onConnect(e.gamepad.id));
    window.addEventListener('gamepaddisconnected', () => onDisconnect());
  }

  read(): PadReading {
    const pad = Array.from(navigator.getGamepads?.() ?? []).find((p) => p && p.connected);
    if (!pad) return { input: IDLE, startPressed: false, positionPressed: false, pingPressed: false, relocatePressed: false, idle: true };
    const ax = (i: number): number => pad.axes[i] ?? 0;
    const btn = (i: number): number => pad.buttons[i]?.value ?? 0;
    const start = (pad.buttons[9]?.pressed ?? false) as boolean;
    const startPressed = start && !this.startWas;
    this.startWas = start;
    const y = (pad.buttons[3]?.pressed ?? false) as boolean;
    const positionPressed = y && !this.yWas;
    this.yWas = y;
    const a = (pad.buttons[0]?.pressed ?? false) as boolean;
    const pingPressed = a && !this.aWas;
    this.aWas = a;
    const back = (pad.buttons[8]?.pressed ?? false) as boolean;
    const relocatePressed = back && !this.backWas;
    this.backWas = back;
    const idle = pad.axes.every((v) => Math.abs(v) < DEADZONE) && pad.buttons.every((b) => !b.pressed && b.value < 0.05);
    return {
      input: {
        yaw: shape(ax(0)),
        reach: -shape(ax(1)),
        height: btn(6) - btn(7), // LT raises, RT lowers
        sweep: shape(ax(2)),
        pitch: -shape(ax(3)),
        fine: !((pad.buttons[4]?.pressed ?? false) as boolean),
        centerWrist: (pad.buttons[11]?.pressed ?? false) as boolean,
      },
      startPressed,
      positionPressed,
      pingPressed,
      relocatePressed,
      idle,
    };
  }
}

export function mergeInput(a: ArmInput, b: ArmInput): ArmInput {
  const c = (v: number): number => Math.max(-1, Math.min(1, v));
  return {
    yaw: c(a.yaw + b.yaw),
    reach: c(a.reach + b.reach),
    height: c(a.height + b.height),
    sweep: c(a.sweep + b.sweep),
    pitch: c(a.pitch + b.pitch),
    fine: a.fine && b.fine, // fast if either device asks for fast
    centerWrist: !!(a.centerWrist || b.centerWrist),
  };
}
