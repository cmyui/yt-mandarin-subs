// Build assets/vi-dict.tsv — the Vietnamese → English dictionary — from the
// Vietnamese entries of English Wiktionary, as extracted by wiktextract and
// published at kaikki.org (CC BY-SA 4.0):
//   curl -sL https://kaikki.org/dictionary/Vietnamese/kaikki.org-dictionary-Vietnamese.jsonl -o /tmp/vi.jsonl
//   node scripts/build-vi-dict.mjs /tmp/vi.jsonl
//
// Output: one line per (headword, part of speech) entry, tab-separated:
//   headword  part-of-speech  sense  sense  ...
// A sense that carries usage-register labels is written `{colloquial, Southern
// Vietnam} gloss`; any other leading label stays inline: `(of men) handsome`.
import { readFileSync, writeFileSync } from 'node:fs';

const src = process.argv[2] ?? '/tmp/vi.jsonl';

// Wiktionary also files Han/Nôm characters and their romanizations under
// Vietnamese; captions are written in the Latin alphabet, so only those
// headwords are kept.
const HAN = /[⺀-鿿\u{20000}-\u{3FFFF}]/u;
const SKIP_POS = new Set(['romanization', 'character', 'syllable', 'punct', 'symbol', 'affix', 'counter']);

// Labels that say WHEN or WHERE a sense is used. Senses carrying one are shown
// on their own labeled line; every other label (topic, "figurative", "of a
// person"...) stays inline with the gloss.
const REGISTER = new Set([
  'colloquial', 'informal', 'slang', 'Internet slang', 'vulgar', 'derogatory', 'humorous',
  'euphemistic', 'formal', 'literary', 'dialectal', 'Northern Vietnam', 'North Central Vietnam',
  'Central Vietnam', 'Southern Vietnam', 'obsolete', 'archaic', 'dated', 'rare', 'uncommon',
]);

// Senses that carry no meaning of their own:
// - the spelling with the tone mark on the other vowel (hòa for hoà) is the
//   same word, and lookups ignore tone-mark placement;
// - a phrase that only means the sum of its words ("see cả, nhà") is better
//   shown as those separate words.
const STUB = /^(?:Traditional tone placement spelling of |Used other than figuratively or idiomatically)/;

// One gloss as { text, labels, target }: usage-register labels are split from
// the leading parenthetical, the rest of which stays inline.
function parseGloss(raw, target) {
  let text = raw.replace(/\s+/g, ' ').trim();
  const labels = [];
  const lead = /^\(([^()]*)\)\s+/.exec(text);
  if (lead) {
    const inline = [];
    for (const item of lead[1].split(', ')) (REGISTER.has(item) ? labels : inline).push(item);
    text = (inline.length ? `(${inline.join(', ')}) ` : '') + text.slice(lead[0].length);
  }
  return { text, labels, target };
}

// The senses one Wiktionary sense contributes. A subsense comes as the chain
// [parent gloss, ..., own gloss], and the parent ("with; together with") is
// usually not listed on its own, so every gloss in the chain is emitted; the
// caller drops the repeats.
function sensesOf(s) {
  const chain = s.raw_glosses ?? s.glosses ?? [];
  if ((s.tags ?? []).includes('no-gloss') || chain.some((g) => STUB.test(g))) return [];
  const target = (s.alt_of ?? s.form_of)?.[0]?.word ?? null;
  return chain.map((g, k) => parseGloss(g, k === chain.length - 1 ? target : null));
}

// headword -> [{ pos, senses }], in Wiktionary order
const entries = new Map();
for (const line of readFileSync(src, 'utf8').split('\n')) {
  if (!line) continue;
  const e = JSON.parse(line);
  const word = e.word.normalize('NFC');
  if (HAN.test(word) || SKIP_POS.has(e.pos)) continue;
  const seen = new Set();
  const senses = (e.senses ?? []).flatMap(sensesOf).filter((s) => {
    const id = `${s.labels}\t${s.text}`;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  if (senses.length === 0) continue;
  const list = entries.get(word);
  if (list) list.push({ pos: e.pos, senses });
  else entries.set(word, [{ pos: e.pos, senses }]);
}

// An entry that only points at another spelling ("Alternative spelling of lí")
// gets that word's entries instead, so the tooltip shows a meaning. One hop:
// a target that is itself only a pointer is left as written.
const isPointer = (entry) => entry.senses.every((s) => s.target);
let resolved = 0;
for (const [word, list] of entries) {
  const out = [];
  for (const entry of list) {
    const targets = isPointer(entry) ? [...new Set(entry.senses.map((s) => s.target))] : [];
    const real = targets.flatMap((t) => (entries.get(t) ?? []).filter((x) => !isPointer(x)));
    if (real.length === 0) {
      out.push(entry);
      continue;
    }
    resolved++;
    const samePos = real.filter((x) => x.pos === entry.pos);
    out.push(...(samePos.length ? samePos : real));
  }
  entries.set(word, [...new Set(out)]);
}

const lines = [];
for (const [word, list] of entries) {
  for (const { pos, senses } of list) {
    const cols = senses.map((s) => (s.labels.length ? `{${s.labels.join(', ')}} ` : '') + s.text);
    lines.push([word, pos, ...cols].join('\t'));
  }
}
writeFileSync('assets/vi-dict.tsv', lines.join('\n'), 'utf8');
console.log(
  `wrote assets/vi-dict.tsv: ${entries.size} headwords, ${lines.length} entries ` +
    `(${resolved} spelling-variant entries resolved to their target)`,
);
