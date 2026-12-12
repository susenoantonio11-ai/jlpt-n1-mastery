import csv, json, sqlite3, sys
from collections import defaultdict
db = sqlite3.connect('/tmp/kref/jamdict_data-1.5/jamdict_data/jamdict.db')
"""Bangun app/data/vocab_ref.json dari jamdict-data 1.5 (JMdict) + CSV open-anki-jlpt-decks (src/n1..n5.csv).
Pemakaian: python build_vocab_ref.py out.json (path sumber di bawah)."""
# JLPT vocab (Tanos via open-anki-jlpt-decks)
jlpt = {}
for n in (5,4,3,2,1):  # higher N first so lowest level wins? keep easiest level: iterate 5..1 and only set if missing
    for row in csv.DictReader(open(f'/tmp/jlpt_n{n}.csv', encoding='utf-8')):
        e, r = row['expression'].strip(), row['reading'].strip()
        jlpt.setdefault((e, r or e), n)
jlpt_expr = {}
for (e, r), n in jlpt.items():
    jlpt_expr.setdefault(e, n)
common = set()
for (idseq,) in db.execute("select distinct k.idseq from Kanji k join KJP p on p.kid=k.ID union select distinct a.idseq from Kana a join KNP p on p.kid=a.ID"):
    common.add(idseq)
kanji = defaultdict(list); kana = defaultdict(list)
for idseq, t in db.execute("select idseq,text from Kanji order by ID"): kanji[idseq].append(t)
for idseq, t in db.execute("select idseq,text from Kana order by ID"): kana[idseq].append(t)
# include JLPT words even if not common
want = set(common)
form_to_ids = defaultdict(set)
for idseq, ts in kanji.items():
    for t in ts: form_to_ids[t].add(idseq)
for idseq, ts in kana.items():
    for t in ts: form_to_ids[t].add(idseq)
for e in jlpt_expr:
    want |= form_to_ids.get(e, set())
senses = defaultdict(list)
for sid, idseq in db.execute("select ID,idseq from Sense order by ID"):
    if idseq in want: senses[idseq].append(sid)
gloss = defaultdict(list); pos = defaultdict(list)
for sid, t in db.execute("select sid,text from SenseGloss where lang='eng' or lang is null"): gloss[sid].append(t)
for sid, t in db.execute("select sid,text from pos"): pos[sid].append(t)
POS = {}
def short(p):
    pl = p.lower()
    if 'suru verb' in pl or 'takes the aux. verb suru' in pl: return 'suru-verb'
    if pl.startswith('noun') : return 'noun'
    if 'godan verb' in pl or 'ichidan verb' in pl or 'verb' in pl and 'adverb' not in pl: return 'verb'
    if "adjective (keiyoushi)" in pl or 'yoi/ii' in pl: return 'i-adj'
    if 'adjectival nouns' in pl or 'quasi-adjectives' in pl: return 'na-adj'
    if 'no-adjective' in pl or 'nouns which may take' in pl: return 'no-adj'
    if 'adverb' in pl: return 'adverb'
    if 'expression' in pl: return 'expression'
    if 'conjunction' in pl: return 'conjunction'
    if 'interjection' in pl: return 'interjection'
    if 'pre-noun' in pl: return 'pre-noun'
    if 'suffix' in pl: return 'suffix'
    if 'prefix' in pl: return 'prefix'
    if 'counter' in pl: return 'counter'
    if 'pronoun' in pl: return 'pronoun'
    if 'particle' in pl: return 'particle'
    if 'auxiliary' in pl: return 'auxiliary'
    return 'other'
entries = []
index = defaultdict(list)
for idseq in sorted(want):
    ks, rs = kanji.get(idseq, []), kana.get(idseq, [])
    if not rs: continue
    head = ks[0] if ks else rs[0]
    ps, gl = [], []
    for sid in senses.get(idseq, [])[:4]:
        for p in pos.get(sid, []):
            s = short(p)
            if s not in ps: ps.append(s)
        g = gloss.get(sid, [])[:3]
        if g: gl.append('; '.join(g))
    if not gl: continue
    lvl = None
    # Cocokkan pasangan (tulisan, bacaan) supaya kata homograf (生物 せいぶつ/なまもの) tidak tertukar level
    for f in [head] + ks + rs:
        for r in rs:
            if (f, r) in jlpt: lvl = jlpt[(f, r)]; break
        if lvl: break
    e = {"k": ks[:3], "r": rs[:3], "p": ps[:4], "g": gl[:3], "c": 1 if idseq in common else 0}
    if lvl: e["j"] = lvl
    i = len(entries); entries.append(e)
    for f in set(ks[:3] + rs[:3]): index[f].append(i)
# order index lists: common first, then by jlpt
for f, ids in index.items():
    ids.sort(key=lambda i: (-entries[i]["c"], -(entries[i].get("j") or 0)))
out = {"entries": entries, "index": index}
json.dump(out, open(sys.argv[1], 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
print(len(entries), len(index), sum(1 for e in entries if 'j' in e))
