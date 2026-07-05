// Browser-action popup: display-mode toggles, known-word count, HSK seeding,
// Anki export, and reset. Writes to chrome.storage.local; the content script
// picks up changes and re-renders live.
import { initKnown, knownCount, seedHSK, clearKnown, getKnownWords } from './known';
import { initModes, getModes, setMode, type Modes } from './modes';
import { loadDict, lookup } from './dict';
import { pinyinNumToDiacritic } from './pinyin';

const countEl = document.getElementById('count')!;
const statusEl = document.getElementById('status')!;

function refreshCount(): void {
  countEl.textContent = knownCount().toLocaleString();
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
    await loadDict(chrome.runtime.getURL('cedict.tsv'));
    const rows = words.map((w) => {
      const entry = lookup(w)?.[0];
      const pinyin = entry ? pinyinNumToDiacritic(entry.pinyin) : '';
      const def = entry ? entry.defs.join('; ') : '';
      return `${w}\t${pinyin}\t${def}`;
    });
    const blob = new Blob([rows.join('\n')], { type: 'text/tab-separated-values' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'mandarin-known-words.tsv';
    a.click();
    URL.revokeObjectURL(url);
    setStatus(`Exported ${words.length.toLocaleString()} words (word / pinyin / definition).`);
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
        setStatus(`Added HSK ${level === 7 ? '7–9' : `1–${level}`}. Known: ${total.toLocaleString()}.`);
      } catch (err) {
        setStatus(`Seeding failed: ${(err as Error).message}`);
      }
    });
  });

  document.getElementById('export-anki')!.addEventListener('click', () => void exportAnki());

  document.getElementById('reset')!.addEventListener('click', async () => {
    await clearKnown();
    refreshCount();
    setStatus('Known words cleared.');
  });
}

void main();
