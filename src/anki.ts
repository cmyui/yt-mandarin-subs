// Builds the Anki import file for the known-word export. Pure (no DOM/chrome),
// so the offline harness can validate it; the popup just downloads the result.
//
// Format: Anki's text-import header directives followed by tab-separated
// notes targeting the "YT Mandarin Subs" note type — defined by the one-time
// starter deck (assets/anki/, built by scripts/build-anki-starter.py), whose
// card template uses Anki's built-in {{tts}} so every card speaks its word
// with the device's Mandarin voice. Anki matches existing notes by the first
// field, so re-importing a fresh export updates cards instead of duplicating.
//
// Columns: Word, Reading, Meaning, Characters, HSK, tags. The Meaning field
// carries every distinct reading (pinyin + senses + register lines) like the
// hover tooltip; Characters is the per-character breakdown; the HSK level is
// shown on the card and also emitted as a tag (hsk1..hsk7-9) for filtering.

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
export const ANKI_NOTETYPE = 'YT Mandarin Subs';

// Field text is HTML (#html:true), so escape content before adding our own
// markup; tabs/newlines would break the row shape.
function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/[\t\n\r]+/g, ' ');
}

// The dictionary key carrying a word's meaning/level: reduplications collapse
// to their doubled form (对对对 → 对对) when the full run has no entry.
function glossKeyOf(word: string): string {
  const chars = [...word];
  return chars.length > 2 && isRepeatRun(word) && !lookup(word) ? chars[0] + chars[0] : word;
}

interface Fields {
  reading: string;
  meaning: string;
  characters: string;
  hsk: string;
  tags: string;
}

function fieldsFor(word: string): Fields {
  const chars = [...word];
  const glossKey = glossKeyOf(word);
  const ov = getOverride(glossKey);
  const entries = lookup(glossKey);
  const redupFb = !ov && (!entries || entries.length === 0) ? redupFallbackEntries(word) : null;
  const rr = isRepeatRun(word) && chars.length > 2 ? repeatRunPinyin(word) : null;

  // Reading: the primary display pinyin (reduplications sized to the token).
  // Meaning: every distinct reading's senses, register lines italicized.
  let reading = '';
  const meaningBlocks: string[] = [];
  if (ov) {
    reading = ov.pinyin;
    meaningBlocks.push(esc(ov.gloss));
  } else if (entries && entries.length > 0) {
    const views = entryViews(entries);
    reading = rr ?? views[0].pinyin;
    for (const { pinyin, view } of views) {
      const lines: string[] = [];
      if (views.length > 1) lines.push(`<b>${esc(pinyin)}</b>`);
      if (view.main) lines.push(esc(view.main));
      for (const g of view.groups) lines.push(`<i>${esc(g.label)}</i> · ${esc(g.text)}`);
      meaningBlocks.push(lines.join('<br>'));
      if (rr) break; // a reduplication shows its doubled form's first reading only
    }
  } else if (redupFb) {
    reading = repeatRunPinyin(word) ?? '';
    meaningBlocks.push(`reduplication of ${esc(chars[0])} · ${esc(displayGloss(redupFb[0].defs))}`);
  }

  // Per-character breakdown, reading-aligned like the tooltip so polyphones
  // resolve in context (银行 → 行 háng). Styling comes from the note template.
  const charRows: string[] = [];
  if (chars.length > 1) {
    const wordSylls = (entries?.[0]?.pinyin ?? '').trim().split(/\s+/).filter(Boolean);
    const aligned = wordSylls.length === chars.length;
    const seen = new Set<string>();
    for (let k = 0; k < chars.length; k++) {
      const ch = chars[k];
      if (seen.has(ch)) continue;
      seen.add(ch);
      const ovr = getOverride(ch);
      const ce = lookup(ch);
      if (ovr) charRows.push(`${esc(ch)} ${esc(ovr.pinyin)} · ${esc(ovr.gloss)}`);
      else if (ce && ce.length > 0) {
        const entry = pickEntry(ce, aligned ? wordSylls[k] : undefined);
        charRows.push(
          `${esc(ch)} ${esc(pinyinNumToDiacritic(entry.pinyin))} · ${esc(displayGloss(entry.defs.slice(0, 2)))}`,
        );
      }
    }
  }

  const lvl = hskLevel(glossKey) ?? (redupFb ? hskLevel(chars[0]) : null);
  const tags = ['yt-mandarin-subs'];
  if (lvl !== null) tags.push(`hsk${lvl === 7 ? '7-9' : lvl}`);

  return {
    reading: esc(reading),
    meaning: meaningBlocks.join('<br><br>'),
    characters: charRows.join('<br>'),
    hsk: lvl !== null ? `HSK ${lvl === 7 ? '7–9' : lvl}` : '',
    tags: tags.join(' '),
  };
}

export function buildAnkiExport(words: string[]): string {
  const header = [
    '#separator:Tab',
    '#html:true',
    `#notetype:${ANKI_NOTETYPE}`,
    `#deck:${ANKI_DECK}`,
    '#tags column:6',
  ];
  const rows = words.map((w) => {
    const f = fieldsFor(w);
    return [esc(w), f.reading, f.meaning, f.characters, f.hsk, f.tags].join('\t');
  });
  return `${header.join('\n')}\n${rows.join('\n')}\n`;
}
