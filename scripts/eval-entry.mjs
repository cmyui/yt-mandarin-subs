// Offline eval harness (runs under Node, bundled by scripts/eval.mjs). Feeds a
// video's real caption track through the actual extension engine (src/engine.ts
// — the same code the overlay runs) and prints the full breakdown for review:
// per-line segmentation with each word's pinyin, HSK level, and gloss.
//
// Usage (via the orchestrator): node scripts/eval.mjs <videoId|json3> [--words] [--en]
import { readFile } from 'node:fs/promises';
import { loadDict } from '../src/dict.ts';
import { loadHsk } from '../src/hsk.ts';
import { loadFreq } from '../src/freq.ts';
import { cardinalReading } from '../src/numbers.ts';
import { parseJson3 } from '../src/json3.ts';
import * as eng from '../src/engine.ts';
import { loadViDict, loadViFreq, viSegmentLine, viWordView } from '../src/vi.ts';

// The data loaders fetch() their TSVs (in the extension: web-accessible
// resources). Under Node, serve local files through the same interface.
globalThis.fetch = async (p) => new Response(await readFile(String(p)));

const args = process.argv.slice(2);
const wordsMode = args.includes('--words');
const viMode = args.includes('--vi');
const files = args.filter((a) => !a.startsWith('--'));
const [trackFile, enFile] = files;
if (!trackFile) {
  console.error('usage: eval-entry.mjs <track.json3> [en.json3] [--words] [--vi]');
  process.exit(2);
}

if (viMode) {
  await Promise.all([loadViDict('assets/vi-dict.tsv'), loadViFreq('assets/vi-freq.tsv')]);
} else {
  await Promise.all([
    loadDict('assets/cedict.tsv'),
    loadHsk('assets/hsk.tsv'),
    loadFreq('assets/freq.tsv'),
  ]);
}
// The study language's engine: how a line is split and what a word says.
const lang = viMode
  ? { segmentLine: viSegmentLine, wordView: viWordView }
  : { segmentLine: eng.segmentLine, wordView: eng.wordView };

const cues = parseJson3(await readFile(trackFile, 'utf8'));
const enCues = enFile ? parseJson3(await readFile(enFile, 'utf8')) : [];

// One row per word from the same structure the tooltip renders (wordView):
// the best entry's heading (Mandarin: pinyin; Vietnamese: part of speech) and
// senses, and how many entries are shown.
function describe(word) {
  const { hskLevel, entries } = lang.wordView(word);
  if (entries.length === 0) return { pinyin: '', hsk: hskLevel, gloss: '(no entry)', entries: 0 };
  const { heading, view } = entries[0];
  const gloss = view.main + view.groups.map((g) => ` ⟨${g.label}: ${g.text}⟩`).join('');
  return { pinyin: heading, hsk: hskLevel, gloss, entries: entries.length };
}

function fmtTime(ms) {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

const stats = { cues: cues.length, tokens: 0, noEntry: new Map(), multiEntry: new Map() };
const wordTable = new Map(); // word -> {count, ...describe}

for (const cue of cues) {
  const tokens = lang.segmentLine(cue.text);
  const parts = [];
  for (const { segment, kind } of tokens) {
    if (kind === 'word') {
      stats.tokens++;
      const d = describe(segment);
      const row = wordTable.get(segment) ?? { count: 0, ...d };
      row.count++;
      wordTable.set(segment, row);
      if (d.entries === 0) stats.noEntry.set(segment, (stats.noEntry.get(segment) ?? 0) + 1);
      if (d.entries > 1) stats.multiEntry.set(segment, (stats.multiEntry.get(segment) ?? 0) + 1);
      const hsk = d.hsk !== null ? ` H${d.hsk}` : '';
      parts.push(`    ${segment}  ${d.pinyin}${hsk}  ${d.gloss}`);
    } else if (kind === 'number') {
      const card = cardinalReading(segment);
      parts.push(`    ${segment}  ${card ? `${card.hanzi} (${card.pinyin})` : '(number)'}`);
    }
  }
  if (!wordsMode) {
    const seg = tokens.map((t) => t.segment).join(' | ');
    console.log(`[${fmtTime(cue.startMs)}] ${cue.text}`);
    console.log(`  ⤷ ${seg}`);
    const en = enCues.filter((e) => e.startMs < cue.endMs && e.endMs > cue.startMs);
    if (en.length) console.log(`  EN: ${en.map((e) => e.text).join(' ')}`);
    for (const p of parts) console.log(p);
    console.log('');
  }
}

if (wordsMode) {
  const rows = [...wordTable.entries()].sort((a, b) => b[1].count - a[1].count);
  console.log('count\tword\tpinyin\thsk\tentries\tgloss');
  for (const [w, r] of rows) {
    console.log(`${r.count}\t${w}\t${r.pinyin}\t${r.hsk ?? ''}\t${r.entries}\t${r.gloss}`);
  }
}

console.log(`--- stats ---`);
console.log(`cues: ${stats.cues}, word tokens: ${stats.tokens}, unique words: ${wordTable.size}`);
if (!viMode) {
  // Difficulty metrics with an empty known set — the same numbers the popup
  // computes against the user's words, useful for regression diffs.
  const vs = eng.videoStats(cues, () => false, 12);
  console.log(
    `difficulty: info ${Math.round(vs.infoTotal)} bits-ish over ${vs.tokens} tokens, ` +
      `${vs.linesTotal} lines, learn ${vs.wordsTo95} words for 95% coverage`,
  );
  console.log(`theme words: ${vs.topUnknown.map((w) => w.word).join(' ')}`);
}
const pct = (n) => ((100 * n) / Math.max(1, wordTable.size)).toFixed(1);
console.log(`no dictionary entry: ${stats.noEntry.size} unique (${pct(stats.noEntry.size)}%)` +
  (stats.noEntry.size ? ` — ${[...stats.noEntry.keys()].join(' ')}` : ''));
console.log(`multiple ${viMode ? 'entries' : 'readings (ambiguous)'}: ${stats.multiEntry.size} unique (${pct(stats.multiEntry.size)}%)`);
