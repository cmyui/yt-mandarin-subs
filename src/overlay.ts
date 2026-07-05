// Renders the subtitle overlay inside the YouTube player, driven by the <video>
// clock. Each Chinese line is segmented into words (Intl.Segmenter); hovering a
// word shows a tooltip with pinyin + dictionary definitions.

import { lookup, isLoaded, has, type DictEntry } from './dict';
import { pinyinNumToDiacritic } from './pinyin';
import { isKnown, toggleKnown } from './known';
import { hskLevel } from './hsk';
import { cardinalReading, digitReading, isNumeric } from './numbers';
import { getOverride } from './overrides';
import { freqLoaded, wordLogProb } from './freq';
import { getModes } from './modes';

export interface RenderCue {
  startMs: number;
  endMs: number;
  text: string;
}

const STYLE_ID = 'mss-style';
const OVERLAY_ID = 'mss-overlay';
const TOOLTIP_ID = 'mss-tooltip';
const HAN_RE = /[㐀-鿿]/; // CJK ideographs

const segmenter = new Intl.Segmenter('zh', { granularity: 'word' });

let cues: RenderCue[] = [];
let enCues: RenderCue[] = []; // English translation cues (dual-sub), own timing
let overlayEl: HTMLDivElement | null = null;
let lineEl: HTMLDivElement | null = null;
let enEl: HTMLDivElement | null = null;
let tooltipEl: HTMLDivElement | null = null;
let resizeObserver: ResizeObserver | null = null;
let running = false;
let enabled = false; // overlay visible? (Chinese video + CC on)
let currentIdx = -1;
let currentEnIdx = -1;

function getPlayer(): HTMLElement | null {
  return (
    document.querySelector<HTMLElement>('#movie_player') ??
    document.querySelector<HTMLElement>('.html5-video-player')
  );
}

function getVideo(): HTMLVideoElement | null {
  return (
    document.querySelector<HTMLVideoElement>('#movie_player video.html5-main-video') ??
    document.querySelector<HTMLVideoElement>('#movie_player video') ??
    document.querySelector<HTMLVideoElement>('video')
  );
}

function ensureStyle(): void {
  if (document.getElementById(STYLE_ID)) return;
  const s = document.createElement('style');
  s.id = STYLE_ID;
  s.textContent = `
    /* Hide YouTube's native captions only on Chinese videos we're handling, so
       normal YouTube CC still works on videos without a Chinese track. */
    html.mss-hide-native .ytp-caption-window-container { display: none !important; }
    #${OVERLAY_ID} {
      position: absolute; left: 0; right: 0; bottom: 2.5%;
      display: flex; flex-direction: column; align-items: center; justify-content: center;
      padding: 0 6%; box-sizing: border-box;
      pointer-events: none; z-index: 40; text-align: center;
      transition: bottom 0.15s ease;
      font-family: "PingFang SC","Microsoft YaHei","Noto Sans CJK SC","Hiragino Sans GB",sans-serif;
    }
    /* When the player controls are visible YouTube drops the ytp-autohide
       class; raise the overlay above the control bar, matching native captions. */
    .html5-video-player:not(.ytp-autohide) #${OVERLAY_ID} { bottom: 72px; }
    #${OVERLAY_ID}.mss-hidden { visibility: hidden; }
    #${OVERLAY_ID} .mss-line {
      display: inline-block; max-width: 100%;
      background: rgba(8,8,8,0.78); color: #fff;
      padding: 0.15em 0.5em; border-radius: 6px;
      line-height: 1.35; font-weight: 500;
      white-space: pre-wrap; word-break: break-word;
      text-shadow: 0 1px 2px rgba(0,0,0,0.6);
    }
    #${OVERLAY_ID} .mss-word {
      pointer-events: auto; cursor: pointer; border-radius: 3px;
      /* Reserve the underline's space on every word so underlined (unknown)
         words don't sit shifted relative to known ones — noticeable with pinyin. */
      border-bottom: 1.5px solid transparent;
      transition: background 0.1s;
    }
    /* Unknown words are underlined as "to learn"; known words render plainly. */
    #${OVERLAY_ID} .mss-word.mss-new { border-bottom-color: rgba(130,190,255,0.75); }
    #${OVERLAY_ID} .mss-word.mss-num { cursor: help; }
    #${OVERLAY_ID} .mss-word:hover { background: rgba(120,180,255,0.35); }
    /* Pinyin mode: pinyin stacked above each word (inline gloss). */
    #${OVERLAY_ID} .mss-word.mss-has-py { display: inline-flex; flex-direction: column; align-items: center; vertical-align: bottom; }
    #${OVERLAY_ID} .mss-py { font-size: 0.5em; line-height: 1.15; font-weight: 400; color: #cfe6ff; white-space: nowrap; }
    /* Listening mode: blur words you already know; hover to reveal. */
    #${OVERLAY_ID} .mss-word.mss-blur { filter: blur(5px); transition: filter 0.12s; }
    #${OVERLAY_ID} .mss-word.mss-blur:hover { filter: none; }
    /* Dual-sub: English translation line below the Chinese. */
    #${OVERLAY_ID} .mss-en {
      display: inline-block; max-width: 100%; margin-top: 4px;
      background: rgba(8,8,8,0.7); color: #e6e6e6;
      padding: 0.1em 0.5em; border-radius: 5px;
      font-size: 0.62em; line-height: 1.3; font-weight: 400;
      text-shadow: 0 1px 2px rgba(0,0,0,0.6);
    }
    #${OVERLAY_ID} .mss-en.mss-hidden { display: none; }
    #${TOOLTIP_ID} {
      position: absolute; z-index: 60; display: none;
      max-width: 340px; text-align: left; pointer-events: none;
      background: rgba(20,20,22,0.97); color: #fff;
      padding: 8px 11px; border-radius: 8px;
      box-shadow: 0 4px 18px rgba(0,0,0,0.55);
      font-family: "PingFang SC","Microsoft YaHei","Noto Sans CJK SC",sans-serif;
    }
    #${TOOLTIP_ID} .mss-tt-word { display: flex; align-items: center; gap: 8px; font-size: 20px; font-weight: 600; line-height: 1.2; }
    #${TOOLTIP_ID} .mss-tt-hsk { font-size: 11px; font-weight: 600; color: #06263a; background: #8fd0ff; border-radius: 4px; padding: 1px 6px; }
    #${TOOLTIP_ID} .mss-tt-pinyin { font-size: 14px; color: #8fd0ff; margin-top: 3px; }
    #${TOOLTIP_ID} .mss-tt-def { font-size: 13px; color: #e8e8e8; margin: 1px 0 6px; }
    #${TOOLTIP_ID} .mss-tt-char { font-size: 13px; color: #e8e8e8; margin: 2px 0; }
    #${TOOLTIP_ID} .mss-tt-char b { color: #8fd0ff; font-weight: 500; }
    #${TOOLTIP_ID} .mss-tt-muted { font-size: 13px; color: #aaa; }
    #${TOOLTIP_ID} .mss-tt-label {
      font-size: 11px; color: #888; margin-top: 6px; padding-top: 5px;
      border-top: 1px solid rgba(255,255,255,0.12);
    }
    #${TOOLTIP_ID} .mss-tt-hint {
      font-size: 11px; color: #999; margin-top: 6px; padding-top: 5px;
      border-top: 1px solid rgba(255,255,255,0.12);
    }
  `;
  document.documentElement.appendChild(s);
}

function ensureOverlay(): boolean {
  const player = getPlayer();
  if (!player) return false;

  const existing = document.getElementById(OVERLAY_ID) as HTMLDivElement | null;
  if (existing && existing.isConnected) {
    overlayEl = existing;
    lineEl = existing.querySelector<HTMLDivElement>('.mss-line');
    enEl = existing.querySelector<HTMLDivElement>('.mss-en');
  } else {
    overlayEl = document.createElement('div');
    overlayEl.id = OVERLAY_ID;
    overlayEl.classList.add('mss-hidden');
    lineEl = document.createElement('div');
    lineEl.className = 'mss-line';
    overlayEl.appendChild(lineEl);
    enEl = document.createElement('div');
    enEl.className = 'mss-en mss-hidden';
    overlayEl.appendChild(enEl);
    player.appendChild(overlayEl);
    currentIdx = -1; // fresh element: force the next frame to re-render
    currentEnIdx = -1;
  }

  tooltipEl = document.getElementById(TOOLTIP_ID) as HTMLDivElement | null;
  if (!tooltipEl || !tooltipEl.isConnected) {
    tooltipEl = document.createElement('div');
    tooltipEl.id = TOOLTIP_ID;
    player.appendChild(tooltipEl);
  }

  if (!resizeObserver) {
    resizeObserver = new ResizeObserver(() => {
      const h = player.clientHeight || 480;
      const px = Math.round(Math.max(15, Math.min(42, h * 0.05)));
      if (overlayEl) overlayEl.style.fontSize = `${px}px`;
    });
    resizeObserver.observe(player);
  }
  return true;
}

function hideTooltip(): void {
  if (tooltipEl) tooltipEl.style.display = 'none';
}

function ttDiv(cls: string, text: string): HTMLDivElement {
  const d = document.createElement('div');
  d.className = cls;
  d.textContent = text;
  return d;
}

// Trim CC-CEDICT editorial noise so the actual translation leads: collapse the
// traditional|simplified notation to just the simplified form (騰衝市|腾冲市 →
// 腾冲市), drop pinyin cross-refs ([ta1 ri4]), parentheticals that cite Chinese
// or run long (etymology/usage prose), classifier notations (CL:...), and
// leading usage notes — while keeping short, useful tags like "(fig.)" or
// "(of a river)". Falls back to the original if cleaning would leave nothing
// (e.g. a word whose whole definition is a parenthetical grammatical note).
function cleanGloss(text: string): string {
  const cleaned = text
    .replace(/\[[^\]]*\]/g, '')
    .replace(/[一-鿿]+\|([一-鿿]+)/g, '$1') // trad|simp headword ref → simplified
    .replace(/\([^)]*[一-鿿][^)]*\)/g, '')
    .replace(/\([^)]{25,}\)/g, '')
    .replace(/\bCL:[^;]*/g, '')
    .replace(/^(?:\s*\([^)]*\)\s*)+/, '')
    .replace(/\(\s*\)/g, '')
    .replace(/\s*;\s*/g, '; ')
    .replace(/\s{2,}/g, ' ')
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

// Rank entries best-first: lowest penalty, then most definitions (a richer
// entry is usually the more common reading — a good local proxy for frequency).
function rankEntries(entries: DictEntry[]): DictEntry[] {
  return [...entries].sort(
    (a, b) => entryPenalty(a) - entryPenalty(b) || b.defs.length - a.defs.length,
  );
}

// Pick the best entry for a character, optionally constrained to a reading
// (the syllable it takes inside the surrounding word).
function pickEntry(entries: DictEntry[], syllable?: string): DictEntry {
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

// Cleaned, cross-reference-resolved gloss ready for display.
function displayGloss(defs: string[]): string {
  return resolveGloss(cleanGloss(defs.join('; ')));
}

// Pinyin for a reduplication, sized to the actual token: cycle the doubled
// form's syllables so the syllable count matches the character count — 哈哈哈 →
// "hā hā hā", 谢谢谢谢 → "xiè xie xiè xie" (which also preserves the tone pattern).
function repeatRunPinyin(word: string): string | null {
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

// Word-level pinyin (tone marks) for the inline-gloss / pinyin mode.
function wordPinyin(word: string): string {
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

function buildWordTooltip(word: string): void {
  if (!tooltipEl) return;
  const chars = [...word];
  // A merged reduplication (哈哈哈, 谢谢谢谢) isn't itself a dictionary word; look
  // up the doubled form for its meaning/HSK level so it matches the 2-character
  // case (谢谢谢谢 → 谢谢 "thank you"), instead of falling back to a lone 谢.
  const glossKey =
    chars.length > 2 && isRepeatRun(word) && !lookup(word) ? chars[0] + chars[0] : word;

  const head = document.createElement('div');
  head.className = 'mss-tt-word';
  const wordSpan = document.createElement('span');
  wordSpan.textContent = word;
  head.appendChild(wordSpan);
  const lvl = hskLevel(glossKey);
  if (lvl !== null) {
    const badge = document.createElement('span');
    badge.className = 'mss-tt-hsk';
    badge.textContent = lvl === 7 ? 'HSK 7–9' : `HSK ${lvl}`;
    head.appendChild(badge);
  }
  tooltipEl.appendChild(head);

  const entries = lookup(glossKey);
  const wordOverride = getOverride(glossKey);
  if (wordOverride) {
    // Curated primary reading/gloss for a high-frequency word.
    tooltipEl.appendChild(ttDiv('mss-tt-pinyin', wordOverride.pinyin));
    tooltipEl.appendChild(ttDiv('mss-tt-def', wordOverride.gloss));
  } else if (isRepeatRun(word) && chars.length >= 2) {
    // Reduplication: pinyin sized to the token (哈哈哈 → hā hā hā), meaning from
    // the doubled form (哈哈 → "laughing out loud").
    const rr = repeatRunPinyin(word);
    if (rr) tooltipEl.appendChild(ttDiv('mss-tt-pinyin', rr));
    const e = entries?.[0];
    if (e) tooltipEl.appendChild(ttDiv('mss-tt-def', cleanGloss(e.defs.join('; '))));
    else if (!rr) {
      tooltipEl.appendChild(ttDiv('mss-tt-muted', isLoaded() ? 'no dictionary entry' : 'loading dictionary…'));
    }
  } else if (entries && entries.length > 0) {
    for (const e of rankEntries(entries)) {
      tooltipEl.appendChild(ttDiv('mss-tt-pinyin', pinyinNumToDiacritic(e.pinyin)));
      tooltipEl.appendChild(ttDiv('mss-tt-def', displayGloss(e.defs)));
    }
  } else if (!isLoaded()) {
    tooltipEl.appendChild(ttDiv('mss-tt-muted', 'loading dictionary…'));
  } else if (chars.length === 1) {
    tooltipEl.appendChild(ttDiv('mss-tt-muted', 'no dictionary entry'));
  }

  // Per-character breakdown for multi-character words — the compositional view
  // (公交车 → 公 public / 交 hand over / 车 vehicle), shown alongside the word
  // meaning above.
  if (isLoaded() && chars.length > 1) {
    tooltipEl.appendChild(ttDiv('mss-tt-label', 'characters'));
    // Use the word's own pinyin to pick each character's reading in context, so
    // polyphonic characters resolve correctly (行 in 银行 → háng, not xíng).
    // Chinese is ~one syllable per character, so we can align 1:1 when the
    // counts match; otherwise fall back to the character's first entry.
    const wordSylls = (entries?.[0]?.pinyin ?? '').trim().split(/\s+/).filter(Boolean);
    const aligned = wordSylls.length === chars.length;
    const seen = new Set<string>();
    for (let k = 0; k < chars.length; k++) {
      const ch = chars[k];
      if (seen.has(ch)) continue;
      seen.add(ch);
      const ce = lookup(ch);
      const ovr = getOverride(ch);
      const row = document.createElement('div');
      row.className = 'mss-tt-char';
      if (ovr) {
        const b = document.createElement('b');
        b.textContent = `${ch} ${ovr.pinyin}`;
        row.appendChild(b);
        row.appendChild(document.createTextNode(` · ${ovr.gloss}`));
      } else if (ce && ce.length > 0) {
        const entry = pickEntry(ce, aligned ? wordSylls[k] : undefined);
        const b = document.createElement('b');
        b.textContent = `${ch} ${pinyinNumToDiacritic(entry.pinyin)}`;
        row.appendChild(b);
        row.appendChild(document.createTextNode(` · ${displayGloss(entry.defs.slice(0, 2))}`));
      } else {
        row.textContent = `${ch} · (no entry)`;
      }
      tooltipEl.appendChild(row);
    }
  }

  tooltipEl.appendChild(
    ttDiv('mss-tt-hint', isKnown(word) ? 'click: mark as unknown' : 'click: mark as known'),
  );
}

function buildNumberTooltip(word: string): void {
  if (!tooltipEl) return;
  const head = document.createElement('div');
  head.className = 'mss-tt-word';
  const wordSpan = document.createElement('span');
  wordSpan.textContent = word;
  head.appendChild(wordSpan);
  tooltipEl.appendChild(head);

  const card = cardinalReading(word);
  if (card) {
    tooltipEl.appendChild(ttDiv('mss-tt-pinyin', card.hanzi));
    tooltipEl.appendChild(ttDiv('mss-tt-def', card.pinyin));
  }
  const dig = digitReading(word);
  if (dig && (!card || dig.hanzi !== card.hanzi)) {
    tooltipEl.appendChild(ttDiv('mss-tt-char', `digit by digit: ${dig.hanzi} (${dig.pinyin})`));
  }
  if (!card && !dig) tooltipEl.appendChild(ttDiv('mss-tt-muted', 'number'));
}

function showTooltip(word: string, span: HTMLElement): void {
  const player = getPlayer();
  if (!tooltipEl || !player) return;

  tooltipEl.textContent = '';
  if (isNumeric(word)) buildNumberTooltip(word);
  else buildWordTooltip(word);

  // Position above the word (or below if there's no room), clamped to the player.
  tooltipEl.style.display = 'block';
  const pr = player.getBoundingClientRect();
  const sr = span.getBoundingClientRect();
  const tr = tooltipEl.getBoundingClientRect();
  let left = sr.left - pr.left + sr.width / 2 - tr.width / 2;
  left = Math.max(6, Math.min(left, pr.width - tr.width - 6));
  let top = sr.top - pr.top - tr.height - 8;
  if (top < 6) top = sr.bottom - pr.top + 8;
  tooltipEl.style.left = `${left}px`;
  tooltipEl.style.top = `${top}px`;
}

const MAX_WORD = 6;

interface Token {
  segment: string;
  isWordLike: boolean;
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
function isRepeatRun(s: string): boolean {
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
function segmentLine(text: string): Token[] {
  if (!isLoaded()) {
    return [...segmenter.segment(text)].map((s) => ({
      segment: s.segment,
      isWordLike: s.isWordLike ?? false,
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
      for (const w of words) tokens.push({ segment: w, isWordLike: true });
      i = j;
    } else if (/[0-9]/.test(ch)) {
      // A numeric token is a thousands-grouped number (1,000 / 12,345.6) or a
      // plain/decimal number (255 / 3.5). A comma that isn't a real thousands
      // separator — e.g. a count like "1,2,3" — is NOT absorbed, so those split
      // into separate numbers instead of merging into 123.
      const m = /^(?:\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)/.exec(text.slice(i));
      const num = m ? m[0] : ch;
      tokens.push({ segment: num, isWordLike: true });
      i += num.length;
    } else {
      let j = i;
      while (j < n && !HAN_RE.test(text[j]) && !/[0-9]/.test(text[j])) j++;
      tokens.push({ segment: text.slice(i, j), isWordLike: false });
      i = j;
    }
  }
  return tokens;
}

// Render a line as a mix of hoverable word spans (Chinese) and plain text.
function renderLine(container: HTMLElement, text: string): void {
  container.textContent = '';
  const modes = getModes();
  for (const { segment, isWordLike } of segmentLine(text)) {
    if (isWordLike && HAN_RE.test(segment)) {
      const span = document.createElement('span');
      const known = isKnown(segment);
      let cls = known ? 'mss-word' : 'mss-word mss-new';
      if (modes.blurKnown && known) cls += ' mss-blur';
      span.className = cls;
      if (modes.pinyin) {
        span.classList.add('mss-has-py');
        const py = document.createElement('span');
        py.className = 'mss-py';
        py.textContent = wordPinyin(segment);
        span.appendChild(py);
        span.appendChild(document.createTextNode(segment));
      } else {
        span.textContent = segment;
      }
      span.addEventListener('mouseenter', () => showTooltip(segment, span));
      span.addEventListener('mouseleave', hideTooltip);
      span.addEventListener('click', () => {
        void toggleKnown(segment);
        rerenderCurrent(); // reflect the new known/unknown state immediately
      });
      container.appendChild(span);
    } else if (isNumeric(segment)) {
      // Numbers get a hover reading but aren't part of known-word tracking.
      const span = document.createElement('span');
      span.className = 'mss-word mss-num';
      span.textContent = segment;
      span.addEventListener('mouseenter', () => showTooltip(segment, span));
      span.addEventListener('mouseleave', hideTooltip);
      container.appendChild(span);
    } else {
      container.appendChild(document.createTextNode(segment));
    }
  }
}

function activeCueIndexIn(arr: RenderCue[], tMs: number): number {
  let found = -1;
  for (let i = 0; i < arr.length; i++) {
    const c = arr[i];
    if (c.startMs <= tMs && tMs < c.endMs) found = i;
    else if (c.startMs > tMs) break;
  }
  return found;
}

function loop(): void {
  if (!overlayEl || !overlayEl.isConnected || !lineEl) {
    ensureStyle();
    ensureOverlay();
  }
  const video = getVideo();
  if (overlayEl && lineEl && video) {
    if (!enabled) {
      // CC off (or not a Chinese video): keep everything hidden.
      overlayEl.classList.add('mss-hidden');
      enEl?.classList.add('mss-hidden');
      requestAnimationFrame(loop);
      return;
    }
    const modes = getModes();
    const tMs = video.currentTime * 1000;

    // Chinese line
    const idx = cues.length ? activeCueIndexIn(cues, tMs) : -1;
    if (idx !== currentIdx) {
      currentIdx = idx;
      hideTooltip();
      const text = idx >= 0 ? cues[idx].text : '';
      if (text) renderLine(lineEl, text);
      else lineEl.textContent = '';
      overlayEl.classList.toggle('mss-hidden', text.length === 0);
    }

    // English line (dual-sub), matched to playback by its own timestamps.
    if (enEl) {
      if (!modes.english) {
        // Mode off: hide explicitly. The index-diff below can't catch this when
        // currentEnIdx is already -1 (e.g. right after a mode-change re-render).
        if (!enEl.classList.contains('mss-hidden')) {
          enEl.classList.add('mss-hidden');
          enEl.textContent = '';
        }
        currentEnIdx = -1;
      } else {
        const enIdx = enCues.length ? activeCueIndexIn(enCues, tMs) : -1;
        if (enIdx !== currentEnIdx) {
          currentEnIdx = enIdx;
          const enText = enIdx >= 0 ? enCues[enIdx].text : '';
          enEl.textContent = enText;
          enEl.classList.toggle('mss-hidden', enText.length === 0);
        }
      }
    }
  }
  requestAnimationFrame(loop);
}

export function setCues(next: RenderCue[]): void {
  cues = next;
  currentIdx = -1;
  ensureStyle();
  ensureOverlay();
  if (lineEl) lineEl.textContent = '';
  hideTooltip();
  overlayEl?.classList.add('mss-hidden');
  if (!running) {
    running = true;
    requestAnimationFrame(loop);
  }
}

// English translation cues for dual-sub mode (matched to playback by their own
// timestamps, independent of the Chinese cue boundaries).
export function setEnglishCues(next: RenderCue[]): void {
  enCues = next;
  currentEnIdx = -1;
}

// Reflect YouTube's caption state: hide native captions on Chinese videos we
// handle, and show our overlay only when the CC button is on. `applies` = the
// video has a Chinese track.
export function applyState(applies: boolean, ccOn: boolean): void {
  ensureStyle();
  document.documentElement.classList.toggle('mss-hide-native', applies);
  const on = applies && ccOn;
  if (on !== enabled) {
    enabled = on;
    if (!enabled) {
      overlayEl?.classList.add('mss-hidden');
      enEl?.classList.add('mss-hidden');
      hideTooltip();
    } else {
      currentIdx = -1;
      currentEnIdx = -1;
    }
  }
  if (!running) {
    running = true;
    requestAnimationFrame(loop);
  }
}

export function clearCues(): void {
  cues = [];
  enCues = [];
  currentIdx = -1;
  currentEnIdx = -1;
  if (lineEl) lineEl.textContent = '';
  if (enEl) {
    enEl.textContent = '';
    enEl.classList.add('mss-hidden');
  }
  hideTooltip();
  overlayEl?.classList.add('mss-hidden');
}

// Force the current line to re-render on the next frame (e.g. after the known
// set or display modes change) so highlighting/pinyin/blur reflect the new state.
export function rerenderCurrent(): void {
  currentIdx = -1;
  currentEnIdx = -1;
}
