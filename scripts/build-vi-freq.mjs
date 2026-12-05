// Build assets/vi-freq.tsv — how often each Vietnamese word occurs — for the
// segmenter's tie-break between overlapping dictionary words. Source: the
// Vietnamese sentences of Tatoeba (CC BY 2.0 FR), a conversational corpus:
//   curl -sL https://downloads.tatoeba.org/exports/per_language/vie/vie_sentences.tsv.bz2 | bunzip2 > /tmp/vie.tsv
//   node scripts/build-vi-freq.mjs /tmp/vie.tsv
//
// The corpus is not segmented into words, so the counts come from the engine's
// own segmentation: segment with the current counts, recount, and repeat until
// the counts settle. Only dictionary words are written; N, the total number of
// word tokens (names and foreign words included), goes in a `#N=` header.
import { readFileSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import * as esbuild from 'esbuild';

const src = process.argv[2] ?? '/tmp/vie.tsv';
const MAX_ROUNDS = 10;

// Load the TypeScript engine (the same code the extension runs) into this script.
const bundle = await esbuild.build({
  stdin: {
    contents: `
      export { vi } from './src/vi/index.ts';
      export { loadDict } from './src/vi/dict.ts';
      export { setFreq } from './src/vi/freq.ts';`,
    resolveDir: process.cwd(),
    loader: 'ts',
  },
  bundle: true,
  format: 'esm',
  platform: 'node',
  write: false,
});
const { vi, loadDict, setFreq } = await import(
  `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`
);
// The engine fetch()es its data; under Node, serve local files the same way.
globalThis.fetch = async (p) => new Response(await readFile(String(p)));
await loadDict('assets/vi-dict.tsv');

const sentences = readFileSync(src, 'utf8')
  .split('\n')
  .map((line) => line.split('\t')[2])
  .filter(Boolean);

// key -> { count, spellings: lowercased spelling -> count }
function count() {
  const words = new Map();
  let total = 0;
  for (const sentence of sentences) {
    for (const { segment, kind } of vi.segmentLine(sentence)) {
      if (kind !== 'word') continue;
      total++;
      const key = vi.knownKey(segment);
      const w = words.get(key) ?? { count: 0, spellings: new Map() };
      w.count++;
      const spelling = segment.toLowerCase();
      w.spellings.set(spelling, (w.spellings.get(spelling) ?? 0) + 1);
      words.set(key, w);
    }
  }
  return { words, total };
}

let { words, total } = count(); // first pass: no frequencies yet
for (let round = 1, changed = 1; changed > 0 && round <= MAX_ROUNDS; round++) {
  const before = words;
  setFreq(new Map([...before].map(([key, w]) => [key, w.count])), total);
  ({ words, total } = count());
  changed = [...words].filter(([key, w]) => before.get(key)?.count !== w.count).length;
  console.log(`round ${round}: ${words.size} distinct words, ${changed} counts changed`);
}

const lines = [];
for (const [, w] of [...words].sort((a, b) => b[1].count - a[1].count)) {
  const spelling = [...w.spellings].sort((a, b) => b[1] - a[1])[0][0];
  if (vi.wordView(spelling).entries.length > 0) lines.push(`${spelling}\t${w.count}`);
}
writeFileSync('assets/vi-freq.tsv', `#N=${total}\n${lines.join('\n')}`, 'utf8');
console.log(`wrote assets/vi-freq.tsv: ${lines.length} words, N=${total}`);
