// Browser-action popup: display-mode toggles, known-word counts per study
// language, HSK seeding and Anki export (Mandarin), and reset. Writes to
// chrome.storage.local; the content script picks up changes and re-renders live.
import { initKnown, knownCount, seedHSK, clearKnown, getKnownWords } from './known';
import { initModes, getModes, setMode, type Modes } from './modes';
import { loadDict } from './dict';
import { loadHsk } from './hsk';
import { buildAnkiPackage, ANKI_DECK } from './anki';
import type { LangCode } from './lang';

const NAMES: Record<LangCode, string> = { zh: 'Mandarin', vi: 'Vietnamese' };
const statusEl = document.getElementById('status')!;

function refreshCount(): void {
  for (const lang of Object.keys(NAMES) as LangCode[]) {
    document.getElementById(`count-${lang}`)!.textContent = knownCount(lang).toLocaleString();
  }
}

// --- "This video" difficulty preview. The content script of the active tab
// computes stats from the loaded cues + known set; here we just render them.
const VIDEO_STATS_MSG = 'YT_MANDARIN_SUBS/GET_VIDEO_STATS';

interface VideoStatsMsg {
  tokens: number;
  knownTokens: number;
  uniqueWords: number;
  knownUnique: number;
  infoTotal: number;
  infoKnown: number;
  linesTotal: number;
  linesFull: number;
  lines90: number;
  wordsTo95: number;
  themeKnown: number;
  themeTotal: number;
  topUnknown: { word: string; count: number; annotation: string; gloss: string }[];
}

async function refreshVideoStats(): Promise<void> {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.id == null) return;
    const stats = (await chrome.tabs.sendMessage(tab.id, {
      type: VIDEO_STATS_MSG,
    })) as VideoStatsMsg | null;
    if (!stats || stats.tokens === 0) return; // no study-language video loaded in this tab
    const pct = (a: number, b: number) => `${Math.round((100 * a) / Math.max(1, b))}%`;
    document.getElementById('video')!.hidden = false;
    document.getElementById('v-pct')!.textContent = pct(stats.knownTokens, stats.tokens);
    // Information-weighted coverage: each word counts by how much meaning it
    // carries (-log p), so 是/的 barely move it while theme words dominate.
    document.getElementById('v-meaning')!.textContent = pct(stats.infoKnown, stats.infoTotal);
    document.getElementById('v-lines')!.textContent = pct(stats.linesFull, stats.linesTotal);
    document.getElementById('v-lines90')!.textContent = pct(stats.lines90, stats.linesTotal);
    document.getElementById('v-theme')!.textContent =
      `${stats.themeKnown}/${stats.themeTotal}`;
    document.getElementById('v-goal')!.textContent = stats.wordsTo95.toLocaleString();
    document.getElementById('v-goal-row')!.hidden = stats.wordsTo95 === 0;
    document.getElementById('v-label')!.hidden = stats.topUnknown.length === 0;
    const list = document.getElementById('v-words')!;
    list.textContent = '';
    for (const w of stats.topUnknown) {
      const row = document.createElement('div');
      row.className = 'vword';
      const word = document.createElement('b');
      word.textContent = w.word;
      const py = document.createElement('span');
      py.className = 'py';
      py.textContent = w.annotation;
      const gl = document.createElement('span');
      gl.className = 'gl';
      gl.textContent = w.gloss;
      row.append(word, py, gl);
      list.appendChild(row);
    }
  } catch {
    // active tab has no content script (not a YouTube page) — leave hidden
  }
}

// The known set syncs to the content script via chrome.storage.onChanged, so
// refresh shortly after a change here (seeding/reset) to reflect it.
function refreshVideoStatsSoon(): void {
  setTimeout(() => void refreshVideoStats(), 250);
}

function setStatus(msg: string): void {
  statusEl.textContent = msg;
}

async function exportAnki(): Promise<void> {
  const words = getKnownWords('zh');
  if (words.length === 0) {
    setStatus('No known words to export yet.');
    return;
  }
  setStatus('Preparing export…');
  try {
    await Promise.all([
      loadDict(chrome.runtime.getURL('cedict.tsv')),
      loadHsk(chrome.runtime.getURL('hsk.tsv')),
    ]);
    // One complete .apkg: note type (with spoken-word TTS template), deck, and
    // all cards. Importing it again later updates existing cards in place.
    const pkg = await buildAnkiPackage(words);
    const blob = new Blob([pkg as BlobPart], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'yt-mandarin-subs.apkg';
    a.click();
    URL.revokeObjectURL(url);
    setStatus(
      `Exported ${words.length.toLocaleString()} cards — import in Anki; re-imports update the "${ANKI_DECK}" deck.`,
    );
  } catch (err) {
    setStatus(`Export failed: ${(err as Error).message}`);
  }
}

async function main(): Promise<void> {
  await Promise.all([initKnown(), initModes()]);
  refreshCount();

  // Display-mode checkboxes.
  const modes = getModes();
  (['pinyin', 'english', 'blurKnown'] as (keyof Modes)[]).forEach((key) => {
    const box = document.getElementById(`mode-${key}`) as HTMLInputElement | null;
    if (!box) return;
    box.checked = modes[key];
    box.addEventListener('change', () => void setMode(key, box.checked));
  });

  // HSK seeding.
  document.querySelectorAll<HTMLButtonElement>('button[data-level]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const level = parseInt(btn.dataset.level ?? '', 10);
      if (Number.isNaN(level)) return;
      setStatus('Seeding…');
      try {
        const total = await seedHSK(level, chrome.runtime.getURL('hsk.tsv'));
        refreshCount();
        refreshVideoStatsSoon();
        setStatus(`Added HSK ${level === 7 ? '7–9' : `1–${level}`}. Known: ${total.toLocaleString()}.`);
      } catch (err) {
        setStatus(`Seeding failed: ${(err as Error).message}`);
      }
    });
  });

  document.getElementById('export-anki')!.addEventListener('click', () => void exportAnki());

  document.querySelectorAll<HTMLButtonElement>('button[data-reset]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const lang = btn.dataset.reset as LangCode;
      await clearKnown(lang);
      refreshCount();
      refreshVideoStatsSoon();
      setStatus(`${NAMES[lang]} known words cleared.`);
    });
  });

  void refreshVideoStats();
}

void main();
