// Browser-action popup: shows the known-word count and lets the user seed the
// known set from an HSK level or reset it. Writes to chrome.storage.local; the
// content script picks up the change and re-renders live.
import { initKnown, knownCount, seedHSK, clearKnown } from './known';

const countEl = document.getElementById('count')!;
const statusEl = document.getElementById('status')!;

function refreshCount(): void {
  countEl.textContent = knownCount().toLocaleString();
}

function setStatus(msg: string): void {
  statusEl.textContent = msg;
}

async function main(): Promise<void> {
  await initKnown();
  refreshCount();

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

  document.getElementById('reset')!.addEventListener('click', async () => {
    await clearKnown();
    refreshCount();
    setStatus('Known words cleared.');
  });
}

void main();
