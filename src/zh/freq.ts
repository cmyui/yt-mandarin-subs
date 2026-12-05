// Word-frequency data for the frequency-weighted (Viterbi) segmenter. Lazy:
// loaded on the first Chinese video. See scripts/build-freq.mjs for the source.

// Floors for words absent from the frequency list: a multi-character CC-CEDICT
// word is a real word (deserves a modest frequency so non-compositional
// loanwords like 拿铁 aren't shattered); an unknown single character gets a tiny
// floor. Tuned against a real transcript — see the project notes.
const MULTI_CHAR_FLOOR = 20;
const SINGLE_CHAR_FLOOR = 0.5;

let freq: Map<string, number> | null = null;
let logN = 0;
let loading: Promise<void> | null = null;

export function loadFreq(url: string): Promise<void> {
  if (freq) return Promise.resolve();
  if (loading) return loading;
  loading = fetch(url)
    .then((r) => {
      if (!r.ok) throw new Error(`freq fetch failed: HTTP ${r.status}`);
      return r.text();
    })
    .then((text) => {
      const m = new Map<string, number>();
      let n = 0;
      for (const line of text.split('\n')) {
        if (line.startsWith('#N=')) {
          n = parseInt(line.slice(3), 10);
          continue;
        }
        const t = line.indexOf('\t');
        if (t < 0) continue;
        m.set(line.slice(0, t), parseInt(line.slice(t + 1), 10));
      }
      freq = m;
      logN = Math.log(n || 1);
    })
    .catch((err) => {
      loading = null;
      throw err;
    });
  return loading;
}

export function freqLoaded(): boolean {
  return freq !== null;
}

// log-probability of a word. Callers propose only single characters or
// multi-character CC-CEDICT words, so an absent multi-character word is a real
// dictionary word missing from the frequency list → the multi-char floor.
export function wordLogProb(word: string): number {
  let f = freq?.get(word);
  if (f === undefined) f = [...word].length >= 2 ? MULTI_CHAR_FLOOR : SINGLE_CHAR_FLOOR;
  return Math.log(f) - logN;
}
