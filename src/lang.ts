// What the engines of both study languages share. A "study language" is the
// language of the caption track being learned: Mandarin (src/engine.ts) or
// Vietnamese (src/vi.ts). Each engine segments a caption line into tokens and
// describes a word as a WordView; the renderers (overlay tooltip, Anki card,
// offline eval) only see these shapes. No DOM or chrome.* dependencies.

export interface Token {
  segment: string;
  // 'word': a word of the study language — hoverable, and tracked as known/unknown.
  // 'number': an Arabic numeral run — hoverable (computed reading), not tracked.
  // 'text': anything else (punctuation, spaces, other scripts), shown as-is.
  kind: 'word' | 'number' | 'text';
}

export interface SenseGroup {
  label: string; // e.g. "euphemistic" or "colloquial, Taiwan"
  text: string; // that group's senses, "; "-joined
}

export interface GlossView {
  main: string; // untagged senses (capped), "; "-joined
  groups: SenseGroup[]; // register-tagged senses, in first-appearance order
}

export interface EntryView {
  // The line shown above the senses. Mandarin: the reading in pinyin (tone
  // marks). Vietnamese: the part of speech.
  heading: string;
  view: GlossView;
}

// One unit of a multi-unit word: a character in Mandarin, a syllable in
// Vietnamese.
export interface PartView {
  text: string;
  // The unit's own heading and gloss; null when it has no dictionary entry.
  entry: { heading: string; gloss: string } | null;
}

// Everything the UI says about one word token.
export interface WordView {
  hskLevel: number | null; // 1–7, where 7 is the combined 7–9 band; null for Vietnamese
  // Each dictionary entry shown for the word, best first. Empty when the word
  // has no entry, or the dictionary has not loaded yet.
  entries: EntryView[];
  // Breakdown of a multi-unit word (公交车 → 公 public / 交 hand over / 车
  // vehicle; xe máy → xe vehicle / máy machine); empty for a single unit.
  parts: PartView[];
}

// Show at most this many senses. Dictionaries order senses roughly
// common-first, so the tail of a huge entry (就 has 20+) is archaic/niche
// usage that buries the meaning a learner needs.
export const MAX_SENSES = 8;

// Usage-register labels describe WHEN a sense is used (formality, region,
// politeness). Senses that carry one move to their own labeled line, so the
// main meanings stay uncluttered; the rest form the main line, capped to the
// leading senses ("…" marks the cut).
export function groupSenses(senses: { text: string; labels: string[] }[]): GlossView {
  const main: string[] = [];
  const groups = new Map<string, string[]>();
  for (const { text, labels } of senses) {
    if (labels.length === 0) {
      main.push(text);
    } else {
      const key = labels.join(', ');
      const arr = groups.get(key);
      if (arr) arr.push(text);
      else groups.set(key, [text]);
    }
  }
  const capped =
    main.length > MAX_SENSES ? `${main.slice(0, MAX_SENSES).join('; ')}; …` : main.join('; ');
  return {
    main: capped,
    groups: [...groups.entries()].map(([label, texts]) => ({ label, text: texts.join('; ') })),
  };
}

// Maximum-total-score segmentation (the dynamic programme conventionally
// called Viterbi segmentation): split positions 0..n into consecutive spans of
// at most maxLen positions so that the spans' scores sum highest. `score(from,
// to)` scores the span [from, to), or returns null when that span is not a
// candidate; every single-position span must be a candidate. Returns the spans
// in order. On a tie the split with the shorter last span wins.
export function bestSplit(
  n: number,
  maxLen: number,
  score: (from: number, to: number) => number | null,
): [number, number][] {
  const best = new Array<number>(n + 1).fill(-Infinity);
  const back = new Array<number>(n + 1).fill(0);
  best[0] = 0;
  for (let i = 1; i <= n; i++) {
    for (let len = 1; len <= Math.min(maxLen, i); len++) {
      const j = i - len;
      const s = score(j, i);
      if (s !== null && best[j] + s > best[i]) {
        best[i] = best[j] + s;
        back[i] = j;
      }
    }
  }
  const spans: [number, number][] = [];
  for (let i = n; i > 0; i = back[i]) spans.unshift([back[i], i]);
  return spans;
}
