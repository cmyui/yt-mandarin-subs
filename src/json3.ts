// Parser for YouTube's json3 timedtext format. Shared by src/page.ts (MAIN
// world) and the offline eval harness (scripts/eval.mjs); no DOM/chrome deps.

export interface Cue {
  startMs: number;
  endMs: number;
  text: string;
}

export function parseJson3(body: string): Cue[] {
  const data = JSON.parse(body);
  const raw: { startMs: number; durMs: number; text: string }[] = (data.events ?? [])
    .filter((e: any) => Array.isArray(e.segs))
    .map((e: any) => ({
      startMs: e.tStartMs ?? 0,
      durMs: e.dDurationMs ?? 0,
      text: e.segs
        .map((s: any) => s.utf8 ?? '')
        .join('')
        .replace(/\n/g, ' ')
        .trim(),
    }))
    .filter((c: { text: string }) => c.text.length > 0);
  raw.sort((a, b) => a.startMs - b.startMs);
  return raw.map((c, i) => ({
    startMs: c.startMs,
    endMs: c.durMs > 0 ? c.startMs + c.durMs : (raw[i + 1]?.startMs ?? c.startMs + 4000),
    text: c.text,
  }));
}
