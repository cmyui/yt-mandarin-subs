// Browser-action popup: display-mode toggles, known-word count, HSK seeding,
// Anki export, and reset. Writes to chrome.storage.local; the content script
// picks up changes and re-renders live.
import { initKnown, knownCount, seedHSK, clearKnown, getKnownWords } from './known';
import { initModes, getModes, setMode, type Modes } from './modes';
import { loadDict } from './dict';
import { loadHsk } from './hsk';
import { buildAnkiExport, ANKI_DECK } from './anki';

const countEl = document.getElementById('count')!;
const statusEl = document.getElementById('status')!;

function refreshCount(): void {
  countEl.textContent = knownCount().toLocaleString();
}

// --- "This video" difficulty preview. The content script of the active tab
// computes stats from the loaded cues + known set; here we just render them.
const VIDEO_STATS_MSG = 'YT_MANDARIN_SUBS/GET_VIDEO_STATS';

interface VideoStatsMsg {
  tokens: number;
  knownTokens: number;
  uniqueWords: number;
  knownUnique: number;
  topUnknown: { word: string; count: number; pinyin: string; gloss: string }[];
}

async function refreshVideoStats(): Promise<void> {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.id == null) return;
    const stats = (await chrome.tabs.sendMessage(tab.id, {
      type: VIDEO_STATS_MSG,
    })) as VideoStatsMsg | null;
    if (!stats || stats.tokens === 0) return; // no Chinese video loaded in this tab
    document.getElementById('video')!.hidden = false;
    document.getElementById('v-pct')!.textContent =
      `${Math.round((100 * stats.knownTokens) / stats.tokens)}%`;
    document.getElementById('v-known')!.textContent = stats.knownUnique.toLocaleString();
    document.getElementById('v-unique')!.textContent = stats.uniqueWords.toLocaleString();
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
      py.textContent = w.pinyin;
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
  const words = getKnownWords();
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
    // Anki text-import file: header directives target a dedicated deck and the
    // Basic note type; each card's back carries readings, senses, register
    // lines, a per-character breakdown, and the HSK level (also as a tag).
    const blob = new Blob([buildAnkiExport(words)], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    // .txt: Anki's import file picker doesn't list .tsv
    a.download = 'mandarin-known-words.txt';
    a.click();
    URL.revokeObjectURL(url);
    setStatus(
      `Exported ${words.length.toLocaleString()} cards for the "${ANKI_DECK}" deck (import the starter deck first, once).`,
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

  // One-time starter deck: defines the note type/card template (incl. TTS)
  // that the text export targets. Bundled with the extension.
  document.getElementById('anki-starter')!.addEventListener('click', (ev) => {
    ev.preventDefault();
    const a = document.createElement('a');
    a.href = chrome.runtime.getURL('yt-mandarin-subs-starter.apkg');
    a.download = 'yt-mandarin-subs-starter.apkg';
    a.click();
    setStatus('Starter deck downloaded — import it in Anki once, then import exports.');
  });

  document.getElementById('reset')!.addEventListener('click', async () => {
    await clearKnown();
    refreshCount();
    refreshVideoStatsSoon();
    setStatus('Known words cleared.');
  });

  void refreshVideoStats();
}

void main();
