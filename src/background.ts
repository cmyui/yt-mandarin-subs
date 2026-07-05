// Background service worker: sets the toolbar icon per tab to reflect whether
// our overlay is active on that page. The content script reports its state; we
// draw a vivid glyph when active and a gray one otherwise. Icons are rendered
// with OffscreenCanvas so no image files need to be shipped.
export {};

const ACTIVE_BG = '#3b82f6'; // vivid blue when our overlay is in use
const INACTIVE_BG = '#6b7280'; // gray otherwise
const SIZES = [16, 32, 48];

function drawIcons(bg: string): Record<number, ImageData> {
  const out: Record<number, ImageData> = {};
  for (const s of SIZES) {
    const canvas = new OffscreenCanvas(s, s);
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;
    const r = Math.max(2, s * 0.22);
    ctx.fillStyle = bg;
    if (typeof (ctx as any).roundRect === 'function') {
      ctx.beginPath();
      (ctx as any).roundRect(0.5, 0.5, s - 1, s - 1, r);
      ctx.fill();
    } else {
      ctx.fillRect(0, 0, s, s);
    }
    // Glyph 文 ("script/language"); if the CJK font is unavailable the colored
    // background still conveys the active/inactive state.
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `600 ${Math.round(s * 0.68)}px "PingFang SC","Microsoft YaHei","Noto Sans CJK SC",sans-serif`;
    ctx.fillText('文', s / 2, s * 0.56);
    out[s] = ctx.getImageData(0, 0, s, s);
  }
  return out;
}

const ACTIVE_ICON = drawIcons(ACTIVE_BG);
const INACTIVE_ICON = drawIcons(INACTIVE_BG);

// Default (gray) for every tab; per-tab overrides come from the content script.
function setGlobalInactive(): void {
  try {
    chrome.action.setIcon({ imageData: INACTIVE_ICON });
  } catch {
    // ignore
  }
}
setGlobalInactive();
chrome.runtime.onInstalled.addListener(setGlobalInactive);
chrome.runtime.onStartup.addListener(setGlobalInactive);

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg?.type !== 'YT_MANDARIN_SUBS/ICON_STATE') return;
  const tabId = sender.tab?.id;
  if (tabId == null) return;
  try {
    chrome.action.setIcon({ tabId, imageData: msg.active ? ACTIVE_ICON : INACTIVE_ICON });
  } catch {
    // ignore
  }
});
