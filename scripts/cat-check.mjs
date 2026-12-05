// In-game audibility check: start each mode, touch nothing, and record the output level
// over time. The cat should be heard (meow / mrrp / bell) within a few seconds in EVERY mode.
// Usage: npm run cat-check  (dev server must be on :5173)
import { chromium } from 'playwright';

const URL = process.env.URL ?? 'http://127.0.0.1:5173/';
const SECONDS = Number(process.env.SECONDS ?? 8);
const browser = await chromium.launch();
const errors = [];
let failed = false;

const MODES = [['#btn-train', 'arm training'], ['#btn-find', 'find the cat'], ['#btn-free', 'free play']];
// Firefox has no AudioListener.positionX etc.; simulate that so the fallback path is exercised.
const runs = MODES.flatMap((m) => [[...m, false], [...m, true]]);
for (const [button, baseName, legacy] of runs) {
  const name = `${baseName}${legacy ? ' [no listener AudioParams, like Firefox]' : ''}`;
  const page = await browser.newPage();
  if (legacy) {
    await page.addInitScript(() => {
      for (const k of ['positionX', 'positionY', 'positionZ', 'forwardX', 'forwardY', 'forwardZ', 'upX', 'upY', 'upZ']) {
        Object.defineProperty(AudioListener.prototype, k, { get: () => undefined });
      }
      for (const k of ['positionX', 'positionY', 'positionZ']) {
        Object.defineProperty(PannerNode.prototype, k, { get: () => undefined });
      }
    });
  }
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && errors.push(m.text()));
  await page.addInitScript(() => {
    const origConnect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (dest, ...rest) {
      if (dest instanceof AudioDestinationNode && !this.__tapped) {
        this.__tapped = true;
        const an = this.context.createAnalyser();
        an.fftSize = 2048;
        an.smoothingTimeConstant = 0;
        origConnect.call(this, an);
        window.__analyser = an;
      }
      return origConnect.call(this, dest, ...rest);
    };
    window.__levels = (seconds) =>
      new Promise((resolve) => {
        const td = new Float32Array(window.__analyser.fftSize);
        const out = [];
        const t0 = performance.now();
        const id = setInterval(() => {
          window.__analyser.getFloatTimeDomainData(td);
          let s = 0;
          for (const v of td) s += v * v;
          out.push(Math.sqrt(s / td.length));
          if (performance.now() - t0 >= seconds * 1000) {
            clearInterval(id);
            resolve(out);
          }
        }, 50);
      });
  });
  await page.goto(URL);
  await page.click(button);
  const levels = await page.evaluate((s) => window.__levels(s), SECONDS);
  const info = await page.evaluate(() => ({
    mode: window.__game.mode,
    catPerch: window.__game.sim.cat.perch,
    time: window.__game.sim.time,
  }));
  const db = (x) => (x > 0 ? (20 * Math.log10(x)).toFixed(0) : '-inf');
  // Condense into 0.5 s bars.
  const bars = [];
  for (let i = 0; i < levels.length; i += 10) bars.push(Math.max(...levels.slice(i, i + 10)));
  const peak = Math.max(...levels);
  console.log(`\n${name}: sim ran ${info.time.toFixed(1)}s, cat on ${info.catPerch}, peak ${db(peak)} dB`);
  console.log('  per 0.5s (dB): ' + bars.map(db).join(' '));
  if (peak < 0.1) {
    failed = true;
    console.log('  FAIL  the cat is not clearly audible (want a peak of at least -20 dB)');
  }
  await page.close();
}
if (errors.length) console.log('errors:', [...new Set(errors)]);
await browser.close();
process.exit(failed || errors.length ? 1 : 0);
