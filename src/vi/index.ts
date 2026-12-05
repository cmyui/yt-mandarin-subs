// Vietnamese as a study language: word segmentation and what a word says.
// Pure (no DOM or chrome.* dependencies), like its Mandarin counterpart in
// src/zh/index.ts. The dictionary is in ./dict, the word frequencies in ./freq.
//
// Written Vietnamese puts a space between every syllable, not every word: a
// word is one or more syllables (sinh viên, "student", is one word). So a line
// is split into syllables, and neighbouring syllables are grouped into the
// dictionary words they form.

import { bestSplit, groupSenses, type Language, type Token, type WordView } from '../lang';
import { isLoaded, isWord, loadDict, lookup, lookupKey } from './dict';
import { freqLoaded, loadFreq, wordLogProb } from './freq';

// The longest word, in syllables, the segmenter proposes. About 1 headword in
// 100 is longer, mostly proverbs.
const MAX_SYLLABLES = 4;

// Dwarfs any sum of log-probabilities in one line, so the number of words is
// compared first and their frequencies only between splits of equal length.
const WORD_COST = 1000;

// The score of one word in a split (higher is better): every word costs the
// same, less a little for a rarer word.
function wordScore(key: string): number {
  return -WORD_COST + wordLogProb(key);
}

// Split a line into tokens: Vietnamese words (one or more syllables) and the
// text between them. Within a run of space-separated syllables, the split into
// dictionary words (or single syllables) with the fewest words wins. Where two
// dictionary words overlap (tập thể dục: tập thể + dục, or tập + thể dục) the
// splits tie, and the one with the more frequent words wins. Before the
// dictionary loads every syllable is its own word.
function segmentLine(text: string): Token[] {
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
    const keys = syllables.map(lookupKey);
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

// What the UI says about one Vietnamese word token: one entry per part of
// speech with its senses, and a per-syllable breakdown of a multi-syllable word.
function wordView(word: string): WordView {
  const syllables = word.split(/\s+/);
  return {
    badge: null,
    entries: lookup(word).map((e) => ({
      heading: POS_NAMES[e.pos] ?? e.pos,
      view: groupSenses(e.senses),
    })),
    parts:
      syllables.length > 1 && isLoaded()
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
  name: 'Vietnamese',
  fontFamily: '-apple-system, system-ui, "Segoe UI", Roboto, "Noto Sans", sans-serif',
  load: (url) => [loadDict(url('vi-dict.tsv')), loadFreq(url('vi-freq.tsv'))],
  dictLoaded: isLoaded,
  freqLoaded,
  segmentLine,
  wordView,
  partsLabel: 'syllables',
  knownKey: lookupKey,
  listedAs: (word) => word.toLowerCase(),
  surprisal: (word) => -wordLogProb(lookupKey(word)),
  flatGloss: (word) => lookup(word)[0]?.senses.map((s) => s.text).join('; ') ?? '',
};
