// The Vietnamese engine: word segmentation and dictionary lookups for
// Vietnamese captions. Pure (no DOM or chrome.* dependencies), like the
// Mandarin engine in src/engine.ts.
//
// Written Vietnamese puts a space between every syllable, not every word: a
// word is one or more syllables (sinh viên, "student", is one word). So a line
// is split into syllables, and neighbouring syllables are grouped into the
// dictionary words they form.

import { bestSplit, groupSenses, type Language, type Token, type WordView } from './lang';

interface ViSense {
  text: string;
  labels: string[]; // usage-register labels, e.g. ["colloquial", "Southern Vietnam"]
}

interface ViEntry {
  word: string; // the headword as the dictionary spells it
  pos: string; // part of speech, as abbreviated in the data ("adj", "name"...)
  senses: ViSense[];
}

// Keyed by viKey(headword). See scripts/build-vi-dict.mjs for the source.
let dict: Map<string, ViEntry[]> | null = null;
let loading: Promise<void> | null = null;

export function loadViDict(url: string): Promise<void> {
  if (dict) return Promise.resolve();
  if (loading) return loading;
  loading = fetch(url)
    .then((r) => {
      if (!r.ok) throw new Error(`vi dict fetch failed: HTTP ${r.status}`);
      return r.text();
    })
    .then((text) => {
      const m = new Map<string, ViEntry[]>();
      for (const line of text.split('\n')) {
        const [word, pos, ...senses] = line.split('\t');
        if (senses.length === 0) continue;
        const entry: ViEntry = {
          word,
          pos,
          senses: senses.map((s) => {
            const labelled = /^\{([^}]*)\} (.*)$/.exec(s);
            return labelled
              ? { text: labelled[2], labels: labelled[1].split(', ') }
              : { text: s, labels: [] };
          }),
        };
        const key = viKey(word);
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

// How often each word occurs in a reference corpus, keyed by viKey(word), and
// the corpus's total word count. See scripts/build-vi-freq.mjs for the source.
let freq: Map<string, number> | null = null;
let freqTotal = 1;

export function setViFreq(counts: Map<string, number>, total: number): void {
  freq = counts;
  freqTotal = total;
}

export function loadViFreq(url: string): Promise<void> {
  if (freq) return Promise.resolve();
  return fetch(url)
    .then((r) => {
      if (!r.ok) throw new Error(`vi freq fetch failed: HTTP ${r.status}`);
      return r.text();
    })
    .then((text) => {
      const counts = new Map<string, number>();
      let total = 1;
      for (const line of text.split('\n')) {
        if (line.startsWith('#N=')) {
          total = parseInt(line.slice(3), 10);
          continue;
        }
        const [word, count] = line.split('\t');
        if (count) counts.set(viKey(word), parseInt(count, 10));
      }
      setViFreq(counts, total);
    });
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
export function viKey(word: string): string {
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

// The longest word, in syllables, the segmenter proposes. About 1 headword in
// 100 is longer, mostly proverbs.
const MAX_SYLLABLES = 4;

// Capitalized as a name is: "Hùng", but not "hùng" and not all-capitals "HÙNG".
function isCapitalized(syllable: string): boolean {
  return syllable[0] !== syllable[0].toLowerCase() && syllable !== syllable.toUpperCase();
}

// Do these syllables spell a dictionary word? Lookups ignore case, so a
// capitalized syllable after the first must also be capitalized in the
// headword: "Việt Nam" is the word Việt Nam, but "anh Hùng" is anh ("brother")
// followed by the name Hùng, not anh hùng ("hero").
function isWord(syllables: string[], key: string): boolean {
  return (dict?.get(key) ?? []).some((entry) => {
    const spelled = entry.word.split(/\s+/);
    return syllables.every((s, k) => k === 0 || !isCapitalized(s) || isCapitalized(spelled[k]));
  });
}

// A word absent from the frequency table counts as seen this often.
const UNSEEN = 0.5;
// Dwarfs any sum of log-probabilities in one line, so the number of words is
// compared first and their frequencies only between splits of equal length.
const WORD_COST = 1000;

// The score of one word in a split (higher is better): every word costs the
// same, less a little for a rarer word. Without a frequency table all words
// score alike.
function wordScore(key: string): number {
  return -WORD_COST + (freq ? Math.log((freq.get(key) ?? UNSEEN) / freqTotal) : 0);
}

// Split a line into tokens: Vietnamese words (one or more syllables) and the
// text between them. Within a run of space-separated syllables, the split into
// dictionary words (or single syllables) with the fewest words wins. Where two
// dictionary words overlap (tập thể dục: tập thể + dục, or tập + thể dục) the
// splits tie, and the one with the more frequent words wins. Before the
// dictionary loads every syllable is its own word.
export function viSegmentLine(text: string): Token[] {
  const tokens: Token[] = [];
  // Alternating runs: letters (one syllable) and everything else.
  const runs = text.normalize('NFC').match(/[\p{L}\p{M}]+|[^\p{L}\p{M}]+/gu) ?? [];
  const isSyllable = (run: string) => /^[\p{L}\p{M}]/u.test(run);
  let i = 0;
  while (i < runs.length) {
    if (!isSyllable(runs[i])) {
      tokens.push({ segment: runs[i], kind: 'text' });
      i++;
      continue;
    }
    // Syllables separated only by whitespace: the stretch a word can lie in.
    const syllables = [runs[i]];
    while (i + 2 < runs.length && /^\s+$/.test(runs[i + 1]) && isSyllable(runs[i + 2])) {
      syllables.push(runs[i + 2]);
      i += 2;
    }
    i++;
    const keys = syllables.map(viKey);
    // Positions are counted from the end of the phrase, so that when two
    // splits still tie (no frequency table, or equal frequencies) the later
    // word is the longer one: lái | xe máy, not lái xe | máy. That is right
    // more often in Vietnamese, where the head of a phrase comes first.
    const n = syllables.length;
    const spans = bestSplit(n, MAX_SYLLABLES, (fromEnd, toEnd) => {
      const [from, to] = [n - toEnd, n - fromEnd];
      const key = keys.slice(from, to).join(' ');
      return to - from === 1 || isWord(syllables.slice(from, to), key) ? wordScore(key) : null;
    })
      .map(([fromEnd, toEnd]) => [n - toEnd, n - fromEnd])
      .reverse();
    spans.forEach(([from, to], k) => {
      if (k > 0) tokens.push({ segment: ' ', kind: 'text' });
      tokens.push({ segment: syllables.slice(from, to).join(' '), kind: 'word' });
    });
  }
  return tokens;
}

const POS_NAMES: Record<string, string> = {
  adj: 'adjective',
  adv: 'adverb',
  name: 'proper noun',
  intj: 'interjection',
  pron: 'pronoun',
  prep: 'preposition',
  conj: 'conjunction',
  num: 'numeral',
  det: 'determiner',
  combining_form: 'combining form',
};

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
  }).map(([word, pos]) => [viKey(word), pos]),
);

// Labels that mark a sense as out of everyday use.
const DEMOTING = new Set(['uncommon', 'rare', 'obsolete', 'archaic', 'dated']);

// A word's entries, best first. In order of weight: the curated primary part
// of speech; then entries with at least one sense in everyday use; then
// ordinary words before a proper noun sharing their key (the given name Được
// beside được). Otherwise the dictionary's order stands.
function lookup(word: string): ViEntry[] {
  const key = viKey(word);
  const primary = PRIMARY_POS.get(key);
  const weight = (e: ViEntry) =>
    (e.pos === primary ? 0 : 4) +
    (e.senses.every((s) => s.labels.some((l) => DEMOTING.has(l))) ? 2 : 0) +
    (e.pos === 'name' ? 1 : 0);
  return [...(dict?.get(key) ?? [])].sort((a, b) => weight(a) - weight(b));
}

// What the UI says about one Vietnamese word token: one entry per part of
// speech with its senses, and a per-syllable breakdown of a multi-syllable word.
export function viWordView(word: string): WordView {
  const syllables = word.split(/\s+/);
  return {
    hskLevel: null,
    entries: lookup(word).map((e) => ({
      heading: POS_NAMES[e.pos] ?? e.pos,
      view: groupSenses(e.senses),
    })),
    parts:
      syllables.length > 1 && dict
        ? [...new Set(syllables)].map((syllable) => {
            const best = lookup(syllable)[0];
            return {
              text: syllable,
              entry: best
                ? { heading: '', gloss: best.senses.slice(0, 2).map((s) => s.text).join('; ') }
                : null,
            };
          })
        : [],
  };
}

export const vi: Language = {
  code: 'vi',
  load: (url) => [loadViDict(url('vi-dict.tsv')), loadViFreq(url('vi-freq.tsv'))],
  dictLoaded: () => dict !== null,
  freqLoaded: () => freq !== null,
  segmentLine: viSegmentLine,
  wordView: viWordView,
  partsLabel: 'syllables',
  knownKey: viKey,
  listedAs: (word) => word.toLowerCase(),
  surprisal: (word) => -Math.log((freq?.get(viKey(word)) ?? UNSEEN) / freqTotal),
  flatGloss: (word) => lookup(word)[0]?.senses.map((s) => s.text).join('; ') ?? '',
};
