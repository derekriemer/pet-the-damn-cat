import { Sim, DT } from './sim/sim.ts';
import { JOINT_IDS, SPECS, SWEEP_RATE, positionSteps } from './sim/arm.ts';
import { describeOffsets } from './sim/world.ts';
import { KeyboardInput } from './input/keyboard.ts';
import { GamepadInput, mergeInput } from './input/gamepad.ts';
import { AudioEngine } from './audio/engine.ts';
import { ArmVoices } from './audio/armVoices.ts';
import type { MotorFrames } from './audio/armVoices.ts';
import { CatVoices } from './audio/cat.ts';
import { AssistVoices } from './audio/assist.ts';
import type { AssistLevel } from './audio/assist.ts';
import { announce, setAnnounceOptions } from './announce.ts';
import { loadSettings, saveSettings } from './settings.ts';
import { buildGlossary } from './glossary.ts';
import type { AudioSet } from './glossary.ts';
import { Tutorial } from './tutorial.ts';
import type { Script } from './tutorial.ts';
import { render } from './render.ts';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

type Mode = 'menu' | 'playing' | 'paused';
let mode: Mode = 'menu';
let sim = new Sim();
const tutorial = new Tutorial();
const settings = loadSettings();

const keyboard = new KeyboardInput();
const gamepad = new GamepadInput(
  () => announce('Gamepad connected. Keyboard still works too.', { key: 'pad', force: true }),
  () => announce('Gamepad disconnected. Keyboard controls still work.', { key: 'pad', force: true }),
);

// ---- audio (created lazily from a user gesture) ----------------------------

let engine: AudioEngine | null = null;
let audio: AudioSet | null = null;

function ensureAudio(): AudioSet {
  if (!engine) {
    engine = new AudioEngine();
    engine.setVolume('master', settings.master);
    engine.setVolume('arm', settings.arm);
    engine.setVolume('cat', settings.cat);
    engine.setVolume('ui', settings.assistVol);
    engine.setMuted(settings.muted);
    audio = { arm: new ArmVoices(engine), cat: new CatVoices(engine), assist: new AssistVoices(engine) };
    audio.assist.level = settings.assist;
  }
  void engine.resume();
  return audio!;
}

// ---- settings UI ------------------------------------------------------------

const volMaster = $<HTMLInputElement>('vol-master');
const volArm = $<HTMLInputElement>('vol-arm');
const volCat = $<HTMLInputElement>('vol-cat');
const volAssist = $<HTMLInputElement>('vol-assist');
const assistSel = $<HTMLSelectElement>('assist');
const muteBox = $<HTMLInputElement>('mute');
const optCaptions = $<HTMLInputElement>('opt-captions');
const optLive = $<HTMLInputElement>('opt-live');
const optSpeech = $<HTMLInputElement>('opt-speech');

const pct = (v: number): string => String(Math.round(v * 100));

function syncSettingsUI(): void {
  volMaster.value = pct(settings.master);
  volArm.value = pct(settings.arm);
  volCat.value = pct(settings.cat);
  volAssist.value = pct(settings.assistVol);
  assistSel.value = settings.assist;
  muteBox.checked = settings.muted;
  optCaptions.checked = settings.captions;
  optLive.checked = settings.liveRegion;
  optSpeech.checked = settings.speech;
  setAnnounceOptions({ captions: settings.captions, liveRegion: settings.liveRegion, speech: settings.speech });
}

function commitSettings(): void {
  settings.master = Number(volMaster.value) / 100;
  settings.arm = Number(volArm.value) / 100;
  settings.cat = Number(volCat.value) / 100;
  settings.assistVol = Number(volAssist.value) / 100;
  settings.assist = assistSel.value as AssistLevel;
  settings.muted = muteBox.checked;
  settings.captions = optCaptions.checked;
  settings.liveRegion = optLive.checked;
  settings.speech = optSpeech.checked;
  engine?.setVolume('master', settings.master);
  engine?.setVolume('arm', settings.arm);
  engine?.setVolume('cat', settings.cat);
  engine?.setVolume('ui', settings.assistVol);
  engine?.setMuted(settings.muted);
  if (audio) audio.assist.level = settings.assist;
  setAnnounceOptions({ captions: settings.captions, liveRegion: settings.liveRegion, speech: settings.speech });
  saveSettings(settings);
}

for (const el of [volMaster, volArm, volCat, volAssist, assistSel, muteBox, optCaptions, optLive, optSpeech]) {
  el.addEventListener('input', commitSettings);
  el.addEventListener('change', commitSettings);
}

function toggleMute(): void {
  muteBox.checked = !muteBox.checked;
  commitSettings();
  announce(settings.muted ? 'Muted.' : 'Sound on.', { key: 'mute', force: true });
}

// ---- mode changes -------------------------------------------------------------

const menu = $('menu');
const gameEl = $('game');
const btnResume = $('btn-resume');

function plural(n: number, unit: string): string {
  return `${n} ${unit}${n === 1 ? '' : 's'}`;
}

function renderStats(): void {
  const s = sim.stats;
  $('stat-time').textContent = plural(Math.round(sim.time), 'second');
  $('stat-dist').textContent = `${s.distance.toFixed(1)} meters`;
  $('stat-speed').textContent = `${s.maxSpeed.toFixed(2)} meters per second`;
  $('stat-limits').textContent = String(s.limitHits);
  $('stat-strokes').textContent = String(s.strokes);
  $('stat-dodges').textContent = String(s.dodges);
  $('stat-pets').textContent = String(s.pets);
}

function startGame(script: Script | null): void {
  ensureAudio();
  sim = new Sim((Math.random() * 2 ** 32) >>> 0);
  tutorial.stop();
  catAssist = script !== 'arm';
  sim.teasing = script === null;
  setMode('playing');
  if (script) tutorial.start(sim, script);
  else announce('Free play. She will tease you: she calls, and if you rush her she dodges and hops to a new spot. Your movement is gentle by default; hold Shift to move fast, but rush her and she will dodge. Escape pauses.', { force: true, key: 'mode' });
}

// Locator aids (beep, alignment clicks) are for cat practice and free play, not arm training.
let catAssist = true;
let readoutTimer: number | undefined;

/**
 * Text that accompanies a sound (position readout, ping) is shown and spoken only
 * AFTER the sound finishes, so speech never competes with the cue itself.
 */
function readoutAfter(text: string, key: string, soundMs: number): void {
  window.clearTimeout(readoutTimer);
  readoutTimer = window.setTimeout(() => announce(text, { key, force: true }), soundMs);
}

function setMode(next: Mode): void {
  mode = next;
  const playing = next === 'playing';
  keyboard.setEnabled(playing);
  menu.hidden = playing;
  gameEl.hidden = next === 'menu';
  btnResume.hidden = next !== 'paused';
  if (playing) {
    (document.activeElement as HTMLElement | null)?.blur();
    gameEl.focus();
  } else {
    window.clearTimeout(readoutTimer);
    audio?.cat.silence();
    audio?.arm.silence(); // motors, holding hum and the machine's electronics hum all stop
    renderStats();
    if (next === 'paused') {
      announce('Paused.', { force: true, key: 'mode' });
      btnResume.focus();
    }
  }
}

$('btn-train').addEventListener('click', () => startGame('arm'));
$('btn-find').addEventListener('click', () => startGame('cat'));
$('btn-free').addEventListener('click', () => startGame(null));
btnResume.addEventListener('click', () => {
  ensureAudio();
  setMode('playing');
  announce('Resumed.', { force: true, key: 'mode' });
});

// ---- player actions ---------------------------------------------------------------

function positionReadout(): void {
  if (mode !== 'playing' || !audio) return;
  const s = positionSteps(sim.arm);
  audio.arm.positionCue(s);
  tutorial.notify('position');
  const side = s.yaw === 3 || s.yaw === 4 ? 'center' : s.yaw < 4 ? 'left' : 'right';
  readoutAfter(`Swing ${s.yaw + 1} of 8, ${side}. Reach ${s.reach + 1} of 8. Height ${s.height + 1} of 8.`, 'position', 1350);
}

function ping(): void {
  if (mode !== 'playing' || !audio) return;
  if (audio.assist.level !== 'full') {
    announce('Ping is turned off in Settings.', { key: 'ping', force: true });
    return;
  }
  const o = sim.catOffsets();
  audio.assist.ping(o);
  tutorial.notify('ping');
  readoutAfter(describeOffsets(o), 'ping', 1500);
}

function moveCat(): void {
  if (mode !== 'playing') return;
  sim.relocateCat();
  tutorial.notify('moved');
}

function togglePause(): void {
  if (mode === 'playing') setMode('paused');
  else if (mode === 'paused') btnResume.click();
}

window.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
  if (e.code === 'Escape') {
    e.preventDefault();
    togglePause();
  } else if (e.code === 'KeyM') {
    toggleMute();
  } else if (mode === 'playing') {
    if (e.code === 'KeyP') positionReadout();
    else if (e.code === 'Space') {
      e.preventDefault();
      ping();
    } else if (e.code === 'KeyN') moveCat();
  }
});

// Every physically held key, for the tutorial's key-up gate (see tutorial.ts).
const heldKeys = new Set<string>();
window.addEventListener('keydown', (e) => heldKeys.add(e.code));
window.addEventListener('keyup', (e) => heldKeys.delete(e.code));
window.addEventListener('blur', () => heldKeys.clear());
let padIdle = true;

document.addEventListener('visibilitychange', () => {
  if (document.hidden && mode === 'playing') setMode('paused');
});

// ---- main loop ----------------------------------------------------------------------

function motorFrames(): MotorFrames {
  const out = {} as MotorFrames;
  for (const id of JOINT_IDS) {
    const j = sim.arm.joints[id];
    out[id] = { vel: j.v / (id === 'sweep' ? SWEEP_RATE : SPECS[id].vMax), load: j.load };
  }
  return out;
}

function updateAudio(a: AudioSet): void {
  const hand = sim.arm.hand;
  const cat = sim.cat;
  const yawPan = sim.arm.joints.yaw.q / SPECS.yaw.max;
  a.arm.update(motorFrames(), sim.arm.push, yawPan);
  a.cat.setPose({
    hx: hand.x, hy: hand.y, hz: hand.z, yaw: hand.yaw,
    cx: cat.x, cy: cat.y, cz: cat.back + 0.05,
  });
  a.cat.purr(sim.purr);
  if (catAssist) a.assist.update(sim.catOffsets());
  for (const e of sim.drainEvents()) {
    switch (e.kind) {
      case 'limit': a.arm.clunk(e.axis, e.strength, yawPan); break;
      case 'meow': a.cat.meow(0.9 + Math.random() * 0.25); break;
      case 'mrrp': a.cat.mrrp(); break;
      case 'bell': a.cat.bell(); break;
      case 'hiss': a.cat.hiss(); break;
      case 'warn': a.cat.hiss(true); break;
      case 'leap': a.cat.jingle(); break;
      case 'land': a.cat.land(e.perch); break;
      case 'stroke': a.arm.stroke(); break;
      case 'touch': a.arm.touch(e.surface, e.strength); break;
      case 'align': if (catAssist) a.assist.tick(e.axis); break;
      case 'lock': if (catAssist) a.assist.lock(); break;
    }
  }
}

const canvas = $<HTMLCanvasElement>('view');
const ctx2d = canvas.getContext('2d')!;
let acc = 0;
let last = performance.now();

function frame(nowMs: number): void {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (nowMs - last) / 1000);
  last = nowMs;

  if (mode === 'playing') {
    acc += dt;
    while (acc >= DT) {
      const pad = gamepad.read();
      padIdle = pad.idle;
      if (pad.startPressed) togglePause();
      if (pad.positionPressed) positionReadout();
      if (pad.pingPressed) ping();
      if (pad.relocatePressed) moveCat();
      sim.step(mergeInput(keyboard.read(DT), pad.input));
      acc -= DT;
    }
    tutorial.update(sim, heldKeys.size === 0 && padIdle);
  } else if (mode === 'paused') {
    if (gamepad.read().startPressed) togglePause(); // Start resumes too
  }

  if (mode !== 'menu') render(ctx2d, sim, canvas.width, canvas.height);
  if (mode === 'playing' && audio) updateAudio(audio); // last: a failure here must not blank the picture
}

// ---- init -----------------------------------------------------------------------------

syncSettingsUI();
buildGlossary($('glossary'), ensureAudio);
renderStats();
requestAnimationFrame(frame);

// Test hook: lets the headless smoke test read simulation state. Not used by the game.
Object.defineProperty(window, '__game', { get: () => ({ sim, mode }) });
