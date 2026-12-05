// The Vietnamese dictionary: the Wiktionary extract (assets/vi-dict.tsv, see
// scripts/build-vi-dict.mjs) loaded into an in-memory map for word lookups.
// Lazy: loaded on the first Vietnamese video, once per page.

export interface Sense {
  text: string;
  labels: string[]; // usage-register labels, e.g. ["colloquial", "Southern Vietnam"]
}

export interface Entry {
  word: string; // the headword as the dictionary spells it
  pos: string; // part of speech, as abbreviated in the data ("adj", "name"...)
  senses: Sense[];
}

// Keyed by lookupKey(headword).
let dict: Map<string, Entry[]> | null = null;
let loading: Promise<void> | null = null;

export function loadDict(url: string): Promise<void> {
  if (dict) return Promise.resolve();
  if (loading) return loading;
  loading = fetch(url)
    .then((r) => {
      if (!r.ok) throw new Error(`vi dict fetch failed: HTTP ${r.status}`);
      return r.text();
    })
    .then((text) => {
      const m = new Map<string, Entry[]>();
      for (const line of text.split('\n')) {
        const [word, pos, ...senses] = line.split('\t');
        if (senses.length === 0) continue;
        const entry: Entry = {
          word,
          pos,
          senses: senses.map((s) => {
            const labelled = /^\{([^}]*)\} (.*)$/.exec(s);
            return labelled
              ? { text: labelled[2], labels: labelled[1].split(', ') }
              : { text: s, labels: [] };
          }),
        };
        const key = lookupKey(word);
        const arr = m.get(key);
        if (arr) arr.push(entry);
        else m.set(key, [entry]);
      }
      dict = m;
    })
    .catch((err) => {
      loading = null; // allow a later retry
      throw err;
    });
  return loading;
}

export function isLoaded(): boolean {
  return dict !== null;
}

// The five tone marks (grave, acute, tilde, hook above, dot below) as combining
// characters. The other Vietnamese diacritics (â ă ê ô ơ ư) are part of the
// vowel, not a tone, and are left alone.
const TONE_MARK = /[\u0300\u0301\u0303\u0309\u0323]/;

// The form under which a word is looked up and tracked as known: lowercased,
// with each syllable's tone mark moved to the end of the syllable. Both
// placements of a tone mark are in everyday use (hoà / hòa, thuý / thúy) and
// spell the same word, so the key must not depend on which vowel carries it.
// Not for display.
export function lookupKey(word: string): string {
  return word
    .toLowerCase()
    .normalize('NFD')
    .split(/\s+/)
    .map((syllable) => {
      const mark = TONE_MARK.exec(syllable)?.[0];
      return mark ? syllable.replace(mark, '') + mark : syllable;
    })
    .join(' ');
}

// Capitalized as a name is: "Hùng", but not "hùng" and not all-capitals "HÙNG".
function isCapitalized(syllable: string): boolean {
  return syllable[0] !== syllable[0].toLowerCase() && syllable !== syllable.toUpperCase();
}

// Do these syllables spell a dictionary word? Lookups ignore case, so a
// capitalized syllable after the first must also be capitalized in the
// headword: "Việt Nam" is the word Việt Nam, but "anh Hùng" is anh ("brother")
// followed by the name Hùng, not anh hùng ("hero").
export function isWord(syllables: string[], key: string): boolean {
  return (dict?.get(key) ?? []).some((entry) => {
    const spelled = entry.word.split(/\s+/);
    return syllables.every((s, k) => k === 0 || !isCapitalized(s) || isCapitalized(spelled[k]));
  });
}

// The part of speech to show first for very frequent words whose dictionary
// entry order leads with a rare sense (là is listed as "fine silk" before "to
// be"). Deliberately a short list for the frequency head: add a word only when
// a genuinely common one leads wrong. It reorders entries; the glosses stay the
// dictionary's.
const PRIMARY_POS = new Map(
  Object.entries({
    là: 'verb',
    của: 'prep',
    với: 'prep',
    thế: 'adv',
    thì: 'particle',
    nhá: 'particle',
    nội: 'adj',
    nhất: 'adv',
    cười: 'verb',
  }).map(([word, pos]) => [lookupKey(word), pos]),
);

// Labels that mark a sense as out of everyday use.
const DEMOTING = new Set(['uncommon', 'rare', 'obsolete', 'archaic', 'dated']);

// A word's entries, best first. In order of weight: the curated primary part
// of speech; then entries with at least one sense in everyday use; then
// ordinary words before a proper noun sharing their key (the given name Được
// beside được). Otherwise the dictionary's order stands.
export function lookup(word: string): Entry[] {
  const key = lookupKey(word);
  const primary = PRIMARY_POS.get(key);
  const weight = (e: Entry) =>
    (e.pos === primary ? 0 : 4) +
    (e.senses.every((s) => s.labels.some((l) => DEMOTING.has(l))) ? 2 : 0) +
    (e.pos === 'name' ? 1 : 0);
  return [...(dict?.get(key) ?? [])].sort((a, b) => weight(a) - weight(b));
}
