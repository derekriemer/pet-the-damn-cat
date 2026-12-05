// Headless-browser smoke test. Usage: npm run smoke  (dev server must be on :5173)
// Catches runtime errors the typechecker cannot, and drives the game through real key events.
import { chromium } from 'playwright';

const URL = process.env.URL ?? 'http://127.0.0.1:5173/';
const errors = [];
let failed = false;
const check = (ok, msg) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`);
  if (!ok) failed = true;
};

const browser = await chromium.launch();
const page = await browser.newPage();
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => {
  if (m.type() === 'error' || m.type() === 'warning') errors.push(`console.${m.type()}: ${m.text()}`);
});
await page.addInitScript(() => {
  const Orig = window.AudioContext;
  window.__ctxs = [];
  window.AudioContext = class extends Orig {
    constructor(...a) {
      super(...a);
      window.__ctxs.push(this);
    }
  };
});

const caption = async () => (await page.locator('#caption').textContent()) ?? '';
const hold = async (code, ms) => {
  await page.keyboard.down(code);
  await page.waitForTimeout(ms);
  await page.keyboard.up(code);
};
const offsets = () => page.evaluate(() => window.__game.sim.catOffsets());

/** Steer the real arm with real key events until done(offsets) or timeout. */
async function steer(maxMs, done) {
  const held = new Set();
  const set = async (code, on) => {
    if (on && !held.has(code)) {
      await page.keyboard.down(code);
      held.add(code);
    } else if (!on && held.has(code)) {
      await page.keyboard.up(code);
      held.delete(code);
    }
  };
  const t0 = Date.now();
  let o = await offsets();
  while (Date.now() - t0 < maxMs && !done(o)) {
    const near = Math.abs(o.dyaw) < 0.15 && Math.abs(o.dr) < 0.15 && Math.abs(o.dz) < 0.15;
    await set('ShiftLeft', near);
    await set('KeyD', o.dyaw > 0.04);
    await set('KeyA', o.dyaw < -0.04);
    await set('KeyW', o.dr > 0.04);
    await set('KeyS', o.dr < -0.04);
    await set('KeyR', o.dz > 0.04);
    await set('KeyF', o.dz < -0.04);
    await page.waitForTimeout(40);
    o = await offsets();
  }
  for (const c of [...held]) await set(c, false);
  return o;
}

await page.goto(URL);
check((await page.title()) === 'Pet the Damn Cat', 'page loads');

// Glossary: every button must play without throwing.
const glossary = page.locator('#glossary button');
const n = await glossary.count();
check(n >= 35, `glossary has ${n} buttons`);
for (let i = 0; i < n; i++) {
  await glossary.nth(i).click();
  await page.waitForTimeout(100);
}
check(await page.evaluate(() => window.__ctxs.length === 1), 'exactly one AudioContext');
check(await page.evaluate(() => window.__ctxs[0].state === 'running'), 'AudioContext is running');

// ---- arm training ----
await page.click('#btn-train');
check(await page.locator('#menu').isHidden(), 'menu hides while playing');
check(/Step 1 of 11/.test(await caption()), 'arm tutorial step 1 announced');
await page.waitForTimeout(150);
check(/Step 1 of 11/.test((await page.locator('#live').textContent()) ?? ''), 'live region received the message');
// Key-up gate: succeeding while a key is still held must NOT advance (a screen reader
// stops speaking on key down, so the next instruction would be cut off).
await page.keyboard.down('KeyD');
await page.waitForTimeout(3500);
const yawNow = await page.evaluate(() => window.__game.sim.arm.joints.yaw.q);
check(yawNow > 0.35, `step 1 goal is met while D is still held (yaw ${yawNow.toFixed(2)})`);
check(/Step 1 of 11/.test(await caption()), 'step does NOT advance while the key is held');
await page.keyboard.up('KeyD');
await page.waitForTimeout(700);
check(/Step 2 of 11/.test(await caption()), 'step advances after the key is released');
await hold('KeyA', 6000);
await page.waitForTimeout(700);
check(/Step 3 of 11/.test(await caption()), 'swinging left advances to step 3 after release');
await hold('KeyW', 6000);
await page.waitForTimeout(700);
check(/Step 4 of 11/.test(await caption()), 'extending advances to step 4 after release');

// Position readout: text must appear only AFTER the sounds finish.
await page.keyboard.press('KeyP');
await page.waitForTimeout(300);
check(!/Swing \d of 8/.test(await caption()), 'position text is NOT shown while its sounds play');
await page.waitForTimeout(1500);
check(/Swing \d of 8.*Reach \d of 8.*Height \d of 8/.test(await caption()), 'position text appears after the sounds end');

await hold('KeyW', 6000); // push into the wall
await hold('ArrowRight', 300);
await hold('ArrowUp', 300);

// Pause / resume / mute.
await page.keyboard.press('Escape');
check(await page.locator('#menu').isVisible(), 'Escape pauses and shows the menu');
check(Number(await page.locator('#stat-limits').textContent()) >= 1, 'stats show limit hits');
await page.keyboard.press('KeyM');
check(await page.locator('#mute').isChecked(), 'M mutes');
await page.keyboard.press('KeyM');

// ---- find the cat ----
await page.click('#btn-find');
check(/Step 1 of 6/.test(await caption()), 'cat practice starts at step 1 of 6');
await page.keyboard.press('Space');
await page.waitForTimeout(300);
check(!/Swing: /.test(await caption()), 'ping text is NOT shown while the ping plays');
await page.waitForTimeout(1700);
check(/Swing: .*Reach: .*Height: /.test(await caption()), 'ping text appears after the ping ends');

const final = await steer(30000, (o) => Math.abs(o.dyaw) < 0.06 && Math.abs(o.dr) < 0.05 && Math.abs(o.dz) < 0.04);
check(
  Math.abs(final.dyaw) < 0.08 && Math.abs(final.dr) < 0.07 && Math.abs(final.dz) < 0.06,
  `steering by real keys lines the hand up on the cat (dyaw ${final.dyaw.toFixed(3)}, dr ${final.dr.toFixed(3)}, dz ${final.dz.toFixed(3)})`,
);
// The tutorial held back each instruction until keys were up and each step had its
// minimum time, so after steering stops the remaining steps play out one by one.
let reachedEnd = false;
try {
  await page.waitForFunction(() => /Step 5 of 6/.test(document.getElementById('caption')?.textContent ?? ''), null, { timeout: 20000 });
  reachedEnd = true;
} catch {}
check(reachedEnd, 'cat practice reaches its last step once keys are released');

const before = await page.evaluate(() => ({ x: window.__game.sim.cat.x, y: window.__game.sim.cat.y }));
await page.keyboard.press('KeyN');
const after = await page.evaluate(() => ({ x: window.__game.sim.cat.x, y: window.__game.sim.cat.y }));
check(before.x !== after.x || before.y !== after.y, 'N moves the cat to a new spot');

// A Firefox-like browser (no AudioListener.positionX etc.) must work too: this is the bug where
// the cat never made a sound because setPose threw on every frame.
{
  const legacyErrors = [];
  const lp = await browser.newPage();
  lp.on('pageerror', (e) => legacyErrors.push(e.message));
  await lp.addInitScript(() => {
    for (const k of ['positionX', 'positionY', 'positionZ', 'forwardX', 'forwardY', 'forwardZ', 'upX', 'upY', 'upZ']) {
      Object.defineProperty(AudioListener.prototype, k, { get: () => undefined });
    }
    for (const k of ['positionX', 'positionY', 'positionZ']) {
      Object.defineProperty(PannerNode.prototype, k, { get: () => undefined });
    }
  });
  await lp.goto(URL);
  const gl = lp.locator('#glossary button');
  for (let i = 0; i < (await gl.count()); i++) await gl.nth(i).click();
  await lp.click('#btn-find');
  await lp.waitForTimeout(3000);
  const t = await lp.evaluate(() => window.__game.sim.time);
  check(legacyErrors.length === 0 && t > 2, `works without listener AudioParams (sim ran ${t.toFixed(1)}s, ${legacyErrors.length} errors)`);
  await lp.close();
}

check(errors.length === 0, `no console errors or warnings${errors.length ? '\n  ' + errors.join('\n  ') : ''}`);
await browser.close();
process.exit(failed ? 1 : 0);
