// Tracks the set of words the user "knows", persisted in chrome.storage.local.
// Known words are rendered plainly; unknown words are highlighted as things to
// learn. Used by the content script (render + click-to-toggle) and the popup
// (HSK seeding + reset).

const KEY = 'knownWords';

let known = new Set<string>();

export async function initKnown(): Promise<void> {
  const res = await chrome.storage.local.get([KEY]);
  known = new Set<string>(res[KEY] ?? []);
}

export function isKnown(word: string): boolean {
  return known.has(word);
}

export function knownCount(): number {
  return known.size;
}

export function getKnownWords(): string[] {
  return [...known];
}

function persist(): Promise<void> {
  return chrome.storage.local.set({ [KEY]: [...known] });
}

// Toggle a word's known state. Returns the new state (true = now known).
export async function toggleKnown(word: string): Promise<boolean> {
  if (known.has(word)) known.delete(word);
  else known.add(word);
  const nowKnown = known.has(word);
  await persist();
  return nowKnown;
}

export async function clearKnown(): Promise<void> {
  known.clear();
  await persist();
}

// Merge all HSK words up to `maxLevel` into the known set. `hskUrl` points at
// the bundled hsk.tsv (`word\tlevel`). Returns the new known-word count.
export async function seedHSK(maxLevel: number, hskUrl: string): Promise<number> {
  const text = await fetch(hskUrl).then((r) => {
    if (!r.ok) throw new Error(`hsk fetch failed: HTTP ${r.status}`);
    return r.text();
  });
  for (const line of text.split('\n')) {
    const t = line.indexOf('\t');
    if (t < 0) continue;
    const level = parseInt(line.slice(t + 1), 10);
    if (level <= maxLevel) known.add(line.slice(0, t));
  }
  await persist();
  return known.size;
}

// Notify when the known set changes in another context (e.g. the popup seeds
// while the content script is rendering). Keeps the in-memory set in sync.
export function onKnownChanged(cb: () => void): void {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[KEY]) {
      known = new Set<string>(changes[KEY].newValue ?? []);
      cb();
    }
  });
}
