// Tracks the words the user "knows", one set per study language, persisted in
// chrome.storage.local. Known words are rendered plainly; unknown words are
// highlighted as things to learn. Used by the content script (render +
// click-to-toggle) and the popup (counts, seeding, reset).
import { LANGUAGES } from './languages';
import type { LangCode } from './lang';

const CODES = Object.keys(LANGUAGES) as LangCode[];
const storageKey = (lang: LangCode) => `knownWords.${lang}`;
// Before there was a second study language the Mandarin list was stored under
// this key. It is still read, until the list is next saved under its own key.
const LEGACY_ZH_KEY = 'knownWords';

// Each set holds the language's knownKey() of every known word.
const known = Object.fromEntries(CODES.map((lang) => [lang, new Set<string>()])) as Record<
  LangCode,
  Set<string>
>;

// Re-key what was stored, so words saved under an older knownKey still match.
function keyed(lang: LangCode, words: string[] | undefined): Set<string> {
  return new Set((words ?? []).map(LANGUAGES[lang].knownKey));
}

export async function initKnown(): Promise<void> {
  const res = await chrome.storage.local.get([...CODES.map(storageKey), LEGACY_ZH_KEY]);
  res[storageKey('zh')] ??= res[LEGACY_ZH_KEY];
  for (const lang of CODES) known[lang] = keyed(lang, res[storageKey(lang)]);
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
  return chrome.storage.local.set({ [storageKey(lang)]: [...known[lang]] });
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

// Merge a list of words into a language's known set (seeding from a graded
// vocabulary list). Returns the new known-word count.
export async function addKnown(lang: LangCode, words: string[]): Promise<number> {
  for (const word of words) known[lang].add(LANGUAGES[lang].knownKey(word));
  await persist(lang);
  return known[lang].size;
}

// Notify when a known set changes in another context (e.g. the popup seeds
// while the content script is rendering). Keeps the in-memory sets in sync.
export function onKnownChanged(cb: () => void): void {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    const changed = CODES.filter((lang) => changes[storageKey(lang)]);
    for (const lang of changed) known[lang] = keyed(lang, changes[storageKey(lang)].newValue);
    if (changed.length > 0) cb();
  });
}
