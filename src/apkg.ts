// Minimal Anki .apkg writer (collection schema v11), replacing the Python
// genanki starter-deck step: every export is one complete package carrying the
// note type (with its {{tts}} card template), the deck, and all notes. Runs on
// sql.js (SQLite compiled to WASM) in the popup, and under plain Node in the
// offline harness. Schema DDL and the col-table JSON blobs mirror what genanki
// produces (extracted from a reference package and verified against it).
//
// Import semantics: Anki matches notes by guid — ours are stable per word —
// so re-importing a newer export updates existing cards in place (unless the
// user edited a card more recently; Anki keeps the newer edit). Model and deck
// IDs are fixed so nothing ever duplicates. Imports never delete: a word
// removed from the known list stays in Anki until removed there.

import initSqlJs from 'sql.js';
import { zipSync, strToU8 } from 'fflate';

// IDs released in 0.8.0 — never change them (Anki identifies the note type
// and deck by ID; new IDs would import as duplicates alongside the old ones).
export const MODEL_ID = 1748291374;
export const DECK_ID = 1748291375;
export const DECK_NAME = 'YT Mandarin Subs';

const CARD_CSS = `.card {
  font-family: "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif;
  font-size: 18px;
  text-align: center;
}
.word { font-size: 46px; font-weight: 600; }
.reading { font-size: 22px; color: #4a90d9; margin: 8px 0 2px; }
.meaning { margin: 10px auto 0; max-width: 34em; text-align: left; }
.chars { margin: 14px auto 0; max-width: 34em; text-align: left; font-size: 0.85em; color: #888; }
.hsk { margin-top: 12px; font-size: 0.75em; color: #888; letter-spacing: 0.04em; }
`;

// {{tts}} speaks the word with the device's zh_CN voice when the card is
// shown (front = reading + listening practice in one).
const TEMPLATE_FRONT = '<div class="word">{{Word}}</div>\n{{tts zh_CN:Word}}';
const TEMPLATE_BACK = `{{FrontSide}}
<hr id="answer">
<div class="reading">{{Reading}}</div>
<div class="meaning">{{Meaning}}</div>
{{#Characters}}<div class="chars">{{Characters}}</div>{{/Characters}}
{{#HSK}}<div class="hsk">{{HSK}}</div>{{/HSK}}`;

export const FIELD_NAMES = ['Word', 'Reading', 'Meaning', 'Characters', 'HSK'];

// Anki's collection.anki2 schema, v11 (verbatim from a genanki-produced file).
const SCHEMA = `
CREATE TABLE col (
  id integer primary key, crt integer not null, mod integer not null,
  scm integer not null, ver integer not null, dty integer not null,
  usn integer not null, ls integer not null, conf text not null,
  models text not null, decks text not null, dconf text not null,
  tags text not null
);
CREATE TABLE notes (
  id integer primary key, guid text not null, mid integer not null,
  mod integer not null, usn integer not null, tags text not null,
  flds text not null, sfld integer not null, csum integer not null,
  flags integer not null, data text not null
);
CREATE TABLE cards (
  id integer primary key, nid integer not null, did integer not null,
  ord integer not null, mod integer not null, usn integer not null,
  type integer not null, queue integer not null, due integer not null,
  ivl integer not null, factor integer not null, reps integer not null,
  lapses integer not null, left integer not null, odue integer not null,
  odid integer not null, flags integer not null, data text not null
);
CREATE TABLE revlog (
  id integer primary key, cid integer not null, usn integer not null,
  ease integer not null, ivl integer not null, lastIvl integer not null,
  factor integer not null, time integer not null, type integer not null
);
CREATE TABLE graves (usn integer not null, oid integer not null, type integer not null);
CREATE INDEX ix_notes_usn on notes (usn);
CREATE INDEX ix_cards_usn on cards (usn);
CREATE INDEX ix_revlog_usn on revlog (usn);
CREATE INDEX ix_cards_nid on cards (nid);
CREATE INDEX ix_cards_sched on cards (did, queue, due);
CREATE INDEX ix_revlog_cid on revlog (cid);
CREATE INDEX ix_notes_csum on notes (csum);
`;

function modelJson(nowSec: number): object {
  return {
    id: String(MODEL_ID),
    name: DECK_NAME,
    type: 0,
    mod: nowSec,
    usn: 0,
    sortf: 0,
    did: DECK_ID,
    tags: [],
    vers: [],
    latexsvg: false,
    latexPre:
      '\\documentclass[12pt]{article}\n\\special{papersize=3in,5in}\n\\usepackage[utf8]{inputenc}\n\\usepackage{amssymb,amsmath}\n\\pagestyle{empty}\n\\setlength{\\parindent}{0in}\n\\begin{document}\n',
    latexPost: '\\end{document}',
    css: CARD_CSS,
    flds: FIELD_NAMES.map((name, ord) => ({
      name,
      ord,
      font: 'Liberation Sans',
      media: [],
      rtl: false,
      size: 20,
      sticky: false,
    })),
    tmpls: [
      {
        name: 'Recognition',
        ord: 0,
        qfmt: TEMPLATE_FRONT,
        afmt: TEMPLATE_BACK,
        bqfmt: '',
        bafmt: '',
        bfont: '',
        bsize: 0,
        did: null,
      },
    ],
    req: [[0, 'all', [0]]],
  };
}

function deckJson(id: number, name: string, nowSec: number): object {
  return {
    id,
    name,
    desc: '',
    conf: 1,
    dyn: 0,
    collapsed: false,
    extendNew: 10,
    extendRev: 50,
    lrnToday: [0, 0],
    newToday: [0, 0],
    revToday: [0, 0],
    timeToday: [0, 0],
    mod: nowSec,
    usn: 0,
  };
}

// Default review options group ("Default", id 1) — Anki expects it to exist.
const DCONF = {
  1: {
    id: 1,
    name: 'Default',
    mod: 0,
    usn: 0,
    autoplay: true,
    replayq: true,
    timer: 0,
    maxTaken: 60,
    new: {
      bury: true,
      delays: [1, 10],
      initialFactor: 2500,
      ints: [1, 4, 7],
      order: 1,
      perDay: 20,
      separate: true,
    },
    rev: { bury: true, ease4: 1.3, fuzz: 0.05, ivlFct: 1, maxIvl: 36500, minSpace: 1, perDay: 100 },
    lapse: { delays: [10], leechAction: 0, leechFails: 8, minInt: 1, mult: 0 },
  },
};

// SHA-1, pure and dependency-free: WebCrypto's subtle.digest is async and
// missing under Node 18 (where the offline harness runs), and Anki's note
// checksum only needs the first 4 bytes anyway.
function sha1(bytes: Uint8Array): Uint8Array {
  const ml = bytes.length;
  const withPad = ((ml + 8) >> 6) * 64 + 64;
  const m = new Uint8Array(withPad);
  m.set(bytes);
  m[ml] = 0x80;
  const dv = new DataView(m.buffer);
  dv.setUint32(withPad - 4, ml << 3, false);
  dv.setUint32(withPad - 8, Math.floor((ml * 8) / 0x100000000), false);
  let h0 = 0x67452301, h1 = 0xefcdab89, h2 = 0x98badcfe, h3 = 0x10325476, h4 = 0xc3d2e1f0;
  const w = new Uint32Array(80);
  for (let i = 0; i < withPad; i += 64) {
    for (let t = 0; t < 16; t++) w[t] = dv.getUint32(i + t * 4, false);
    for (let t = 16; t < 80; t++) {
      const x = w[t - 3] ^ w[t - 8] ^ w[t - 14] ^ w[t - 16];
      w[t] = (x << 1) | (x >>> 31);
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4;
    for (let t = 0; t < 80; t++) {
      let f: number, k: number;
      if (t < 20) { f = (b & c) | (~b & d); k = 0x5a827999; }
      else if (t < 40) { f = b ^ c ^ d; k = 0x6ed9eba1; }
      else if (t < 60) { f = (b & c) | (b & d) | (c & d); k = 0x8f1bbcdc; }
      else { f = b ^ c ^ d; k = 0xca62c1d6; }
      const tmp = (((a << 5) | (a >>> 27)) + f + e + k + w[t]) >>> 0;
      e = d; d = c; c = (b << 30) | (b >>> 2); b = a; a = tmp;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0; h4 = (h4 + e) >>> 0;
  }
  const out = new Uint8Array(20);
  const ov = new DataView(out.buffer);
  ov.setUint32(0, h0, false); ov.setUint32(4, h1, false); ov.setUint32(8, h2, false);
  ov.setUint32(12, h3, false); ov.setUint32(16, h4, false);
  return out;
}

// Anki's note checksum: first 8 hex digits of sha1(first field), as an int.
function checksum(text: string): number {
  const d = sha1(new TextEncoder().encode(text));
  return ((d[0] << 24) | (d[1] << 16) | (d[2] << 8) | d[3]) >>> 0;
}

export interface ApkgNote {
  guid: string; // stable per word, so re-imports update instead of duplicate
  fields: string[]; // FIELD_NAMES order
  tags: string[];
}

export async function buildApkg(notes: ApkgNote[]): Promise<Uint8Array> {
  const SQL = await initSqlJs(
    // In the extension the wasm ships as a bundled asset; under Node, sql.js
    // finds it in node_modules on its own.
    typeof chrome !== 'undefined' && chrome.runtime?.getURL
      ? { locateFile: () => chrome.runtime.getURL('sql-wasm.wasm') }
      : undefined,
  );
  const db = new SQL.Database();
  try {
    db.run(SCHEMA);
    const nowMs = Date.now();
    const nowSec = Math.floor(nowMs / 1000);
    db.run('INSERT INTO col VALUES (1,?,?,?,11,0,0,0,?,?,?,?,?)', [
      nowSec,
      nowMs,
      nowMs,
      JSON.stringify({
        activeDecks: [1],
        addToCur: true,
        collapseTime: 1200,
        curDeck: 1,
        curModel: String(MODEL_ID),
        dueCounts: true,
        estTimes: true,
        newBury: true,
        newSpread: 0,
        nextPos: 1,
        sortBackwards: false,
        sortType: 'noteFld',
        timeLim: 0,
      }),
      JSON.stringify({ [MODEL_ID]: modelJson(nowSec) }),
      JSON.stringify({
        1: deckJson(1, 'Default', nowSec),
        [DECK_ID]: deckJson(DECK_ID, DECK_NAME, nowSec),
      }),
      JSON.stringify(DCONF),
      '{}',
    ]);
    for (let i = 0; i < notes.length; i++) {
      const n = notes[i];
      const tags = n.tags.length ? ` ${n.tags.join(' ')} ` : '';
      db.run('INSERT INTO notes VALUES (?,?,?,?,-1,?,?,?,?,0,?)', [
        nowMs + i,
        n.guid,
        MODEL_ID,
        nowSec,
        tags,
        n.fields.join('\x1f'),
        n.fields[0],
        checksum(n.fields[0]),
        '',
      ]);
      db.run('INSERT INTO cards VALUES (?,?,?,0,?,-1,0,0,?,0,0,0,0,0,0,0,0,?)', [
        nowMs + notes.length + i,
        nowMs + i,
        DECK_ID,
        nowSec,
        i, // new-card position
        '',
      ]);
    }
    const dbBytes = db.export();
    // An .apkg is a zip: the collection plus a media-map file (none here).
    return zipSync({ 'collection.anki2': dbBytes, media: strToU8('{}') }, { level: 0 });
  } finally {
    db.close();
  }
}
