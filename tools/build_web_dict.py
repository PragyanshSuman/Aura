"""Splits Aura's offline dictionary (dictionary.db, built by the Android project's
tools/dictionary/build_dict.py from Princeton WordNet 3.0 and Webster's 1913) into small
gzipped JSON shards the web app fetches on demand, keyed by a word's first two letters.

    python tools/build_web_dict.py <path/to/dictionary.db> [assets/dict]

Each shard: {"s": {lemma: [[pos, rank, gloss, [examples], [words]], ...]},
             "x": {form: [[lemma, pos], ...]},
             "w": {word: [[pos, [senses]], ...]}}
"""
import gzip
import json
import os
import re
import sqlite3
import sys
from collections import defaultdict

SRC = sys.argv[1] if len(sys.argv) > 1 else "dictionary.db"
OUT = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "assets", "dict")
SEP = "\x1f"


def shard_of(word: str) -> str:
    w = word.lower()
    key = "".join(c if "a" <= c <= "z" else "_" for c in w[:2])
    return (key + "_")[:2] if len(key) < 2 else key


def quotes(s: str) -> str:
    return re.sub(r"`([^`']*)'", "‘\\1’", s)


db = sqlite3.connect(SRC)
shards = defaultdict(lambda: {"s": defaultdict(list), "x": defaultdict(list), "w": defaultdict(list)})

for lemma, pos, rank, gloss, examples, words in db.execute(
        "SELECT s.lemma, s.pos, s.rank, y.gloss, y.examples, y.words FROM sense s JOIN synset y ON y.id = s.synset ORDER BY s.lemma, s.pos, s.rank"):
    ex = [quotes(e) for e in examples.split(SEP) if e.strip()]
    shards[shard_of(lemma)]["s"][lemma].append([pos, rank, quotes(gloss), ex, words.split(", ")])

for form, lemma, pos in db.execute("SELECT form, lemma, pos FROM exc"):
    shards[shard_of(form)]["x"][form].append([lemma, pos])

for word, pos, senses in db.execute("SELECT word, pos, senses FROM web"):
    shards[shard_of(word)]["w"][word].append([pos, [s for s in senses.split(SEP) if s.strip()]])

os.makedirs(OUT, exist_ok=True)
total = 0
for key, data in shards.items():
    payload = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    path = os.path.join(OUT, key + ".json.gz")
    with open(path, "wb") as f:
        f.write(gzip.compress(payload, 9, mtime=0))
    total += os.path.getsize(path)
print(f"{len(shards)} shards, {total / 1e6:.1f} MB")
