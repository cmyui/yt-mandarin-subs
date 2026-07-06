// Builds the Anki import file for the known-word export. Pure (no DOM/chrome),
// so the offline harness can validate it; the popup just downloads the result.
//
// Format: Anki's text-import header directives followed by tab-separated
// notes. The headers make a plain double-click import Just Work: tab
// separator, HTML fields, "Basic" note type (so nothing needs mapping), a
// dedicated deck, and per-note tags from column 3. Anki matches existing notes
// by the first field, so re-importing a fresh export updates cards instead of
// duplicating them.
//
// Each note: word <TAB> back-HTML <TAB> tags. The back carries everything the
// hover tooltip knows: every distinct reading (pinyin + senses + register
// lines), a per-character breakdown, and the HSK level (also emitted as a tag,
// hsk1..hsk7-9, for filtering inside Anki).

import { lookup } from './dict';
import { hskLevel } from './hsk';
import { getOverride } from './overrides';
import { pinyinNumToDiacritic } from './pinyin';
import {
  entryViews,
  pickEntry,
  displayGloss,
  repeatRunPinyin,
  redupFallbackEntries,
  isRepeatRun,
} from './engine';

export const ANKI_DECK = 'YT Mandarin Subs';

// Field text is HTML (#html:true), so escape content before adding our own
// markup; tabs/newlines would break the row shape.
function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/[\t\n\r]+/g, ' ');
}

const CHAR_STYLE = 'font-size:0.85em;color:#888';
const REG_STYLE = 'font-style:italic';

// The word's dictionary content as card-back HTML — mirrors the tooltip:
// readings with senses and register lines, then a per-character breakdown.
function cardBack(word: string): string {
  const chars = [...word];
  const glossKey =
    chars.length > 2 && isRepeatRun(word) && !lookup(word) ? chars[0] + chars[0] : word;
  const parts: string[] = [];

  const ov = getOverride(glossKey);
  const entries = lookup(glossKey);
  if (ov) {
    parts.push(`<b>${esc(ov.pinyin)}</b><br>${esc(ov.gloss)}`);
  } else if (entries && entries.length > 0) {
    const rr = isRepeatRun(word) && chars.length > 2 ? repeatRunPinyin(word) : null;
    for (const { pinyin, view } of entryViews(entries)) {
      const lines = [`<b>${esc(rr ?? pinyin)}</b>`];
      if (view.main) lines.push(esc(view.main));
      for (const g of view.groups) {
        lines.push(`<span style="${REG_STYLE}">${esc(g.label)}</span> · ${esc(g.text)}`);
      }
      parts.push(lines.join('<br>'));
      if (rr) break; // a reduplication shows its doubled form's first reading only
    }
  } else {
    const fb = redupFallbackEntries(word);
    if (fb) {
      const rr = repeatRunPinyin(word);
      parts.push(
        `<b>${esc(rr ?? '')}</b><br>reduplication of ${esc(chars[0])} · ${esc(displayGloss(fb[0].defs))}`,
      );
    }
  }

  // Per-character breakdown (公交车 → 公 public / 交 hand over / 车 vehicle),
  // reading-aligned like the tooltip so polyphones resolve in context.
  if (chars.length > 1) {
    const wordSylls = (entries?.[0]?.pinyin ?? '').trim().split(/\s+/).filter(Boolean);
    const aligned = wordSylls.length === chars.length;
    const rows: string[] = [];
    const seen = new Set<string>();
    for (let k = 0; k < chars.length; k++) {
      const ch = chars[k];
      if (seen.has(ch)) continue;
      seen.add(ch);
      const ovr = getOverride(ch);
      const ce = lookup(ch);
      if (ovr) rows.push(`${esc(ch)} ${esc(ovr.pinyin)} · ${esc(ovr.gloss)}`);
      else if (ce && ce.length > 0) {
        const entry = pickEntry(ce, aligned ? wordSylls[k] : undefined);
        rows.push(
          `${esc(ch)} ${esc(pinyinNumToDiacritic(entry.pinyin))} · ${esc(displayGloss(entry.defs.slice(0, 2)))}`,
        );
      }
    }
    if (rows.length > 0) parts.push(`<span style="${CHAR_STYLE}">${rows.join('<br>')}</span>`);
  }

  const lvl = hskLevel(glossKey) ?? (redupFallbackEntries(word) ? hskLevel(chars[0]) : null);
  if (lvl !== null) {
    parts.push(`<span style="${CHAR_STYLE}">HSK ${lvl === 7 ? '7–9' : lvl}</span>`);
  }
  return parts.join('<br><br>');
}

function cardTags(word: string): string {
  const chars = [...word];
  const glossKey =
    chars.length > 2 && isRepeatRun(word) && !lookup(word) ? chars[0] + chars[0] : word;
  const lvl = hskLevel(glossKey) ?? (redupFallbackEntries(word) ? hskLevel(chars[0]) : null);
  const tags = ['yt-mandarin-subs'];
  if (lvl !== null) tags.push(`hsk${lvl === 7 ? '7-9' : lvl}`);
  return tags.join(' ');
}

export function buildAnkiExport(words: string[]): string {
  const header = [
    '#separator:Tab',
    '#html:true',
    '#notetype:Basic',
    `#deck:${ANKI_DECK}`,
    '#tags column:3',
  ];
  const rows = words.map((w) => `${esc(w)}\t${cardBack(w)}\t${cardTags(w)}`);
  return `${header.join('\n')}\n${rows.join('\n')}\n`;
}
