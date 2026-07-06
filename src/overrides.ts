// Hand-curated primary readings/glosses for high-frequency words whose CC-CEDICT
// first sense is misleading — an archaic reading, a proper noun, or a rare sense
// listed first, that even the ranking heuristic can't reorder (single entry,
// misordered senses; or particles whose "noun" reading is richer).
//
// This is deliberately the bounded "frequency head": a few dozen words that
// appear in nearly every sentence. It is NOT meant to grow into a full
// dictionary — add an entry only when a genuinely common word glosses wrong.
export interface Override {
  pinyin: string; // display-ready (tone marks)
  gloss: string;
}

const OVERRIDES: Record<string, Override> = {
  // Common words whose first CC-CEDICT sense is wrong for everyday usage
  跟: { pinyin: 'gēn', gloss: 'with; and; to follow' },
  里: { pinyin: 'lǐ', gloss: 'in; inside; interior' },
  太: { pinyin: 'tài', gloss: 'too; very; extremely' },
  刚: { pinyin: 'gāng', gloss: 'just (now); a moment ago; barely' },
  带: { pinyin: 'dài', gloss: 'to bring; to carry; to take along; belt' },
  老: { pinyin: 'lǎo', gloss: 'old; aged; (prefix for familiarity)' },
  钱: { pinyin: 'qián', gloss: 'money' },
  重: { pinyin: 'zhòng', gloss: 'heavy; serious; important (chóng: again; to repeat)' },
  会: { pinyin: 'huì', gloss: 'can; to be able to; will; a meeting' },
  // CC-CEDICT leaves "sex" untagged right after "(euph.) menstruation" — the
  // only entry in the dictionary with that ambiguity, so curate it rather than
  // guess tag scope in the parser.
  那个: {
    pinyin: 'nà ge',
    gloss: 'that one; that thing; filler word, like "um" / "you know"; (euphemistic) menstruation or sex',
  },

  // Particles / grammatical words (CC-CEDICT often lists a rare noun sense first)
  吗: { pinyin: 'ma', gloss: '(particle for yes/no questions)' },
  吧: { pinyin: 'ba', gloss: '(particle: suggestion, or softening a statement)' },
  呢: { pinyin: 'ne', gloss: '(particle: "and…?", "what about…?"; ongoing state)' },
  啊: { pinyin: 'a', gloss: '(particle: emphasis, surprise, or softening)' },
  呀: { pinyin: 'ya', gloss: '(particle: variant of 啊 after a vowel)' },
  嘛: { pinyin: 'ma', gloss: '(particle: stating sth obvious; coaxing)' },
  啦: { pinyin: 'la', gloss: '(particle: 了+啊, exclamation)' },
  哦: { pinyin: 'ó', gloss: 'oh (interjection of understanding/surprise)' },
  了: { pinyin: 'le', gloss: '(particle: completed action / change of state)' },
  的: { pinyin: 'de', gloss: "(possessive / attributive particle: ~'s, of)" },
  地: { pinyin: 'de', gloss: '(adverbial particle, before a verb) — dì: ground; earth' },
  得: { pinyin: 'de', gloss: '(complement particle) — děi: must, have to' },
  着: { pinyin: 'zhe', gloss: '(particle: ongoing state/action) — zháo: to touch' },
  过: { pinyin: 'guo', gloss: '(particle: past experience) — guò: to pass; to cross' },
};

export function getOverride(word: string): Override | null {
  return OVERRIDES[word] ?? null;
}
