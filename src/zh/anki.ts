// Builds the Anki package for the known-word export: field content here, the
// .apkg container in src/apkg.ts. No DOM/chrome dependencies, so the offline
// harness can validate the whole export; the popup just downloads the result.
//
// Fields: Word, Reading, Meaning, Characters, HSK (+ tags). The card template
// (see apkg.ts) speaks the word via Anki's built-in {{tts}}. Meaning carries
// every distinct reading (pinyin + senses + register lines) like the hover
// tooltip; Characters is the per-character breakdown; the HSK level is shown
// on the card and also emitted as a tag (hsk1..hsk7-9) for filtering.

import { hskLevelOf, wordView } from './index';
import { buildApkg, DECK_NAME } from './apkg';

export const ANKI_DECK = DECK_NAME;

// Field text is HTML (#html:true), so escape content before adding our own
// markup; tabs/newlines would break the row shape.
function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/[\t\n\r]+/g, ' ');
}

interface Fields {
  reading: string;
  meaning: string;
  characters: string;
  hsk: string;
  tags: string;
}

function fieldsFor(word: string): Fields {
  const { entries, parts } = wordView(word);
  const hskLevel = hskLevelOf(word);

  // Meaning: every distinct reading's senses, register lines italicized.
  const meaningBlocks = entries.map(({ heading, view }) => {
    const lines: string[] = [];
    if (entries.length > 1) lines.push(`<b>${esc(heading)}</b>`);
    if (view.main) lines.push(esc(view.main));
    for (const g of view.groups) lines.push(`<i>${esc(g.label)}</i> · ${esc(g.text)}`);
    return lines.join('<br>');
  });

  // Per-character breakdown; styling comes from the note template.
  const charRows = parts.flatMap(({ text, entry }) =>
    entry ? [`${esc(text)} ${esc(entry.heading)} · ${esc(entry.gloss)}`] : [],
  );

  const tags = ['yt-mandarin-subs'];
  if (hskLevel !== null) tags.push(`hsk${hskLevel === 7 ? '7-9' : hskLevel}`);

  return {
    // Reading: the primary display pinyin (reduplications sized to the token).
    reading: esc(entries[0]?.heading ?? ''),
    meaning: meaningBlocks.join('<br><br>'),
    characters: charRows.join('<br>'),
    hsk: hskLevel !== null ? `HSK ${hskLevel === 7 ? '7–9' : hskLevel}` : '',
    tags: tags.join(' '),
  };
}

// One complete .apkg per export: note type (with the TTS template), deck, and
// all notes. Stable per-word guids make re-imports update cards in place.
export async function buildAnkiPackage(words: string[]): Promise<Uint8Array> {
  return buildApkg(
    words.map((w) => {
      const f = fieldsFor(w);
      return {
        guid: `ytms:${w}`,
        fields: [esc(w), f.reading, f.meaning, f.characters, f.hsk],
        tags: f.tags.split(' '),
      };
    }),
  );
}
