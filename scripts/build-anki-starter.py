# Generates assets/anki/yt-mandarin-subs-starter.apkg — the one-time Anki
# import that defines the "YT Mandarin Subs" note type (structured fields + a
# card template with Anki's built-in {{tts}}, so every card speaks its word
# using the device's Mandarin voice — offline, no audio files).
#
# The regular text export (src/anki.ts) targets this note type by name via
# its "#notetype:" header, so the starter must be imported once first.
#
# Run: uv run --with genanki python scripts/build-anki-starter.py
import genanki

# Stable IDs (never change these once released: Anki identifies the model/deck
# by ID, and changing them would duplicate instead of update).
MODEL_ID = 1748291374
DECK_ID = 1748291375

model = genanki.Model(
    MODEL_ID,
    "YT Mandarin Subs",
    fields=[
        {"name": "Word"},
        {"name": "Reading"},
        {"name": "Meaning"},
        {"name": "Characters"},
        {"name": "HSK"},
    ],
    templates=[
        {
            "name": "Recognition",
            # {{tts}} speaks the word with the device's zh_CN voice when the
            # card is shown (front = reading + listening practice in one).
            "qfmt": '<div class="word">{{Word}}</div>\n{{tts zh_CN:Word}}',
            "afmt": (
                "{{FrontSide}}\n"
                '<hr id="answer">\n'
                '<div class="reading">{{Reading}}</div>\n'
                '<div class="meaning">{{Meaning}}</div>\n'
                '{{#Characters}}<div class="chars">{{Characters}}</div>{{/Characters}}\n'
                '{{#HSK}}<div class="hsk">{{HSK}}</div>{{/HSK}}'
            ),
        }
    ],
    css="""\
.card {
  font-family: "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif;
  font-size: 18px;
  text-align: center;
}
.word { font-size: 46px; font-weight: 600; }
.reading { font-size: 22px; color: #4a90d9; margin: 8px 0 2px; }
.meaning { margin: 10px auto 0; max-width: 34em; text-align: left; }
.chars { margin: 14px auto 0; max-width: 34em; text-align: left; font-size: 0.85em; color: #888; }
.hsk { margin-top: 12px; font-size: 0.75em; color: #888; letter-spacing: 0.04em; }
""",
)

deck = genanki.Deck(DECK_ID, "YT Mandarin Subs")

# One sample card so the import visibly works (and carries the note type —
# an .apkg without notes wouldn't). Safe to delete after import.
deck.add_note(
    genanki.Note(
        model=model,
        fields=[
            "你好",
            "nǐ hǎo",
            "hello; hi<br><br>This sample card shows the deck setup — if your "
            "device has a Chinese voice installed, it just spoke the word. "
            "Delete this card, then import your exported known words; they "
            "will land in this deck with this layout.",
            "你 nǐ · you<br>好 hǎo · good; appropriate; proper",
            "",
        ],
    )
)

genanki.Package(deck).write_to_file("assets/anki/yt-mandarin-subs-starter.apkg")
print("wrote assets/anki/yt-mandarin-subs-starter.apkg")
