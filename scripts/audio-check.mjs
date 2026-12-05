// Taps the real audio output in headless Chromium and measures each glossary sound.
// Usage: npm run audio-check  (dev server must be on :5173)
// Reports loudness, peak, and spectral centroid so gain staging and pitch
// registers can be checked without ears. It cannot say whether a sound is pleasant.
import { chromium } from 'playwright';

const URL = process.env.URL ?? 'http://127.0.0.1:5173/';
const browser = await chromium.launch();
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

// Tap everything that reaches ctx.destination into an analyser.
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
  window.__measure = (ms) =>
    new Promise((resolve) => {
      const an = window.__analyser;
      const td = new Float32Array(an.fftSize);
      const fd = new Float32Array(an.frequencyBinCount);
      let peak = 0;
      let rmsMax = 0;
      let centroidAtMax = 0;
      let nan = false;
      const t0 = performance.now();
      const id = setInterval(() => {
        an.getFloatTimeDomainData(td);
        an.getFloatFrequencyData(fd);
        let sum = 0;
        for (const v of td) {
          if (Number.isNaN(v)) nan = true;
          sum += v * v;
          peak = Math.max(peak, Math.abs(v));
        }
        const rms = Math.sqrt(sum / td.length);
        if (rms > rmsMax) {
          rmsMax = rms;
          let num = 0;
          let den = 0;
          const binHz = an.context.sampleRate / an.fftSize;
          for (let i = 1; i < fd.length; i++) {
            const mag = Math.pow(10, fd[i] / 20);
            num += mag * i * binHz;
            den += mag;
          }
          centroidAtMax = den > 0 ? num / den : 0;
        }
        if (performance.now() - t0 >= ms) {
          clearInterval(id);
          resolve({ rms: rmsMax, peak, centroid: centroidAtMax, nan });
        }
      }, 20);
    });
});

await page.goto(URL);
const buttons = page.locator('#glossary button');
const n = await buttons.count();
const db = (x) => (x > 0 ? (20 * Math.log10(x)).toFixed(1) : '-inf');

console.log('level = loudest RMS (dBFS), peak = max sample, centroid = brightness (Hz)\n');
let bad = false;
for (let i = 0; i < n; i++) {
  const label = (await buttons.nth(i).textContent()) ?? '';
  await buttons.nth(i).click();
  const m = await page.evaluate(() => window.__measure(1900));
  const silent = m.rms < 0.003;
  const clipped = m.peak > 1.0 || m.nan;
  if (silent || clipped) bad = true;
  console.log(
    `${silent ? 'SILENT ' : clipped ? 'CLIPPED' : 'ok     '} level ${db(m.rms).padStart(6)} dB  peak ${m.peak.toFixed(2)}  centroid ${String(Math.round(m.centroid)).padStart(5)} Hz  ${label.split(' (')[0]}`,
  );
  await page.waitForTimeout(250);
}
// Regression: once the game is paused, NOTHING should keep sounding (no hum, no motor).
const hold = async (code, ms) => {
  await page.keyboard.down(code);
  await page.waitForTimeout(ms);
  await page.keyboard.up(code);
};
await page.click('#btn-free');
await page.waitForTimeout(300);
await hold('KeyF', 900); // lower the hand so the shoulder carries load (holding hum)
await page.waitForTimeout(500);
const playing = await page.evaluate(() => window.__measure(300));
await page.keyboard.press('Escape');
await page.waitForTimeout(2500); // let any in-flight one-shot cat sounds finish
const paused = await page.evaluate(() => window.__measure(500));
console.log(`\nwhile playing, standing still: ${db(playing.rms)} dB`);
console.log(`while paused (must be silent):  ${db(paused.rms)} dB`);
if (paused.rms > 1e-4) {
  bad = true;
  console.log('FAIL  something is still sounding while paused');
} else {
  console.log('PASS  silent while paused');
}
if (errors.length) console.log('errors:', errors);
await browser.close();
process.exit(bad || errors.length ? 1 : 0);
