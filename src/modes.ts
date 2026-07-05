// Display-mode settings, persisted in chrome.storage.local and toggled from the
// popup. Read by the overlay (rendering) and mirrored live via storage events,
// the same pattern as the known-word set.

export interface Modes {
  pinyin: boolean; // show pinyin above each word (inline gloss)
  english: boolean; // show the English translation line (dual-sub)
  blurKnown: boolean; // blur words you already know, reveal on hover (listening)
}

const KEY = 'modes';
const DEFAULTS: Modes = { pinyin: false, english: false, blurKnown: false };

let modes: Modes = { ...DEFAULTS };

export async function initModes(): Promise<void> {
  const res = await chrome.storage.local.get([KEY]);
  modes = { ...DEFAULTS, ...(res[KEY] ?? {}) };
}

export function getModes(): Modes {
  return modes;
}

export async function setMode(key: keyof Modes, value: boolean): Promise<void> {
  modes = { ...modes, [key]: value };
  await chrome.storage.local.set({ [KEY]: modes });
}

export function onModesChanged(cb: () => void): void {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[KEY]) {
      modes = { ...DEFAULTS, ...(changes[KEY].newValue ?? {}) };
      cb();
    }
  });
}
