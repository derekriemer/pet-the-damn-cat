// One entry point for discrete messages. Each message can go to:
//   - a visible caption box
//   - a polite live region (read by screen readers)
//   - the browser's built-in speech synthesis
// Only discrete events belong here, never continuously changing state.

export interface AnnounceOptions {
  captions: boolean;
  liveRegion: boolean;
  speech: boolean;
}

const lastAt = new Map<string, number>();
let options: AnnounceOptions = { captions: true, liveRegion: true, speech: false };

export function setAnnounceOptions(o: AnnounceOptions): void {
  options = o;
  const cap = document.getElementById('caption');
  if (cap && !o.captions) cap.textContent = '';
  if (!o.speech && 'speechSynthesis' in window) window.speechSynthesis.cancel();
}

/**
 * @param key     rate-limit group; repeats within minGap ms are dropped
 * @param force   skip rate limiting (use for state changes the player must hear)
 * @param captionOnly  show on screen only: no live region, no speech. For text that
 *                accompanies a sound, so speech never competes with the cue.
 */
export function announce(
  text: string,
  opts: { key?: string; minGap?: number; force?: boolean; captionOnly?: boolean } = {},
): void {
  const key = opts.key ?? text;
  const now = performance.now();
  if (!opts.force && now - (lastAt.get(key) ?? -Infinity) < (opts.minGap ?? 1500)) return;
  lastAt.set(key, now);

  if (options.captions) {
    const cap = document.getElementById('caption');
    if (cap) cap.textContent = text;
  }
  if (opts.captionOnly) return;
  if (options.liveRegion) {
    const live = document.getElementById('live');
    if (live) {
      // Clear first so identical consecutive messages are still announced.
      live.textContent = '';
      window.setTimeout(() => {
        live.textContent = text;
      }, 50);
    }
  }
  if (options.speech && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(new SpeechSynthesisUtterance(text));
  }
}
