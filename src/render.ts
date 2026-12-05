// Optional debug/visual view. The game never depends on it.
// Left: top-down view. Right: side view.

import { GEOM, WORKSPACE, SPECS } from './sim/arm.ts';
import type { Sim } from './sim/sim.ts';
import { CAT_RADIUS, PERCHES } from './sim/world.ts';

const BG = '#14161c';
const GRID = '#2a2f3a';
const WALL = '#6b7385';
const ARM = '#f2b134';
const HAND = '#ffffff';
const TEXT = '#c8cedb';
const CAT = '#e8845a';

export function render(c: CanvasRenderingContext2D, sim: Sim, w: number, h: number): void {
  c.fillStyle = BG;
  c.fillRect(0, 0, w, h);
  const half = w / 2;
  topDown(c, sim, half, h);
  side(c, sim, half, h);
  c.strokeStyle = GRID;
  c.beginPath();
  c.moveTo(half, 0);
  c.lineTo(half, h);
  c.stroke();
}

function topDown(c: CanvasRenderingContext2D, sim: Sim, w: number, h: number): void {
  const s = Math.min(w / 2.6, h / 1.6);
  const ox = w / 2;
  const oy = h * 0.82;
  const px = (x: number): number => ox + x * s;
  const py = (y: number): number => oy - y * s;
  const arm = sim.arm;

  c.fillStyle = TEXT;
  c.font = '14px sans-serif';
  c.fillText('Top view', 10, 20);

  // Reachable sector.
  c.strokeStyle = WALL;
  c.lineWidth = 1;
  c.beginPath();
  for (const r of [WORKSPACE.rMin, WORKSPACE.rMax]) {
    for (let a = SPECS.yaw.min; a <= SPECS.yaw.max + 1e-9; a += 0.05) {
      const x = px(r * Math.sin(a));
      const y = py(r * Math.cos(a));
      if (a === SPECS.yaw.min) c.moveTo(x, y);
      else c.lineTo(x, y);
    }
  }
  for (const a of [SPECS.yaw.min, SPECS.yaw.max]) {
    c.moveTo(px(WORKSPACE.rMin * Math.sin(a)), py(WORKSPACE.rMin * Math.cos(a)));
    c.lineTo(px(WORKSPACE.rMax * Math.sin(a)), py(WORKSPACE.rMax * Math.cos(a)));
  }
  c.stroke();

  // Furniture and the cat.
  c.fillStyle = '#2a2f3a';
  for (const p of PERCHES) {
    if (p.id === 'rug') continue;
    c.fillRect(px(p.cx - p.hx), py(p.cy + p.hy), p.hx * 2 * s, p.hy * 2 * s);
    c.fillStyle = TEXT;
    c.font = '12px sans-serif';
    c.fillText(p.label, px(p.cx - p.hx) + 4, py(p.cy + p.hy) + 14);
    c.fillStyle = '#2a2f3a';
  }
  c.fillStyle = CAT;
  c.beginPath();
  c.arc(px(sim.cat.x), py(sim.cat.y), CAT_RADIUS * s, 0, Math.PI * 2);
  c.fill();

  // Arm: base -> elbow -> wrist, projected onto the floor.
  const yaw = arm.joints.yaw.q;
  const elbowR = GEOM.L1 * Math.cos(arm.joints.shoulder.q);
  c.strokeStyle = ARM;
  c.lineWidth = 6;
  c.lineCap = 'round';
  c.beginPath();
  c.moveTo(px(0), py(0));
  c.lineTo(px(elbowR * Math.sin(yaw)), py(elbowR * Math.cos(yaw)));
  c.lineTo(px(arm.hand.r * Math.sin(yaw)), py(arm.hand.r * Math.cos(yaw)));
  c.lineTo(px(arm.hand.x), py(arm.hand.y));
  c.stroke();

  c.fillStyle = HAND;
  c.beginPath();
  c.arc(px(arm.hand.x), py(arm.hand.y), 7, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = WALL;
  c.beginPath();
  c.arc(px(0), py(0), 9, 0, Math.PI * 2);
  c.fill();
}

function side(c: CanvasRenderingContext2D, sim: Sim, w: number, h: number): void {
  const left = w; // this panel starts at x = w
  const s = Math.min(w / 1.7, h / 1.3);
  const ox = left + w * 0.12;
  const oy = h * 0.9;
  const px = (r: number): number => ox + r * s;
  const py = (z: number): number => oy - z * s;
  const arm = sim.arm;

  c.fillStyle = TEXT;
  c.font = '14px sans-serif';
  c.fillText('Side view', left + 10, 20);

  // Floor and workspace box.
  c.strokeStyle = WALL;
  c.lineWidth = 1;
  c.beginPath();
  c.moveTo(left + 10, py(0));
  c.lineTo(left + w - 10, py(0));
  c.stroke();
  c.setLineDash([4, 4]);
  c.strokeRect(px(WORKSPACE.rMin), py(WORKSPACE.zMax), (WORKSPACE.rMax - WORKSPACE.rMin) * s, (WORKSPACE.zMax - WORKSPACE.zMin) * s);
  c.setLineDash([]);

  // The cat, seen from the side: a dot at her back, on a short line for her perch.
  const catR = Math.hypot(sim.cat.x, sim.cat.y);
  const perchTop = sim.cat.back - 0.22;
  c.strokeStyle = '#2a2f3a';
  c.lineWidth = 6;
  c.beginPath();
  c.moveTo(px(catR - 0.15), py(perchTop));
  c.lineTo(px(catR + 0.15), py(perchTop));
  c.stroke();
  c.fillStyle = CAT;
  c.beginPath();
  c.arc(px(catR), py(sim.cat.back - 0.06), 0.1 * s, 0, Math.PI * 2);
  c.fill();

  const q1 = arm.joints.shoulder.q;
  const q2 = arm.joints.elbow.q;
  const ex = GEOM.L1 * Math.cos(q1);
  const ez = GEOM.zs + GEOM.L1 * Math.sin(q1);
  const wx = ex + GEOM.L2 * Math.cos(q1 + q2);
  const wz = ez + GEOM.L2 * Math.sin(q1 + q2);

  c.strokeStyle = ARM;
  c.lineWidth = 8;
  c.lineCap = 'round';
  c.beginPath();
  c.moveTo(px(0), py(GEOM.zs));
  c.lineTo(px(ex), py(ez));
  c.lineTo(px(wx), py(wz));
  c.stroke();

  // Palm: a short bar hanging below the wrist, tilted by wrist pitch.
  const tilt = arm.joints.pitch.q;
  c.strokeStyle = HAND;
  c.lineWidth = 5;
  c.beginPath();
  c.moveTo(px(wx), py(wz));
  c.lineTo(px(arm.hand.r), py(arm.hand.z));
  c.stroke();
  c.lineWidth = 6;
  c.beginPath();
  c.moveTo(px(arm.hand.r - 0.07 * Math.cos(tilt)), py(arm.hand.z - 0.07 * Math.sin(tilt)));
  c.lineTo(px(arm.hand.r + 0.07 * Math.cos(tilt)), py(arm.hand.z + 0.07 * Math.sin(tilt)));
  c.stroke();

  c.fillStyle = WALL;
  c.beginPath();
  c.arc(px(0), py(GEOM.zs), 9, 0, Math.PI * 2);
  c.fill();
}
