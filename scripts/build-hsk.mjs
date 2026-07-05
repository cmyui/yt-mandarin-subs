// Build assets/hsk.tsv (word<TAB>level) from the complete-hsk-vocabulary dump.
// Source: https://raw.githubusercontent.com/drkameleon/complete-hsk-vocabulary/main/complete.min.json
// Usage: curl -sL <url> -o /tmp/hsk.json && node scripts/build-hsk.mjs /tmp/hsk.json
//
// Uses the "new" HSK 3.0 levels (tags n1..n7); n7 is the combined 7-9 advanced
// band. Each word maps to its lowest level.
import { readFileSync, writeFileSync } from 'node:fs';

const src = process.argv[2] ?? '/tmp/hsk.json';
const data = JSON.parse(readFileSync(src, 'utf8'));

const level = new Map(); // simplified word -> min new-HSK level
for (const e of data) {
  let min = null;
  for (const tag of e.l ?? []) {
    if (tag[0] === 'n') {
      const n = parseInt(tag.slice(1), 10);
      if (!Number.isNaN(n) && (min === null || n < min)) min = n;
    }
  }
  if (min === null) continue;
  const prev = level.get(e.s);
  if (prev === undefined || min < prev) level.set(e.s, min);
}

const lines = [...level.entries()].map(([w, l]) => `${w}\t${l}`);
writeFileSync('assets/hsk.tsv', lines.join('\n'), 'utf8');
console.log(`wrote assets/hsk.tsv: ${lines.length} words`);
