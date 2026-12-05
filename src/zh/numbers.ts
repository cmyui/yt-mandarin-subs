// Convert Arabic number strings to Chinese readings for the tooltip. Provides
// both the cardinal reading (255 → 二百五十五) and the digit-by-digit reading
// (255 → 二五五, useful for years/room numbers/phone numbers).

const DIGIT_HANZI = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
const SMALL_UNITS = ['', '十', '百', '千']; // position within a 4-digit group
const BIG_UNITS = ['', '万', '亿', '兆']; // per 4-digit group

const READING: Record<string, string> = {
  零: 'líng', 一: 'yī', 二: 'èr', 两: 'liǎng', 三: 'sān', 四: 'sì', 五: 'wǔ',
  六: 'liù', 七: 'qī', 八: 'bā', 九: 'jiǔ',
  十: 'shí', 百: 'bǎi', 千: 'qiān', 万: 'wàn', 亿: 'yì', 兆: 'zhào',
  点: 'diǎn', 负: 'fù',
};

export interface NumberReading {
  hanzi: string;
  pinyin: string;
}

function pinyinFor(hanzi: string): string {
  return [...hanzi].map((c) => READING[c] ?? c).join(' ');
}

// Render 0..9999 as hanzi, with internal-zero handling (205 → 二百零五). No
// trailing unit; the caller adds 万/亿.
function fourDigits(n: number): string {
  const str = String(n).padStart(4, '0');
  let out = '';
  let zeroPending = false;
  let started = false;
  for (let i = 0; i < 4; i++) {
    const d = +str[i];
    const pos = 3 - i;
    if (d === 0) {
      if (started) zeroPending = true;
    } else {
      if (zeroPending) {
        out += '零';
        zeroPending = false;
      }
      out += DIGIT_HANZI[d] + SMALL_UNITS[pos];
      started = true;
    }
  }
  return out;
}

function intToHanzi(n: number): string {
  if (n === 0) return '零';
  const groups: number[] = [];
  let rest = n;
  while (rest > 0) {
    groups.push(rest % 10000);
    rest = Math.floor(rest / 10000);
  }
  let out = '';
  for (let i = groups.length - 1; i >= 0; i--) {
    const g = groups[i];
    if (g === 0) continue;
    // A lower group with a zero thousands-digit needs a 零 before it
    // (e.g. 100005 → 十万零五).
    if (out.length > 0 && g < 1000) out += '零';
    out += fourDigits(g) + BIG_UNITS[i];
  }
  // Colloquial 两 for "two of" a large unit: 两百, 两千, 两万 — but keep 二 in the
  // tens (二十) and units, and in embedded forms like 二十二万.
  out = out
    .replace(/二(?=[百千])/g, '两')
    .replace(/(?<![一二三四五六七八九十百千万亿兆两])二(?=[万亿兆])/g, '两');
  // 10..19 read as 十.. not 一十..
  return out.replace(/^一十/, '十');
}

// Cardinal reading of an integer or decimal string, or null if not a plain
// number. Handles an optional leading '-' and thousands commas.
export function cardinalReading(raw: string): NumberReading | null {
  const s = raw.replace(/,/g, '');
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;

  const negative = s.startsWith('-');
  const [intPart, fracPart] = (negative ? s.slice(1) : s).split('.');

  // Very large integers exceed the unit table; fall back to digit reading.
  if (intPart.length > 16) return null;

  let hanzi = intToHanzi(parseInt(intPart, 10));
  if (fracPart) {
    hanzi += '点' + [...fracPart].map((d) => DIGIT_HANZI[+d]).join('');
  }
  if (negative) hanzi = '负' + hanzi;
  return { hanzi, pinyin: pinyinFor(hanzi) };
}

// Digit-by-digit reading (2020 → 二零二零). Only meaningful for 2+ digits.
export function digitReading(raw: string): NumberReading | null {
  const s = raw.replace(/,/g, '');
  if (!/^\d{2,}(\.\d+)?$/.test(s)) return null;
  const hanzi = [...s].map((c) => (c === '.' ? '点' : DIGIT_HANZI[+c])).join('');
  return { hanzi, pinyin: pinyinFor(hanzi) };
}

export function isNumeric(s: string): boolean {
  return /^\d[\d.,]*$/.test(s);
}
