// One-time preprocessing: convert the raw CC-CEDICT dump into a compact TSV
// keyed by simplified Chinese. Output line: `simplified\tpinyin\tdef1/def2`.
// Homographs stay as separate lines and are grouped at load time.
import { readFileSync, writeFileSync } from 'node:fs';

const raw = readFileSync('assets/cedict.txt', 'utf8');
const LINE = /^(\S+)\s+(\S+)\s+\[([^\]]*)\]\s+\/(.*)\/\s*$/;

const out = [];
for (const line of raw.split('\n')) {
  if (!line || line.startsWith('#')) continue;
  const m = line.match(LINE);
  if (!m) continue;
  const [, , simplified, pinyin, defs] = m;
  // defs is slash-separated; keep as-is (already had outer slashes stripped by the capture)
  out.push(`${simplified}\t${pinyin}\t${defs}`);
}

writeFileSync('assets/cedict.tsv', out.join('\n'), 'utf8');
console.log(`wrote assets/cedict.tsv: ${out.length} entries`);
