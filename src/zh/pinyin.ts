// Convert CC-CEDICT numbered pinyin ("xian4 jin1") to tone marks ("xiàn jīn").

const MARKS: Record<string, string[]> = {
  a: ['ā', 'á', 'ǎ', 'à', 'a'],
  e: ['ē', 'é', 'ě', 'è', 'e'],
  i: ['ī', 'í', 'ǐ', 'ì', 'i'],
  o: ['ō', 'ó', 'ǒ', 'ò', 'o'],
  u: ['ū', 'ú', 'ǔ', 'ù', 'u'],
  ü: ['ǖ', 'ǘ', 'ǚ', 'ǜ', 'ü'],
};

function convertSyllable(syl: string): string {
  // CC-CEDICT writes ü as "u:"; some sources use "v".
  const s = syl.replace(/u:/gi, 'ü').replace(/v/gi, 'ü');
  const toneMatch = s.match(/([1-5])$/);
  const tone = toneMatch ? parseInt(toneMatch[1], 10) : 5;
  const body = toneMatch ? s.slice(0, -1) : s;
  if (tone === 5) return body; // neutral tone: no mark

  const lower = body.toLowerCase();
  // Placement rules: mark 'a' or 'e' if present; else 'o' in "ou"; else the
  // last vowel.
  let idx = -1;
  if (lower.includes('a')) idx = lower.indexOf('a');
  else if (lower.includes('e')) idx = lower.indexOf('e');
  else if (lower.includes('ou')) idx = lower.indexOf('o');
  else {
    for (let i = body.length - 1; i >= 0; i--) {
      if ('aeiouü'.includes(lower[i])) {
        idx = i;
        break;
      }
    }
  }
  if (idx < 0) return body;

  const vowel = lower[idx];
  const marked = MARKS[vowel] ? MARKS[vowel][tone - 1] : vowel;
  const wasUpper = body[idx] !== lower[idx];
  return body.slice(0, idx) + (wasUpper ? marked.toUpperCase() : marked) + body.slice(idx + 1);
}

export function pinyinNumToDiacritic(pinyin: string): string {
  return pinyin.trim().split(/\s+/).map(convertSyllable).join(' ');
}
