// Tracks the words the user "knows", one set per study language, persisted in
// chrome.storage.local. Known words are rendered plainly; unknown words are
// highlighted as things to learn. Used by the content script (render +
// click-to-toggle) and the popup (counts, HSK seeding, reset).
import { LANGUAGES } from './languages';
import type { LangCode } from './lang';

const CODES = Object.keys(LANGUAGES) as LangCode[];
// Mandarin keeps the key it had before a second language existed.
const STORAGE_KEY: Record<LangCode, string> = { zh: 'knownWords', vi: 'knownWords.vi' };

// Each set holds the language's knownKey() of every known word.
const known: Record<LangCode, Set<string>> = { zh: new Set(), vi: new Set() };

// Re-key what was stored, so words saved under an older knownKey still match.
function keyed(lang: LangCode, words: string[] | undefined): Set<string> {
  return new Set((words ?? []).map(LANGUAGES[lang].knownKey));
}

export async function initKnown(): Promise<void> {
  const res = await chrome.storage.local.get(Object.values(STORAGE_KEY));
  for (const lang of CODES) known[lang] = keyed(lang, res[STORAGE_KEY[lang]]);
}

export function isKnown(lang: LangCode, word: string): boolean {
  return known[lang].has(LANGUAGES[lang].knownKey(word));
}

export function knownCount(lang: LangCode): number {
  return known[lang].size;
}

export function getKnownWords(lang: LangCode): string[] {
  return [...known[lang]];
}

function persist(lang: LangCode): Promise<void> {
  return chrome.storage.local.set({ [STORAGE_KEY[lang]]: [...known[lang]] });
}

// Toggle a word's known state. Returns the new state (true = now known).
export async function toggleKnown(lang: LangCode, word: string): Promise<boolean> {
  const key = LANGUAGES[lang].knownKey(word);
  if (known[lang].has(key)) known[lang].delete(key);
  else known[lang].add(key);
  const nowKnown = known[lang].has(key);
  await persist(lang);
  return nowKnown;
}

export async function clearKnown(lang: LangCode): Promise<void> {
  known[lang].clear();
  await persist(lang);
}

// Merge all HSK words up to `maxLevel` into the Mandarin known set. `hskUrl`
// points at the bundled hsk.tsv (`word\tlevel`). Returns the new known-word count.
export async function seedHSK(maxLevel: number, hskUrl: string): Promise<number> {
  const text = await fetch(hskUrl).then((r) => {
    if (!r.ok) throw new Error(`hsk fetch failed: HTTP ${r.status}`);
    return r.text();
  });
  for (const line of text.split('\n')) {
    const t = line.indexOf('\t');
    if (t < 0) continue;
    const level = parseInt(line.slice(t + 1), 10);
    if (level <= maxLevel) known.zh.add(line.slice(0, t));
  }
  await persist('zh');
  return known.zh.size;
}

// Notify when a known set changes in another context (e.g. the popup seeds
// while the content script is rendering). Keeps the in-memory sets in sync.
export function onKnownChanged(cb: () => void): void {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    const changed = CODES.filter((lang) => changes[STORAGE_KEY[lang]]);
    for (const lang of changed) known[lang] = keyed(lang, changes[STORAGE_KEY[lang]].newValue);
    if (changed.length > 0) cb();
  });
}
