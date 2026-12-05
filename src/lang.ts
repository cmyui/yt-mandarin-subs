// What the study languages share. A "study language" is the language of the
// caption track being learned: Mandarin (src/zh/) or Vietnamese (src/vi/).
// Each one segments a caption line into tokens and describes a word as a
// WordView, and the rest of the extension reaches it only through its Language
// object (listed by code in src/languages.ts). No DOM or chrome.* dependencies.

export type LangCode = 'zh' | 'vi';

// The caption-track language codes each study language covers, most preferred
// first: a track matches a code exactly or as its prefix (zh-TW matches zh).
// The order of the languages is the order they are tried in when a video has
// both and the CC menu does not decide. Kept here, apart from the Language
// objects, because the page script uses it without loading the engines.
export const TRACK_CODES: Record<LangCode, string[]> = {
  zh: ['zh-hans', 'zh'],
  vi: ['vi'],
};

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
  // A short label shown beside the word, where the language grades its
  // vocabulary ("HSK 3"); null otherwise.
  badge: string | null;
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

// A number written out in the study language, and how that is read aloud where
// the script does not show it (二百五十五 / èr bǎi wǔ shí wǔ).
export interface NumberReading {
  text: string;
  reading: string;
}

// A study language, as the overlay, the popup and the eval see it.
export interface Language {
  code: LangCode;
  name: string; // in English: "Mandarin", "Vietnamese"
  fontFamily: string; // CSS font-family for the overlay and tooltip
  // Start fetching the engine's data files (idempotent). One promise per file,
  // so the caller can re-render as each arrives. `url` maps a bundled file
  // name to where it is served.
  load(url: (file: string) => string): Promise<void>[];
  dictLoaded(): boolean; // words can be looked up
  freqLoaded(): boolean; // surprisal() is meaningful
  segmentLine(text: string): Token[];
  wordView(word: string): WordView;
  partsLabel: string; // what WordView.parts are called: "characters", "syllables"
  // The reading shown above a word in pinyin mode. Absent for a language
  // written in an alphabet.
  annotation?(word: string): string;
  // The form under which a word is tracked as known. Idempotent.
  knownKey(word: string): string;
  // The spelling a word is counted and listed under. Vietnamese lowercases
  // ("Con" opening a sentence is the word con); Mandarin has nothing to fold.
  listedAs(word: string): string;
  // −ln of the word's probability in the language's reference corpus.
  surprisal(word: string): number;
  // The word's best entry on one line, senses "; "-joined; '' when unknown.
  flatGloss(word: string): string;
  // Is this token a by-product of segmentation rather than a word to learn?
  isMergeArtifact?(word: string): boolean;
  // How an Arabic numeral is said: as a quantity, and digit by digit (years,
  // phone numbers). A language that offers this emits 'number' tokens.
  numberReadings?(numeral: string): {
    cardinal: NumberReading | null;
    digitByDigit: NumberReading | null;
  };
}

export interface VideoStats {
  tokens: number; // word tokens across all cues
  knownTokens: number; // of those, known — raw token coverage
  uniqueWords: number;
  knownUnique: number;
  // Comprehension proxies. Token coverage overstates understanding badly:
  // function words (是/的/了) are frequent but carry almost no meaning, and
  // research puts comfortable comprehension at ~95-98% coverage.
  infoTotal: number; // Σ surprisal (-log p) over tokens — total information
  infoKnown: number; // information carried by known tokens ("meaning known")
  linesTotal: number; // cues containing at least one word
  linesFull: number; // every word known — "lines you can fully follow"
  lines90: number; // ≥90% of words known
  wordsTo95: number; // unknown words (by in-video count) to reach 95% coverage
  themeKnown: number; // of the video's most distinctive words (TF·surprisal)…
  themeTotal: number; // …how many are known
  // annotation: the word's reading where the language has one (pinyin), else ''
  topUnknown: { word: string; count: number; annotation: string; gloss: string }[];
}

// Difficulty stats for a video's cues against a known-word set. Pure — the
// caller supplies the known-word predicate. topUnknown is ranked by
// distinctiveness (in-video count × global surprisal, i.e. TF-IDF), so it
// surfaces the video's theme words (零钱, 温泉) rather than filler (嗯, 那).
export function videoStats(
  lang: Language,
  cues: { text: string }[],
  isKnownWord: (w: string) => boolean,
  topN = 10,
): VideoStats {
  let tokens = 0;
  let knownTokens = 0;
  let infoTotal = 0;
  let infoKnown = 0;
  let linesTotal = 0;
  let linesFull = 0;
  let lines90 = 0;
  const counts = new Map<string, number>();
  for (const cue of cues) {
    let lineTokens = 0;
    let lineKnown = 0;
    for (const { segment, kind } of lang.segmentLine(cue.text)) {
      if (kind !== 'word') continue;
      const word = lang.listedAs(segment);
      const known = isKnownWord(word);
      const surprisal = lang.surprisal(word);
      tokens++;
      lineTokens++;
      infoTotal += surprisal;
      if (known) {
        knownTokens++;
        lineKnown++;
        infoKnown += surprisal;
      }
      counts.set(word, (counts.get(word) ?? 0) + 1);
    }
    if (lineTokens > 0) {
      linesTotal++;
      if (lineKnown === lineTokens) linesFull++;
      if (lineKnown / lineTokens >= 0.9) lines90++;
    }
  }

  // Ubiquitous function words (这个, 就是, 那个) can't be "theme" no matter how
  // often they occur; requiring a minimum surprisal (≈ global p < ~1.2e-4)
  // excludes that class while keeping genuine topic words, whose surprisal in
  // these transcripts measures 11-15. (jieba's written-corpus counts understate
  // spoken fillers, which is why the bar sits above 就是's 8.8.)
  const THEME_MIN_SURPRISAL = 9;
  let knownUnique = 0;
  const unknownByCount: [string, number][] = [];
  const byTheme: [string, number, boolean][] = []; // word, TF·surprisal, known
  for (const [w, c] of counts) {
    const known = isKnownWord(w);
    if (known) knownUnique++;
    else unknownByCount.push([w, c]);
    const surprisal = lang.surprisal(w);
    // log-damped TF so a filler said 15× doesn't outrank a topic word said 4×.
    // A segmenter merge artifact (对对对) is never theme.
    if (surprisal >= THEME_MIN_SURPRISAL && !lang.isMergeArtifact?.(w)) {
      byTheme.push([w, Math.log(1 + c) * surprisal, known]);
    }
  }

  // Actionable goal: how many unknown words (learned most-frequent-first)
  // until known tokens cross the ~95% comprehension threshold.
  unknownByCount.sort((a, b) => b[1] - a[1]);
  let deficit = Math.ceil(0.95 * tokens) - knownTokens;
  let wordsTo95 = 0;
  for (const [, c] of unknownByCount) {
    if (deficit <= 0) break;
    deficit -= c;
    wordsTo95++;
  }

  // The video's theme = its most distinctive words, known or not.
  byTheme.sort((a, b) => b[1] - a[1]);
  const theme = byTheme.slice(0, 12);
  const pick = byTheme.filter(([, , known]) => !known).map(([word]) => word);
  // Short/plain videos may have few distinctive words; top up by raw count.
  for (const [w] of unknownByCount) {
    if (pick.length >= topN) break;
    if (!pick.includes(w)) pick.push(w);
  }
  const topUnknown = pick.slice(0, topN).map((word) => ({
    word,
    count: counts.get(word) ?? 0,
    annotation: lang.annotation?.(word) ?? '',
    // keep list rows scannable: lead with the first couple of senses
    gloss: lang.flatGloss(word).split('; ').slice(0, 2).join('; '),
  }));

  return {
    tokens,
    knownTokens,
    uniqueWords: counts.size,
    knownUnique,
    infoTotal,
    infoKnown,
    linesTotal,
    linesFull,
    lines90,
    wordsTo95,
    themeKnown: theme.filter(([, , known]) => known).length,
    themeTotal: theme.length,
    topUnknown,
  };
}
