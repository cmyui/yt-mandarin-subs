// Build assets/freq.tsv — word frequencies for the frequency-weighted (Viterbi)
// segmenter. Source: jieba's dict.txt (MIT licensed), word + frequency counts.
//   curl -sL https://raw.githubusercontent.com/fxsjy/jieba/master/jieba/dict.txt -o /tmp/jieba.txt
//   node scripts/build-freq.mjs /tmp/jieba.txt
//
// We only keep frequencies for words the segmenter can actually propose: single
// characters, or multi-character words that exist in CC-CEDICT (our candidate
// vocabulary). That drops ~250k jieba-only compounds and shrinks the file a lot.
// N (the corpus total) is computed over ALL jieba frequencies and written as a
// header so probabilities stay correct despite the subset.
import { readFileSync, writeFileSync } from 'node:fs';

const src = process.argv[2] ?? '/tmp/jieba.txt';

const cedict = new Set();
for (const line of readFileSync('assets/cedict.tsv', 'utf8').split('\n')) {
  const t = line.indexOf('\t');
  if (t >= 0) cedict.add(line.slice(0, t));
}

let total = 0;
const kept = [];
for (const line of readFileSync(src, 'utf8').split('\n')) {
  const sp = line.indexOf(' ');
  if (sp < 0) continue;
  const word = line.slice(0, sp);
  const freq = parseInt(line.slice(sp + 1), 10);
  if (!freq || freq <= 0) continue;
  total += freq; // N is over the whole corpus
  if ([...word].length === 1 || cedict.has(word)) kept.push(`${word}\t${freq}`);
}

const out = `#N=${total}\n` + kept.join('\n');
writeFileSync('assets/freq.tsv', out, 'utf8');
console.log(`wrote assets/freq.tsv: ${kept.length} entries, N=${total}`);
