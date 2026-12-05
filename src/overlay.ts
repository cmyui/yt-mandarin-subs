// Renders the subtitle overlay inside the YouTube player, driven by the <video>
// clock. Each line of the study language is segmented into words; hovering a
// word shows a tooltip with its dictionary entries. Segmentation and what a
// word says are decided by the study language's engine (a Language, pure and
// also used by the offline eval harness); this file owns the DOM.

import { isKnown, toggleKnown } from './known';
import { cardinalReading, digitReading, isNumeric } from './numbers';
import { getModes } from './modes';
import { LANGUAGES } from './languages';
import { videoStats, type Language, type VideoStats } from './lang';

export interface RenderCue {
  startMs: number;
  endMs: number;
  text: string;
}

const STYLE_ID = 'mss-style';
const OVERLAY_ID = 'mss-overlay';
const TOOLTIP_ID = 'mss-tooltip';

let cues: RenderCue[] = [];
let lang: Language = LANGUAGES.zh; // the study language of `cues`
let enCues: RenderCue[] = []; // English translation cues (dual-sub), own timing
let overlayEl: HTMLDivElement | null = null;
let lineEl: HTMLDivElement | null = null;
let enEl: HTMLDivElement | null = null;
let tooltipEl: HTMLDivElement | null = null;
let resizeObserver: ResizeObserver | null = null;
let running = false;
let enabled = false; // overlay visible? (video with a study-language track + CC on)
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
    /* Hide YouTube's native captions only on videos we're handling, so normal
       YouTube CC still works on videos without a study-language track. */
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
    /* Vietnamese: a font that carries its stacked diacritics, so a word is not
       pieced together from fallback glyphs of the CJK fonts above. */
    #${OVERLAY_ID}.mss-vi, #${TOOLTIP_ID}.mss-vi {
      font-family: -apple-system, system-ui, "Segoe UI", Roboto, "Noto Sans", sans-serif;
    }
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
    /* Dual-sub: English translation line below the study-language line. */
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
    /* Register label for grouped senses (euphemistic / colloquial / Taiwan...) */
    #${TOOLTIP_ID} .mss-tt-regtag { font-style: italic; color: #9fb6c9; }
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
  overlayEl.classList.toggle('mss-vi', lang.code === 'vi');
  tooltipEl.classList.toggle('mss-vi', lang.code === 'vi');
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

function buildWordTooltip(word: string): void {
  if (!tooltipEl) return;
  // What to say about the word is decided in the engine (wordView); this only
  // lays it out.
  const { hskLevel, entries, parts } = lang.wordView(word);

  const head = document.createElement('div');
  head.className = 'mss-tt-word';
  const wordSpan = document.createElement('span');
  wordSpan.textContent = word;
  head.appendChild(wordSpan);
  if (hskLevel !== null) {
    const badge = document.createElement('span');
    badge.className = 'mss-tt-hsk';
    badge.textContent = hskLevel === 7 ? 'HSK 7–9' : `HSK ${hskLevel}`;
    head.appendChild(badge);
  }
  tooltipEl.appendChild(head);

  for (const { heading, view } of entries) {
    tooltipEl.appendChild(ttDiv('mss-tt-pinyin', heading));
    // Main senses on one line; register-tagged senses (euphemistic,
    // colloquial, Taiwan...) each on their own labeled line below.
    if (view.main) tooltipEl.appendChild(ttDiv('mss-tt-def', view.main));
    for (const g of view.groups) {
      const row = document.createElement('div');
      row.className = 'mss-tt-def';
      const tag = document.createElement('span');
      tag.className = 'mss-tt-regtag';
      tag.textContent = g.label;
      row.appendChild(tag);
      row.appendChild(document.createTextNode(` · ${g.text}`));
      tooltipEl.appendChild(row);
    }
  }
  if (entries.length === 0) {
    tooltipEl.appendChild(
      ttDiv('mss-tt-muted', lang.dictLoaded() ? 'no dictionary entry' : 'loading dictionary…'),
    );
  }

  if (parts.length > 0) {
    tooltipEl.appendChild(ttDiv('mss-tt-label', lang.partsLabel));
    for (const { text, entry } of parts) {
      const row = document.createElement('div');
      row.className = 'mss-tt-char';
      if (entry) {
        const b = document.createElement('b');
        b.textContent = entry.heading ? `${text} ${entry.heading}` : text;
        row.appendChild(b);
        row.appendChild(document.createTextNode(` · ${entry.gloss}`));
      } else {
        row.textContent = `${text} · (no entry)`;
      }
      tooltipEl.appendChild(row);
    }
  }

  tooltipEl.appendChild(
    ttDiv('mss-tt-hint', isKnown(lang.code, word) ? 'click: mark as unknown' : 'click: mark as known'),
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

// Render a line as a mix of hoverable word spans and plain text.
function renderLine(container: HTMLElement, text: string): void {
  container.textContent = '';
  const modes = getModes();
  for (const { segment, kind } of lang.segmentLine(text)) {
    if (kind === 'word') {
      const span = document.createElement('span');
      const known = isKnown(lang.code, segment);
      let cls = known ? 'mss-word' : 'mss-word mss-new';
      if (modes.blurKnown && known) cls += ' mss-blur';
      span.className = cls;
      if (modes.pinyin && lang.annotation) {
        span.classList.add('mss-has-py');
        const py = document.createElement('span');
        py.className = 'mss-py';
        py.textContent = lang.annotation(segment);
        span.appendChild(py);
        span.appendChild(document.createTextNode(segment));
      } else {
        span.textContent = segment;
      }
      span.addEventListener('mouseenter', () => showTooltip(segment, span));
      span.addEventListener('mouseleave', hideTooltip);
      span.addEventListener('click', () => {
        void toggleKnown(lang.code, segment);
        rerenderCurrent(); // reflect the new known/unknown state immediately
      });
      container.appendChild(span);
    } else if (kind === 'number') {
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
      // CC off (or no study-language track): keep everything hidden.
      overlayEl.classList.add('mss-hidden');
      enEl?.classList.add('mss-hidden');
      requestAnimationFrame(loop);
      return;
    }
    const modes = getModes();
    const tMs = video.currentTime * 1000;

    // Study-language line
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

export function setCues(next: RenderCue[], language: Language): void {
  cues = next;
  lang = language;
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
// timestamps, independent of the study-language cue boundaries).
export function setEnglishCues(next: RenderCue[]): void {
  enCues = next;
  currentEnIdx = -1;
}

// Reflect YouTube's caption state: hide native captions on videos we handle,
// and show our overlay only when the CC button is on. `applies` = the video
// has a study-language track.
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

// Difficulty stats for the currently loaded video (null until its cues, the
// dictionary, and the frequency table — which the information-weighted
// metrics depend on — are ready). Served to the popup.
export function currentVideoStats(): VideoStats | null {
  if (cues.length === 0 || !lang.dictLoaded() || !lang.freqLoaded()) return null;
  return videoStats(lang, cues, (word) => isKnown(lang.code, word));
}
