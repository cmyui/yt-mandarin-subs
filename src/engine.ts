// The pure Mandarin "engine": word segmentation and gloss/pinyin selection.
// No DOM or chrome.* dependencies, so the exact code that drives the overlay
// can also run under Node for offline evaluation (scripts/eval.mjs).
// Rendering (overlay, tooltips) lives in src/overlay.ts.

import { lookup, isLoaded, has, type DictEntry } from './dict';
import { pinyinNumToDiacritic } from './pinyin';
import { getOverride } from './overrides';
import { freqLoaded, wordLogProb } from './freq';
import { hskLevel } from './hsk';
import { isNumeric } from './numbers';

const HAN_RE = /[㐀-鿿]/; // CJK ideographs

const segmenter = new Intl.Segmenter('zh', { granularity: 'word' });

// CC-CEDICT tag shorthands, spelled out for learners who can't be expected to
// know "(coll.)" or "(Tw)". Applied wherever glosses render.
const TAG_WORDS: Record<string, string> = {
  'euph.': 'euphemistic',
  'coll.': 'colloquial',
  'fig.': 'figurative',
  'lit.': 'literally',
  'onom.': 'onomatopoeic',
  'derog.': 'derogatory',
  Tw: 'Taiwan',
  old: 'dated',
};

// Clean one CC-CEDICT sense: collapse the traditional|simplified notation to
// just the simplified form (騰衝市|腾冲市 → 腾冲市), drop pinyin cross-refs
// ([ta1 ri4]), parentheticals that cite Chinese or run long (etymology/usage
// prose), and classifier notations (CL:...) — while keeping short, useful tags
// like "(fig.)" or "(of a river)", spelled out in full.
function cleanSense(text: string): string {
  let s = text
    .replace(/\[[^\]]*\]/g, '')
    .replace(/[一-鿿]+\|([一-鿿]+)/g, '$1') // trad|simp headword ref → simplified
    .trim();
  // A sense that is entirely one parenthetical is a usage note — 那个's
  // '(used in speech as a filler, similar to "umm"...)' — not editorial
  // decoration: keep its content. Parens *attached* to a sense get the
  // treatment below.
  const whole = /^\(([^()]+)\)$/.exec(s);
  if (whole) s = whole[1];
  return s
    .replace(/\([^)]*[一-鿿][^)]*\)/g, '')
    .replace(/\([^)]{25,}\)/g, '')
    .replace(/\bCL:.*$/, '')
    // pronunciation notes whose pinyin the bracket-strip removed, left as
    // husks inside a sense: "conduct (Taiwan pr. )" → "conduct"
    .replace(/\(\s*(?:also|old|Taiwan|colloquial|coll\.)?\s*pr\.\s*\)/gi, '')
    .replace(/\(\s*\)/g, '')
    .replace(/\(([^()]{1,10})\)/g, (m, tag: string) => (TAG_WORDS[tag] ? `(${TAG_WORDS[tag]})` : m))
    .replace(/\s{2,}/g, ' ')
    .trim();
}

// A sense whose payload was stripped away is a husk, not a meaning: bare
// pronunciation cross-refs ("also pr. [nei4 ge5]" → "also pr.", "(Taiwan pr.
// [zong4])" → "(Taiwan pr. )") and the like. Drop them entirely.
const HUSK_RE = /^\(?\s*(?:also|old|Taiwan|colloquial|coll\.)?\s*pr\.(?:\s*etc\.?)?\s*\)?$/i;

// Trim CC-CEDICT editorial noise so the actual translation leads. Senses are
// cleaned individually and dropped when nothing meaningful survives — cleaning
// the joined string instead would leave empty slots ("a; ; b") and dangling
// fragments. Leading usage notes are still stripped from the front of the
// result. Falls back to the original if cleaning would leave nothing (e.g. a
// word whose whole definition is a parenthetical grammatical note).
export function cleanGloss(text: string): string {
  const senses = text
    .split(/\s*;\s*/)
    .map(cleanSense)
    .filter((s) => s.length > 0 && !HUSK_RE.test(s));
  const cleaned = senses
    .join('; ')
    .replace(/^(?:\s*\([^)]*\)\s*)+/, '')
    .replace(/^[;\s]+|[;\s]+$/g, '')
    .trim();
  return cleaned.length ? cleaned : text;
}

// Rank a character's candidate entries so the useful common sense wins over
// proper-noun / cross-reference / archaic clutter. CC-CEDICT capitalizes
// proper-noun pinyin, and marks low-value entries with recognizable prefixes.
function entryPenalty(e: DictEntry): number {
  let p = 0;
  if (/^[A-Z]/.test(e.pinyin)) p += 4; // surname / place name
  const first = e.defs[0] ?? '';
  if (/^surname /.test(first)) p += 4;
  if (/^(old )?variant of /.test(first)) p += 3;
  if (/^used in /.test(first)) p += 3; // cross-reference, not a real gloss
  if (/^\(literary\)/.test(first)) p += 1;
  if (/archaic/.test(first)) p += 2;
  return p;
}

// A def field can pack several ";"-separated senses ("place; location; area"),
// so richness is measured in senses, not def fields — 地方 dì fang has 3 defs
// but 8 senses, vs dì fāng's 3/3, and the everyday reading should win.
function senseCount(e: DictEntry): number {
  let n = 0;
  for (const d of e.defs) n += d.split(';').filter((s) => s.trim().length > 0).length;
  return n;
}

// Rank entries best-first: lowest penalty, then most senses (a richer entry is
// usually the more common reading — a good local proxy for frequency).
export function rankEntries(entries: DictEntry[]): DictEntry[] {
  return [...entries].sort(
    (a, b) => entryPenalty(a) - entryPenalty(b) || senseCount(b) - senseCount(a),
  );
}

// Pick the best entry for a character, optionally constrained to a reading
// (the syllable it takes inside the surrounding word).
export function pickEntry(entries: DictEntry[], syllable?: string): DictEntry {
  let candidates = entries;
  if (syllable) {
    const matches = entries.filter((e) => e.pinyin.toLowerCase() === syllable.toLowerCase());
    if (matches.length > 0) candidates = matches;
  }
  return rankEntries(candidates)[0];
}

// A CC-CEDICT entry can be a pure cross-reference — "see X", "variant of X",
// "abbr. for X" — where the gloss carries no meaning of its own but points at
// another headword (腾冲 → "see 腾冲市"). Resolve one hop: look the target up and
// use its real definition instead of the redirect. Assumes cleanGloss has
// already collapsed traditional|simplified to the simplified form.
const XREF_RE = /^(?:see(?: also)?|variant of|old variant of|abbr\.(?: for)?|used in)\s+([一-鿿]+)$/i;

function resolveGloss(gloss: string): string {
  const m = XREF_RE.exec(gloss);
  if (!m) return gloss;
  const target = lookup(m[1]);
  if (!target || target.length === 0) return gloss;
  const resolved = cleanGloss(rankEntries(target)[0].defs.join('; '));
  // Only substitute a real definition — not another bare redirect or nothing —
  // so we never chase a chain or blank out the tooltip.
  return resolved && !XREF_RE.test(resolved) ? resolved : gloss;
}

// Show at most this many senses. CC-CEDICT orders senses roughly common-first,
// so the tail of a huge entry (就 has 20+) is archaic/niche usage that buries
// the meaning a learner needs.
const MAX_SENSES = 8;

// Cleaned, cross-reference-resolved gloss ready for display, capped to the
// leading senses ("…" marks the cut).
export function displayGloss(defs: string[]): string {
  const gloss = resolveGloss(cleanGloss(defs.join('; ')));
  const senses = gloss.split('; ');
  return senses.length > MAX_SENSES ? `${senses.slice(0, MAX_SENSES).join('; ')}; …` : gloss;
}

// Usage-register tags describe WHEN a sense is used (formality, region,
// politeness) — those senses move to their own labeled tooltip line so main
// meanings stay uncluttered. Meaning-relationship tags ((figurative),
// (literally), domains) stay inline: in an idiom entry the (figurative) sense
// IS the main meaning and must not be demoted.
const REGISTER_LABELS = new Set([
  'euphemistic',
  'colloquial',
  'slang',
  'vulgar',
  'derogatory',
  'dialect',
  'Taiwan',
  'literary',
  'dated',
  'archaic',
  'honorific',
]);

export interface SenseGroup {
  label: string; // e.g. "euphemistic" or "colloquial, Taiwan"
  text: string; // that group's senses, "; "-joined
}

export interface GlossView {
  main: string; // untagged senses (capped), "; "-joined
  groups: SenseGroup[]; // register-tagged senses, in first-appearance order
}

// Split a cleaned sense's leading/trailing register tags from its text.
// Handles stacked tags: "(colloquial) (Taiwan) x" and trailing "x (vulgar)".
function splitRegister(sense: string): { text: string; labels: string[] } {
  const labels: string[] = [];
  let s = sense;
  for (;;) {
    const m = /^\(([^()]{1,12})\)\s*/.exec(s);
    if (!m || !REGISTER_LABELS.has(m[1])) break;
    labels.push(m[1]);
    s = s.slice(m[0].length);
  }
  const t = /\s*\(([^()]{1,12})\)$/.exec(s);
  if (t && REGISTER_LABELS.has(t[1])) {
    labels.push(t[1]);
    s = s.slice(0, t.index);
  }
  return { text: s.trim(), labels };
}

// The tooltip's structured gloss: main senses on one line, register-tagged
// senses grouped onto labeled lines below.
export function glossView(defs: string[]): GlossView {
  const gloss = resolveGloss(cleanGloss(defs.join('; ')));
  const main: string[] = [];
  const groups = new Map<string, string[]>();
  for (const sense of gloss.split('; ')) {
    const { text, labels } = splitRegister(sense);
    if (!text) continue;
    if (labels.length === 0) {
      main.push(sense); // keep as-is, including inline (figurative) etc.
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
    groups: [...groups.entries()].map(([label, senses]) => ({ label, text: senses.join('; ') })),
  };
}

export interface EntryView {
  pinyin: string; // display-ready (tone marks)
  view: GlossView;
}

// A word's entries rendered for display: ranked, resolved, and deduplicated.
// CC-CEDICT keeps separate entries for traditional-form variants that collapse
// to one simplified word (這裡/這裏 → 这里; 㝡/冣 → 最), whose "variant of X"
// glosses resolve to exactly the main entry's text — so duplicates only become
// detectable AFTER cross-reference resolution. ~2100 simplified words carry
// such same-pinyin sibling rows.
export function entryViews(entries: DictEntry[]): EntryView[] {
  const out: EntryView[] = [];
  const seen = new Set<string>();
  for (const e of rankEntries(entries)) {
    const pinyin = pinyinNumToDiacritic(e.pinyin);
    const view = glossView(e.defs);
    const key = [pinyin.toLowerCase(), view.main, ...view.groups.map((g) => `${g.label}\u0001${g.text}`)].join('\u0001');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ pinyin, view });
  }
  return out;
}

// Pinyin for a reduplication, sized to the actual token: cycle the doubled
// form's syllables so the syllable count matches the character count — 哈哈哈 →
// "hā hā hā", 谢谢谢谢 → "xiè xie xiè xie" (which also preserves the tone pattern).
export function repeatRunPinyin(word: string): string | null {
  const chars = [...word];
  if (chars.length < 2 || !chars.every((c) => c === chars[0])) return null;
  const doubled = lookup(chars[0] + chars[0]);
  let sylls: string[] = [];
  if (doubled && doubled.length > 0) {
    sylls = pinyinNumToDiacritic(rankEntries(doubled)[0].pinyin).split(/\s+/).filter(Boolean);
  } else {
    const single = lookup(chars[0]);
    if (single && single.length > 0) sylls = [pinyinNumToDiacritic(pickEntry(single).pinyin)];
  }
  if (sylls.length === 0) return null;
  return chars.map((_, i) => sylls[i % sylls.length]).join(' ');
}

// For a reduplicated token (做做, 对对对) whose doubled form has no dictionary
// entry, the meaning lives on the single base character (做做 "do a bit" → 做
// "to do"). Returns the base character's ranked entries for that fallback, or
// null when it doesn't apply (not a reduplication, or the word/doubled form
// has its own entry — 谢谢谢谢 → 谢谢 is handled by the normal path).
export function redupFallbackEntries(word: string): DictEntry[] | null {
  const chars = [...word];
  if (chars.length < 2 || !isRepeatRun(word)) return null;
  if (lookup(word) || lookup(chars[0] + chars[0])) return null;
  const base = lookup(chars[0]);
  return base && base.length > 0 ? rankEntries(base) : null;
}

// The dictionary key that carries a word token's meaning and HSK level. A run
// of three or more of one character (对对对, 谢谢谢谢) is not itself a dictionary
// word, so it is keyed by its doubled form (对对, 谢谢).
function glossKeyOf(word: string): string {
  const chars = [...word];
  return chars.length > 2 && isRepeatRun(word) && !lookup(word) ? chars[0] + chars[0] : word;
}

// The gloss shown for a reduplication whose meaning comes from its base
// character (see redupFallbackEntries).
function redupGloss(word: string, base: DictEntry[]): string {
  return `reduplication of ${[...word][0]} · ${displayGloss(base[0].defs)}`;
}

export interface CharView {
  char: string;
  // The character's reading and gloss; null when it has no dictionary entry.
  entry: { pinyin: string; gloss: string } | null;
}

// Everything the UI says about one word token. The hover tooltip, the Anki
// card and the offline eval all render this one structure.
export interface WordView {
  level: number | null; // HSK level (1–7, where 7 is the combined 7–9 band)
  // Each distinct reading with its senses, best first. Empty when the word has
  // no dictionary entry, or the dictionary has not loaded yet.
  readings: EntryView[];
  // Per-character breakdown of a multi-character word (公交车 → 公 public / 交
  // hand over / 车 vehicle); empty for a single character.
  characters: CharView[];
}

// Priority: curated override → dictionary entries (a long reduplication keyed
// by its doubled form) → reduplication base-character fallback.
export function wordView(word: string): WordView {
  const chars = [...word];
  const key = glossKeyOf(word);
  const override = getOverride(key);
  const entries = lookup(key);
  const ranked = entries && entries.length > 0 ? rankEntries(entries) : null;
  const redupFb = redupFallbackEntries(word);

  let readings: EntryView[] = [];
  if (override) {
    readings = [{ pinyin: override.pinyin, view: { main: override.gloss, groups: [] } }];
  } else if (ranked) {
    readings = entryViews(ranked);
    // A run of three or more shows only its best reading, with the pinyin
    // cycled to the token's length (哈哈哈 → hā hā hā).
    const runPinyin = chars.length > 2 && isRepeatRun(word) ? repeatRunPinyin(word) : null;
    if (runPinyin) readings = [{ ...readings[0], pinyin: runPinyin }];
  } else if (redupFb) {
    readings = [
      {
        pinyin: repeatRunPinyin(word) ?? '',
        view: { main: redupGloss(word, redupFb), groups: [] },
      },
    ];
  }

  const characters: CharView[] = [];
  if (chars.length > 1 && isLoaded()) {
    // Use the word's own pinyin to pick each character's reading in context, so
    // polyphonic characters resolve correctly (行 in 银行 → háng, not xíng).
    // Chinese is ~one syllable per character, so we can align 1:1 when the
    // counts match; otherwise fall back to the character's best entry.
    const wordSylls = (ranked?.[0].pinyin ?? '').trim().split(/\s+/).filter(Boolean);
    const aligned = wordSylls.length === chars.length;
    const seen = new Set<string>();
    chars.forEach((char, k) => {
      if (seen.has(char)) return;
      seen.add(char);
      const charOverride = getOverride(char);
      const charEntries = lookup(char);
      if (charOverride) {
        characters.push({ char, entry: { pinyin: charOverride.pinyin, gloss: charOverride.gloss } });
      } else if (charEntries && charEntries.length > 0) {
        const e = pickEntry(charEntries, aligned ? wordSylls[k] : undefined);
        characters.push({
          char,
          entry: { pinyin: pinyinNumToDiacritic(e.pinyin), gloss: displayGloss(e.defs.slice(0, 2)) },
        });
      } else {
        characters.push({ char, entry: null });
      }
    });
  }

  return {
    level: hskLevel(key) ?? (redupFb ? hskLevel(chars[0]) : null),
    readings,
    characters,
  };
}

// Best flat gloss for a word, with the same priority as wordView. Empty string
// when nothing is known. Used where one display-ready line is needed (word
// lists), so register tags stay inline rather than split into groups.
export function bestGloss(word: string): string {
  const key = glossKeyOf(word);
  const ov = getOverride(key);
  if (ov) return ov.gloss;
  const entries = lookup(key);
  if (entries && entries.length > 0) return displayGloss(rankEntries(entries)[0].defs);
  const fb = redupFallbackEntries(word);
  if (fb) return redupGloss(word, fb);
  return '';
}

export interface VideoStats {
  tokens: number; // Han word tokens across all cues
  knownTokens: number; // of those, known — raw token coverage
  uniqueWords: number;
  knownUnique: number;
  // Comprehension proxies. Token coverage overstates understanding badly:
  // function words (是/的/了) are frequent but carry almost no meaning, and
  // research puts comfortable comprehension at ~95-98% coverage.
  infoTotal: number; // Σ surprisal (-log p) over tokens — total information
  infoKnown: number; // information carried by known tokens ("meaning known")
  linesTotal: number; // cues containing at least one Han word
  linesFull: number; // every word known — "lines you can fully follow"
  lines90: number; // ≥90% of words known
  wordsTo95: number; // unknown words (by in-video count) to reach 95% coverage
  themeKnown: number; // of the video's most distinctive words (TF·surprisal)…
  themeTotal: number; // …how many are known
  topUnknown: { word: string; count: number; pinyin: string; gloss: string }[];
}

// Difficulty stats for a video's cues against a known-word set. Pure — the
// caller supplies the known-word predicate. topUnknown is ranked by
// distinctiveness (in-video count × global surprisal, i.e. TF-IDF), so it
// surfaces the video's theme words (零钱, 温泉) rather than filler (嗯, 那).
export function videoStats(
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
    for (const { segment, kind } of segmentLine(cue.text)) {
      if (kind !== 'word') continue;
      const known = isKnownWord(segment);
      const surprisal = -wordLogProb(segment);
      tokens++;
      lineTokens++;
      infoTotal += surprisal;
      if (known) {
        knownTokens++;
        lineKnown++;
        infoKnown += surprisal;
      }
      counts.set(segment, (counts.get(segment) ?? 0) + 1);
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
    const surprisal = -wordLogProb(w);
    // log-damped TF so a filler said 15× doesn't outrank a topic word said 4×.
    // Multi-char repeat-runs (对对对) are merge artifacts, never theme (a
    // single character is trivially a "run" — keep those).
    const isRedup = [...w].length > 1 && isRepeatRun(w);
    if (surprisal >= THEME_MIN_SURPRISAL && !isRedup) {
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
    pinyin: wordPinyin(word),
    // keep list rows scannable: lead with the first couple of senses
    gloss: bestGloss(word).split('; ').slice(0, 2).join('; '),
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

// Word-level pinyin (tone marks) for the inline-gloss / pinyin mode.
export function wordPinyin(word: string): string {
  const ov = getOverride(word);
  if (ov) return ov.pinyin;
  const rr = repeatRunPinyin(word);
  if (rr) return rr;
  const chars = [...word];
  const entries = lookup(word);
  if (entries && entries.length > 0) return pinyinNumToDiacritic(rankEntries(entries)[0].pinyin);
  if (chars.length > 1) {
    const parts = chars.map((c) => {
      const ce = lookup(c);
      return ce ? pinyinNumToDiacritic(pickEntry(ce).pinyin) : '';
    });
    if (parts.some((p) => p)) return parts.filter(Boolean).join(' ');
  }
  return '';
}

const MAX_WORD = 6;

export interface Token {
  segment: string;
  // 'word': a Chinese word — hoverable, and tracked as known/unknown.
  // 'number': an Arabic numeral run — hoverable (computed reading), not tracked.
  // 'text': anything else (punctuation, spaces, other scripts), shown as-is.
  kind: 'word' | 'number' | 'text';
}

// Frequency-weighted (Viterbi) segmentation of a run of Chinese: find the split
// into CC-CEDICT words (or single characters) that maximizes total word
// log-probability. This resolves greedy ambiguities correctly — 有一点点 →
// 有 / 一点点 (not 有一点 / orphaned 点), 买价格 → 买 / 价格 (not 买价 / 格) —
// because it prefers the more frequent word sequence overall.
function viterbiHan(s: string): string[] {
  const n = s.length;
  const best = new Array<number>(n + 1).fill(-Infinity);
  const back = new Array<number>(n + 1).fill(0);
  best[0] = 0;
  for (let i = 1; i <= n; i++) {
    for (let len = 1; len <= Math.min(MAX_WORD, i); len++) {
      const j = i - len;
      const word = s.slice(j, i);
      if (len === 1 || has(word)) {
        const score = best[j] + wordLogProb(word);
        if (score > best[i]) {
          best[i] = score;
          back[i] = j;
        }
      }
    }
  }
  const out: string[] = [];
  for (let i = n; i > 0; i = back[i]) out.unshift(s.slice(back[i], i));
  return out;
}

// Greedy forward maximum-matching fallback, used after the dictionary loads but
// before the frequency table does (the line re-renders once frequency arrives).
function greedyHan(s: string): string[] {
  const out: string[] = [];
  const n = s.length;
  let i = 0;
  while (i < n) {
    let matched = '';
    for (let len = Math.min(4, n - i); len >= 2; len--) {
      if (has(s.slice(i, i + len))) {
        matched = s.slice(i, i + len);
        break;
      }
    }
    out.push(matched || s[i]);
    i += matched ? matched.length : 1;
  }
  return out;
}

// Collapse reduplicated onomatopoeia — a run of the same character (哈哈哈,
// 呵呵呵) — into one token, rather than the segmenter's arbitrary 哈哈 / 哈 split.
export function isRepeatRun(s: string): boolean {
  const chars = [...s];
  return chars.length > 0 && chars.every((c) => c === chars[0]);
}
function mergeRepeats(words: string[]): string[] {
  const out: string[] = [];
  for (const w of words) {
    const last = out.length - 1;
    if (last >= 0 && isRepeatRun(out[last]) && isRepeatRun(w) && [...out[last]][0] === [...w][0]) {
      out[last] += w;
    } else {
      out.push(w);
    }
  }
  return out;
}

// Split a line into tokens: Chinese runs (segmented by word), numeric runs, and
// other runs (punctuation/latin). Before the dictionary loads we fall back to
// Intl.Segmenter so something renders immediately.
export function segmentLine(text: string): Token[] {
  if (!isLoaded()) {
    return [...segmenter.segment(text)].map((s) => ({
      segment: s.segment,
      kind:
        s.isWordLike && HAN_RE.test(s.segment) ? 'word' : isNumeric(s.segment) ? 'number' : 'text',
    }));
  }
  const tokens: Token[] = [];
  const n = text.length;
  let i = 0;
  while (i < n) {
    const ch = text[i];
    if (HAN_RE.test(ch)) {
      let j = i;
      while (j < n && HAN_RE.test(text[j])) j++;
      const run = text.slice(i, j);
      const words = mergeRepeats(freqLoaded() ? viterbiHan(run) : greedyHan(run));
      for (const w of words) tokens.push({ segment: w, kind: 'word' });
      i = j;
    } else if (/[0-9]/.test(ch)) {
      // A numeric token is a thousands-grouped number (1,000 / 12,345.6) or a
      // plain/decimal number (255 / 3.5). A comma that isn't a real thousands
      // separator — e.g. a count like "1,2,3" — is NOT absorbed, so those split
      // into separate numbers instead of merging into 123.
      const m = /^(?:\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)/.exec(text.slice(i));
      const num = m ? m[0] : ch;
      tokens.push({ segment: num, kind: 'number' });
      i += num.length;
    } else {
      let j = i;
      while (j < n && !HAN_RE.test(text[j]) && !/[0-9]/.test(text[j])) j++;
      tokens.push({ segment: text.slice(i, j), kind: 'text' });
      i = j;
    }
  }
  return tokens;
}
