// Loads the bundled HSK level table (dist/hsk.tsv) for word → level lookups,
// used to show an HSK badge in the tooltip. Lazy: loaded on the first Chinese
// video, once per page.

let levels: Map<string, number> | null = null;
let loading: Promise<void> | null = null;

export function loadHsk(url: string): Promise<void> {
  if (levels) return Promise.resolve();
  if (loading) return loading;
  loading = fetch(url)
    .then((r) => {
      if (!r.ok) throw new Error(`hsk fetch failed: HTTP ${r.status}`);
      return r.text();
    })
    .then((text) => {
      const m = new Map<string, number>();
      for (const line of text.split('\n')) {
        const t = line.indexOf('\t');
        if (t < 0) continue;
        m.set(line.slice(0, t), parseInt(line.slice(t + 1), 10));
      }
      levels = m;
    })
    .catch((err) => {
      loading = null;
      throw err;
    });
  return loading;
}

// Returns the HSK level (1–7, where 7 means the combined 7–9 band), or null.
export function hskLevel(word: string): number | null {
  return levels?.get(word) ?? null;
}

// Every word graded at or below a level. Empty until the table has loaded.
export function wordsUpToLevel(maxLevel: number): string[] {
  return [...(levels ?? [])].filter(([, level]) => level <= maxLevel).map(([word]) => word);
}
