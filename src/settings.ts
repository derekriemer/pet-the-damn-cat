export interface Settings {
  master: number;
  arm: number;
  muted: boolean;
  captions: boolean;
  liveRegion: boolean;
  speech: boolean;
  cat: number;
  assistVol: number;
  assist: 'full' | 'beep' | 'off';
}

const KEY = 'pet-the-damn-cat/settings/v1';

export const DEFAULTS: Settings = {
  master: 0.7,
  arm: 0.8,
  muted: false,
  captions: true,
  liveRegion: true,
  speech: false,
  cat: 0.8,
  assistVol: 0.8,
  assist: 'full',
};

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...DEFAULTS, ...JSON.parse(raw) };
  } catch {
    // Storage unavailable or corrupt: fall back to defaults.
  }
  return { ...DEFAULTS };
}

export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // Not fatal.
  }
}
