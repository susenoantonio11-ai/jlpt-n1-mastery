"""Bangun app/data/jlpt_vocab.json: database kosakata JLPT N5-N1 untuk Vocabulary Library.

Sumber (semua terbuka, lihat app/data/NOTICE.md):
- Daftar kata dan level JLPT perkiraan: CSV src/n1..n5.csv dari github.com/jamsinclair/open-anki-jlpt-decks (MIT),
  berbasis daftar Jonathan Waller (tanos.co.uk). JLPT tidak menerbitkan daftar resmi sejak 2010.
- Arti Inggris, kelas kata, peringkat frekuensi (tag nfXX/news/ichi): JMdict dari paket PyPI jamdict-data 1.5 (CC BY-SA 4.0).
- Contoh kalimat + terjemahan Inggris: Tanaka Corpus (Tatoeba, CC BY 2.0 FR) dari crate tanaka 0.1.0 (crates.io).
- Bacaan hiragana contoh kalimat: SudachiPy (analisis otomatis, bisa keliru).

Pemakaian (dari folder backend, venv aktif):
  PYTHONPATH=. python scripts/data_build/build_jlpt_vocab.py /tmp/vb /tmp/kref/.../jamdict.db /tmp/tanaka/examples.utf out.json
"""
import csv
import json
import re
import sqlite3
import sys
from collections import defaultdict

from app.services import furigana

src_dir, jamdict_db, tanaka_path, out_path = sys.argv[1:5]

# ---------------------------------------------------------------- daftar JLPT
rows: dict[tuple[str, str], dict] = {}
for n in (5, 4, 3, 2, 1):  # level termudah menang bila kata muncul di dua daftar
    with open(f"{src_dir}/jlpt_n{n}.csv", encoding="utf-8") as f:
        for row in csv.DictReader(f):
            term, reading = row["expression"].strip(), row["reading"].strip()
            if not term:
                continue
            reading = reading or term
            # Beberapa baris menulis dua varian ("一昨日; おととい"): ambil yang pertama
            term = re.split(r"[;；、,]", term)[0].strip()
            reading = re.split(r"[;；、,]", reading)[0].strip()
            rows.setdefault((term, reading), {"t": term, "r": reading, "l": n, "m": row["meaning"].strip()})

# ---------------------------------------------------------------- JMdict
db = sqlite3.connect(jamdict_db)
kanji = defaultdict(list)
kana = defaultdict(list)
for idseq, t in db.execute("select idseq,text from Kanji order by ID"):
    kanji[idseq].append(t)
for idseq, t in db.execute("select idseq,text from Kana order by ID"):
    kana[idseq].append(t)
prio = defaultdict(set)
for idseq, t in db.execute("select k.idseq,p.text from Kanji k join KJP p on p.kid=k.ID "
                           "union all select a.idseq,p.text from Kana a join KNP p on p.kid=a.ID"):
    prio[idseq].add(t)
by_form = defaultdict(set)
for idseq, ts in list(kanji.items()) + list(kana.items()):
    for t in ts:
        by_form[t].add(idseq)
senses = defaultdict(list)
for sid, idseq in db.execute("select ID,idseq from Sense order by ID"):
    senses[idseq].append(sid)
gloss = defaultdict(list)
for sid, t in db.execute("select sid,text from SenseGloss where lang='eng' or lang is null"):
    gloss[sid].append(t)
pos = defaultdict(list)
for sid, t in db.execute("select sid,text from pos"):
    pos[sid].append(t)


def short(p: str) -> str:
    pl = p.lower()
    if "suru verb" in pl or "takes the aux. verb suru" in pl:
        return "suru-verb"
    if pl.startswith("noun"):
        return "noun"
    if "godan verb" in pl or "ichidan verb" in pl or ("verb" in pl and "adverb" not in pl):
        return "verb"
    if "adjective (keiyoushi)" in pl or "yoi/ii" in pl:
        return "i-adj"
    if "adjectival nouns" in pl or "quasi-adjectives" in pl:
        return "na-adj"
    if "no-adjective" in pl or "nouns which may take" in pl:
        return "no-adj"
    for key, val in (("adverb", "adverb"), ("expression", "expression"), ("conjunction", "conjunction"),
                     ("interjection", "interjection"), ("pre-noun", "pre-noun"), ("suffix", "suffix"),
                     ("prefix", "prefix"), ("counter", "counter"), ("pronoun", "pronoun"), ("particle", "particle"),
                     ("auxiliary", "auxiliary")):
        if key in pl:
            return val
    return "other"


def freq_rank(tags: set[str]) -> int:
    """Makin kecil makin sering. nf01..nf48 = pita frekuensi koran (500 kata per pita)."""
    nf = [int(t[2:]) for t in tags if t.startswith("nf")]
    if nf:
        return min(nf)
    if "news1" in tags or "ichi1" in tags or "spec1" in tags:
        return 30
    if tags:
        return 40
    return 60


def match(term: str, reading: str) -> int | None:
    cands = by_form.get(term, set())
    both = [i for i in cands if reading in kana.get(i, [])]
    pool = both or ([i for i in cands if term in kana.get(i, [])] if term == reading else [])
    if not pool:
        return None
    return min(pool, key=lambda i: (freq_rank(prio[i]), i))


# ---------------------------------------------------------------- Tanaka Corpus
TOKEN = re.compile(r"^([^()\[\]{}~]+)(?:\(([^)]+)\))?(?:\[\d+\])?(?:\{[^}]*\})?(~)?$")
examples: dict[tuple[str, str | None], list[tuple[int, str, str, str]]] = defaultdict(list)
with open(tanaka_path, encoding="utf-8") as f:
    a = None
    for line in f:
        if line.startswith("A: "):
            body, _, ident = line[3:].rstrip("\n").partition("#ID=")
            ja, _, en = body.partition("\t")
            a = (ja.strip(), en.strip(), ident.strip())
        elif line.startswith("B: ") and a:
            for tok in line[3:].split():
                tok = re.sub(r"\(#\d+\)", "", tok)
                m = TOKEN.match(tok)
                if not m:
                    continue
                head, rd, good = m.group(1), m.group(2), m.group(3)
                examples[(head, rd)].append((0 if good else 1, *a))
            a = None


def pick_example(term: str, reading: str, homograph: bool) -> dict | None:
    pool = list(examples.get((term, reading), []))
    if term == reading or not homograph:
        pool += examples.get((term, None), [])
    best = None
    for good, ja, en, ident in pool:
        n = len(ja)
        if n < 6 or n > 45 or not en:
            continue
        key = (good, 0 if 10 <= n <= 30 else 1, n)
        if best is None or key < best[0]:
            best = (key, ja, en, ident)
    if not best:
        return None
    _, ja, en, ident = best
    return {"ja": ja, "en": en, "id": ident}


# ---------------------------------------------------------------- gabung
readings_per_term = defaultdict(set)
for (t, r) in rows:
    readings_per_term[t].add(r)

out = []
for (term, reading), row in rows.items():
    seq = match(term, reading)
    gl, ps = [], []
    if seq is not None:
        for sid in senses.get(seq, [])[:4]:
            for p in pos.get(sid, []):
                s = short(p)
                if s not in ps:
                    ps.append(s)
            g = gloss.get(sid, [])[:3]
            if g:
                gl.append("; ".join(g))
    if not gl and row["m"]:
        gl = [row["m"]]
    homograph = len(readings_per_term[term]) > 1 or (seq is not None and len(kana.get(seq, [])) > 1)
    ex = pick_example(term, reading, homograph)
    e = {"t": term, "r": reading, "l": row["l"], "g": gl[:3], "p": ps[:3] or ["other"],
         "f": freq_rank(prio[seq]) if seq is not None else 60}
    if seq is not None:
        e["s"] = seq
    if ex:
        ex["r"] = furigana.reading_of(ex["ja"])
        e["x"] = ex
    out.append(e)

# Urutan dalam level: kata paling sering lebih dulu, lalu urutan bacaan (gojuuon)
out.sort(key=lambda e: (-e["l"], e["f"], e["r"], e["t"]))
with open(out_path, "w", encoding="utf-8") as f:
    json.dump({"version": 1, "entries": out}, f, ensure_ascii=False, separators=(",", ":"))
lv = defaultdict(int)
withx = defaultdict(int)
for e in out:
    lv[e["l"]] += 1
    withx[e["l"]] += 1 if "x" in e else 0
print({f"N{k}": (lv[k], withx[k]) for k in sorted(lv)}, "matched", sum(1 for e in out if "s" in e), "of", len(out))
