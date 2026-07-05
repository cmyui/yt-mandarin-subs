// Loads the bundled CC-CEDICT table (dist/cedict.tsv) into an in-memory map for
// word lookups. Lazy: loaded on the first Chinese video, once per page.

export interface DictEntry {
  pinyin: string; // numbered form, e.g. "xian4 jin1"
  defs: string[];
}

let dict: Map<string, DictEntry[]> | null = null;
let loading: Promise<void> | null = null;

export function loadDict(url: string): Promise<void> {
  if (dict) return Promise.resolve();
  if (loading) return loading;
  loading = fetch(url)
    .then((r) => {
      if (!r.ok) throw new Error(`dict fetch failed: HTTP ${r.status}`);
      return r.text();
    })
    .then((text) => {
      const m = new Map<string, DictEntry[]>();
      for (const line of text.split('\n')) {
        const t1 = line.indexOf('\t');
        if (t1 < 0) continue;
        const t2 = line.indexOf('\t', t1 + 1);
        if (t2 < 0) continue;
        const word = line.slice(0, t1);
        const entry: DictEntry = {
          pinyin: line.slice(t1 + 1, t2),
          defs: line.slice(t2 + 1).split('/'),
        };
        const arr = m.get(word);
        if (arr) arr.push(entry);
        else m.set(word, [entry]);
      }
      dict = m;
    })
    .catch((err) => {
      loading = null; // allow a later retry
      throw err;
    });
  return loading;
}

export function lookup(word: string): DictEntry[] | null {
  return dict?.get(word) ?? null;
}

export function has(word: string): boolean {
  return dict?.has(word) ?? false;
}

export function isLoaded(): boolean {
  return dict !== null;
}
