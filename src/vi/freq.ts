// Word-frequency data for the Vietnamese segmenter's tie-break and for the
// video statistics. Lazy: loaded on the first Vietnamese video. See
// scripts/build-vi-freq.mjs for the source.
import { lookupKey } from './dict';

// How often each word occurs in the reference corpus, keyed by lookupKey(word),
// and the corpus's total word count.
let freq: Map<string, number> | null = null;
let total = 1;

export function setFreq(counts: Map<string, number>, corpusTotal: number): void {
  freq = counts;
  total = corpusTotal;
}

export function loadFreq(url: string): Promise<void> {
  if (freq) return Promise.resolve();
  return fetch(url)
    .then((r) => {
      if (!r.ok) throw new Error(`vi freq fetch failed: HTTP ${r.status}`);
      return r.text();
    })
    .then((text) => {
      const counts = new Map<string, number>();
      let corpusTotal = 1;
      for (const line of text.split('\n')) {
        if (line.startsWith('#N=')) {
          corpusTotal = parseInt(line.slice(3), 10);
          continue;
        }
        const [word, count] = line.split('\t');
        if (count) counts.set(lookupKey(word), parseInt(count, 10));
      }
      setFreq(counts, corpusTotal);
    });
}

export function freqLoaded(): boolean {
  return freq !== null;
}

// A word absent from the table counts as seen this often.
const UNSEEN = 0.5;

// Log-probability of a word, given its lookupKey. Without a table every word
// scores alike.
export function wordLogProb(key: string): number {
  return freq ? Math.log((freq.get(key) ?? UNSEEN) / total) : 0;
}
