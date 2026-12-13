"""Bangun dataset Kanji Library per level JLPT dari sumber terbuka (lihat docs/15 dan data/kanji-library/PROVENANCE.md).

Pakai:
  bash scripts/data_build/fetch_kanji_sources.sh /tmp/kanji-sources
  python -m scripts.data_build.build_kanji_library /tmp/kanji-sources      (dari folder backend)

Hasil:
  app/data/kanji_library.json             master ringkas untuk seed database
  ../data/kanji-library/kanji_library.json ekspor lengkap (mudah dibaca)
  ../data/kanji-library/kanji_library.csv  ekspor satu baris per kanji
  ../data/kanji-library/kanji_examples.csv ekspor contoh kata dan kalimat
  ../data/kanji-library/level_comparison.csv  level per sumber (Waller, Jisho, JLPT lama)
  ../data/kanji-library/validation_report.md  ringkasan validasi
  ../frontend/public/kanjivg/<hex>.json     urutan goresan (diperbarui dari rilis KanjiVG)

Aturan:
- Level = daftar Jonathan Waller (field jlpt_new di kanji-data). Build GAGAL bila berbeda dengan bukti Jisho
  (docs/evidence/jisho_waller_2026-12-13.json). Tidak ada level yang dikarang.
- Kanji di luar daftar Waller yang tetap dimasukkan (tanpa level): semua jouyou + kanji yang punya level JLPT lama.
- Arti/terjemahan Indonesia TIDAK dibuat di sini (tidak ada sumber terbuka). Diisi AI berlabel di aplikasi.
- Setiap perubahan bentuk data dicatat di TRANSFORMS (ditulis ke validation_report.md).
"""
import csv
import hashlib
import json
import re
import sys
import unicodedata
import xml.etree.ElementTree as ET
from collections import Counter, defaultdict
from datetime import date
from pathlib import Path

from app.services.romaji import to_romaji

BACKEND = Path(__file__).resolve().parents[2]
REPO = BACKEND.parent
EVIDENCE = REPO / "docs" / "evidence" / "jisho_waller_2026-12-13.json"
OUT_APP = BACKEND / "app" / "data" / "kanji_library.json"
OUT_DIR = REPO / "data" / "kanji-library"
KVG_DIR = REPO / "frontend" / "public" / "kanjivg"
RETRIEVED = "2026-12-13"
MAX_WORDS = 5
MAX_SENTENCES = 2
EXPECTED = {5: 79, 4: 166, 3: 367, 2: 367, 1: 1232}
# Level JLPT lama (1-4) ke level baru yang wajar. Di luar ini dicatat sebagai catatan perbedaan (bukan alasan
# needs_review, karena level tetap mengikuti satu sumber yang disetujui: Waller).
OLD_TO_NEW = {4: {5, 4}, 3: {4, 3}, 2: {3, 2}, 1: {2, 1}}

TRANSFORMS = [
    "On'yomi disimpan dalam katakana seperti KANJIDIC2. Romaji diturunkan otomatis (Hepburn sederhana, app/services/romaji.py).",
    "Kun'yomi disimpan apa adanya (titik = batas okurigana, tanda - = imbuhan). Bentuk tampilan/romaji membuang titik dan tanda -.",
    "Jumlah goresan = nilai pertama strokeCounts KANJIDIC2. Nilai lain (bila ada) disimpan sebagai catatan.",
    "Nama radikal = nama karakter Unicode KANGXI RADICAL (huruf kecil). Karakter radikal = U+2F00 + nomor - 1 dinormalisasi NFKC.",
    "Contoh kata dipilih otomatis dari JMdict: kata yang memuat kanji itu, diurutkan dari level kosakata Waller yang tidak lebih sulit, lalu tanda umum JMdict, lalu pita frekuensi, lalu panjang kata.",
    "Glos Inggris contoh kata = maksimal 3 glos dari sense pertama JMdict, digabung dengan '; '.",
    "Contoh kalimat = kalimat Tatoeba yang ditautkan JMdict ke sense kata contoh (atau kata lain yang memuat kanji itu), harus memuat kanji tersebut.",
    "Urutan goresan KanjiVG: hanya path goresan (id kvg:XXXXX-sN) diurutkan menurut N, plus posisi angka goresan. Path tidak diubah.",
]


def sha(p: Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()


def radical(n: int) -> tuple[str, str]:
    ch = chr(0x2F00 + n - 1)
    name = unicodedata.name(ch, "").replace("KANGXI RADICAL ", "").lower()
    return unicodedata.normalize("NFKC", ch), name


def plain_kun(r: str) -> str:
    return r.replace(".", "").replace("-", "")


# ------------------------------------------------------------------ KanjiVG
NUM_RE = re.compile(r"matrix\(1 0 0 1 ([\d.]+) ([\d.]+)\)")


def parse_kanjivg(path: Path) -> dict | None:
    try:
        root = ET.parse(path).getroot()
    except ET.ParseError:
        return None
    strokes, labels = {}, []
    for el in root.iter():
        tag = el.tag.split("}")[-1]
        i = el.get("id") or ""
        m = re.search(r"-s(\d+)$", i)
        if tag == "path" and m:
            strokes[int(m.group(1))] = el.get("d")
        if tag == "text":
            mm = NUM_RE.search(el.get("transform") or "")
            if mm:
                labels.append((int(el.text or 0), [round(float(mm.group(1)), 1), round(float(mm.group(2)), 1)]))
    if not strokes:
        return None
    n = len(strokes)
    complete = sorted(strokes) == list(range(1, n + 1))
    lab = dict(labels)
    return {"d": [strokes[k] for k in sorted(strokes)], "l": [lab.get(k) for k in sorted(strokes)], "n": n, "complete": complete}


# ------------------------------------------------------------------ main
def main(src: Path) -> None:
    kd2 = json.loads(next((src / "x_kanjidic2-all").glob("*.json")).read_text(encoding="utf-8"))
    kdata = json.loads((src / "kanji-data.json").read_text(encoding="utf-8"))
    jm = json.loads(next((src / "x_jmdict-examples-eng").glob("*.json")).read_text(encoding="utf-8"))
    ka = {r["kanji"]: r for r in csv.DictReader((src / "ka_data.csv").open(encoding="utf-8"))}
    jvocab = json.loads((BACKEND / "app" / "data" / "jlpt_vocab.json").read_text(encoding="utf-8"))["entries"]
    evidence = json.loads(EVIDENCE.read_text(encoding="utf-8"))

    # 1. Level Waller + cek silang Jisho (wajib identik)
    waller = {c: v["jlpt_new"] for c, v in kdata.items() if v.get("jlpt_new")}
    jisho = {c: int(k[1]) for k, s in evidence.items() for c in s}
    if waller != jisho:
        diff = {c for c in set(waller) | set(jisho) if waller.get(c) != jisho.get(c)}
        sys.exit(f"Level Waller tidak cocok dengan bukti Jisho: {sorted(diff)[:30]}")
    counts = Counter(waller.values())
    assert dict(counts) == EXPECTED, counts

    chars = {x["literal"]: x for x in kd2["characters"]}
    jouyou = {c for c, x in chars.items() if x["misc"]["grade"] in (1, 2, 3, 4, 5, 6, 8)}
    old_jlpt = {c: x["misc"]["jlptLevel"] for c, x in chars.items() if x["misc"].get("jlptLevel")}
    missing = [c for c in waller if c not in chars]
    assert not missing, f"Kanji Waller tidak ada di KANJIDIC2: {missing}"
    outside = sorted((jouyou | set(old_jlpt)) - set(waller), key=lambda c: (chars[c]["misc"].get("frequency") or 9999, c))
    universe = list(waller) + outside

    # 2. Indeks kosakata
    # Level kosakata Waller dicocokkan per pasangan (tulisan, bacaan), bukan per nomor JMdict, supaya bentuk lain
    # dari entri yang sama (mis. 翔る dalam entri 駆ける) tidak ikut mendapat level.
    vocab_level = {(e["t"], e["r"]): (e["l"], e.get("f") or 99) for e in jvocab}
    by_kanji: dict[str, list] = defaultdict(list)
    for w in jm["words"]:
        seq = int(w["id"])
        for k in w["kanji"]:
            if "iK" in k["tags"] or "oK" in k["tags"] or "rK" in k["tags"] or "sK" in k["tags"]:
                continue
            for ch in set(k["text"]):
                if ch in chars:
                    by_kanji[ch].append((w, k))

    def reading_for(w, form):
        for r in w["kana"]:
            if "*" in r["appliesToKanji"] or form in r["appliesToKanji"]:
                if not ({"ik", "ok", "rk", "sk"} & set(r["tags"])):
                    return r["text"]
        return w["kana"][0]["text"] if w["kana"] else None

    def pick_words(ch, level):
        seen, cands = set(), []
        for w, k in by_kanji.get(ch, []):
            seq = int(w["id"])
            if (k["text"], seq) in seen:
                continue
            seen.add((k["text"], seq))
            vl, vf = vocab_level.get((k["text"], reading_for(w, k["text"])), (None, 99))
            easy = vl is not None and (level is None or vl >= level)
            if not (k["common"] or vl is not None):
                continue
            cands.append(((0 if easy else 1 if vl is not None else 2), 0 if k["common"] else 1, -(vl or 0), vf,
                          len(k["text"]), seq, w, k, vl))
        cands.sort(key=lambda t: t[:6])
        out, forms, seqs = [], set(), set()
        for *_, w, k, vl in cands:
            if k["text"] in forms or int(w["id"]) in seqs:  # satu bentuk per entri JMdict
                continue
            r = reading_for(w, k["text"])
            if not r:
                continue
            gl = [g["text"] for g in w["sense"][0]["gloss"] if g["lang"] == "eng"][:3]
            out.append({"w": k["text"], "r": r, "romaji": to_romaji(r), "en": "; ".join(gl), "vl": vl,
                        "seq": int(w["id"]), "common": bool(k["common"])})
            forms.add(k["text"])
            seqs.add(int(w["id"]))
            if len(out) >= MAX_WORDS:
                break
        return out

    def pick_sentences(ch, words):
        out, seen = [], set()
        seqs = [x["seq"] for x in words]
        pool = [w for w, _ in by_kanji.get(ch, [])]
        ordered = [w for s in seqs for w in pool if int(w["id"]) == s][:len(seqs)] + pool
        for w in ordered:
            for s in w["sense"]:
                for ex in s.get("examples") or []:
                    if ex["source"]["type"] != "tatoeba":
                        continue
                    ja = next((x["text"] for x in ex["sentences"] if x["lang"] == "jpn"), None)
                    en = next((x["text"] for x in ex["sentences"] if x["lang"] == "eng"), None)
                    ref = ex["source"]["value"]
                    if ja and en and ch in ja and ref not in seen:
                        seen.add(ref)
                        out.append({"ja": ja, "en": en, "word": ex["text"], "ref": ref, "seq": int(w["id"])})
                    if len(out) >= MAX_SENTENCES:
                        return out
        return out

    # 3. KanjiVG
    kvg_dir = src / "x_kanjivg" / "kanji"
    kvg = {}
    for ch in set(universe) | {chr(int(p.stem, 16)) for p in KVG_DIR.glob("*.json")}:
        p = kvg_dir / f"{ord(ch):05x}.svg"
        if p.exists():
            kvg[ch] = parse_kanjivg(p)

    # 4. Entri
    entries, issue_count = [], Counter()
    for ch in universe:
        x = chars[ch]
        misc = x["misc"]
        level = waller.get(ch)
        groups = (x.get("readingMeaning") or {}).get("groups") or []
        on = [r["value"] for g in groups for r in g["readings"] if r["type"] == "ja_on"]
        kun = [r["value"] for g in groups for r in g["readings"] if r["type"] == "ja_kun"]
        en = [m["value"] for g in groups for m in g["meanings"] if m["lang"] == "en"]
        rad_n = next((r["value"] for r in x["radicals"] if r["type"] == "classical"), None)
        rc, rn = radical(rad_n) if rad_n else (None, None)
        strokes = misc["strokeCounts"]
        words = pick_words(ch, level)
        sents = pick_sentences(ch, words)
        v = kvg.get(ch)
        issues, notes = [], []
        if len(strokes) > 1:
            notes.append(f"KANJIDIC2 mencatat beberapa jumlah goresan {strokes}, dipakai {strokes[0]}")
        if not v:
            issues.append("no_kanjivg")
        elif not v["complete"]:
            issues.append("kanjivg_incomplete")
        elif v["n"] != strokes[0]:
            issues.append("stroke_count_variant" if v["n"] in strokes else "stroke_mismatch_kanjivg")
            notes.append(f"KanjiVG {v['n']} goresan, KANJIDIC2 {strokes[0]}")
        if ch in ka and int(ka[ch]["kstroke"]) != strokes[0]:
            issues.append("stroke_mismatch_kanjialive")
            notes.append(f"Kanji alive {ka[ch]['kstroke']} goresan, KANJIDIC2 {strokes[0]}")
        old = old_jlpt.get(ch)
        if level and old and level not in OLD_TO_NEW[old]:
            issues.append("level_shift_vs_old_jlpt")
            notes.append(f"Level lama {old}, Waller N{level}")
        if not words:
            issues.append("no_example_word")
        if not sents:
            issues.append("no_example_sentence")
        if not misc.get("frequency"):
            issues.append("no_frequency")
        if not en or not (on or kun) or not rad_n or not strokes:
            status = "incomplete"
        elif {"stroke_mismatch_kanjivg", "stroke_count_variant", "stroke_mismatch_kanjialive", "no_kanjivg",
              "kanjivg_incomplete"} & set(issues):
            status = "needs_review"
        else:
            status = "verified"
        issue_count.update(issues)
        cat = "jouyou" if ch in jouyou else "jinmeiyou" if misc["grade"] in (9, 10) else "other"
        entries.append({
            "c": ch, "level": level, "level_source": "waller" if level else None, "old_jlpt": old,
            "jisho_level": jisho.get(ch), "category": cat, "grade": misc["grade"], "freq": misc.get("frequency"),
            "strokes": strokes[0], "strokes_kvg": v["n"] if v else None, "kanjialive": ch in ka,
            "radical": {"n": rad_n, "c": rc, "name": rn},
            "on": on, "kun": kun, "on_romaji": [to_romaji(r) for r in on], "kun_romaji": [to_romaji(plain_kun(r)) for r in kun],
            "en": en, "id": None, "words": words, "sentences": sents,
            "validation_status": status, "issues": issues, "notes": notes,
        })

    # 5. Tulis KanjiVG json (format lama: c, n, ref, ok, d, l)
    ref_strokes = {c: chars[c]["misc"]["strokeCounts"][0] for c in kvg if c in chars}
    KVG_DIR.mkdir(parents=True, exist_ok=True)
    n_kvg = 0
    for ch, v in kvg.items():
        if not v:
            continue
        ref = ref_strokes.get(ch)
        (KVG_DIR / f"{ord(ch):05x}.json").write_text(json.dumps(
            {"c": ch, "n": v["n"], "ref": ref, "ok": bool(v["complete"] and ref == v["n"]), "d": v["d"], "l": v["l"]},
            ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        n_kvg += 1

    meta = {
        "version": 1, "built": RETRIEVED,
        "level_note": "Level JLPT = perkiraan komunitas (daftar Jonathan Waller), bukan daftar resmi JLPT. JLPT tidak menerbitkan daftar kanji sejak 2010.",
        "sources": {
            "kanjidic2": {"version": kd2["databaseVersion"], "date": kd2["dictDate"], "sha256_zip": sha(src / "kanjidic2-all.zip")},
            "jmdict": {"version": jm["version"], "date": jm["dictDate"], "sha256_zip": sha(src / "jmdict-examples-eng.zip")},
            "kanjivg": {"version": "r20260714", "sha256_zip": sha(src / "kanjivg.zip")},
            "waller_via_kanji_data": {"commit": "7ada8ddbfe7359286f4db4e766d1242b9e6f7969", "sha256": sha(src / "kanji-data.json")},
            "kanji_alive": {"sha256": sha(src / "ka_data.csv")},
            "jisho_check": {"file": "docs/evidence/jisho_waller_2026-12-13.json"},
        },
        "counts": {f"N{k}": counts[k] for k in sorted(counts, reverse=True)} | {"outside": len(outside), "total": len(entries)},
    }
    OUT_APP.write_text(json.dumps({"meta": meta, "entries": entries}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    (OUT_DIR / "kanji_library.json").write_text(json.dumps({"meta": meta, "entries": entries}, ensure_ascii=False, indent=1), encoding="utf-8")

    with (OUT_DIR / "kanji_library.csv").open("w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["kanji", "jlpt_level", "level_source", "category", "grade", "frequency", "strokes", "strokes_kanjivg",
                    "radical_number", "radical", "radical_name", "onyomi", "onyomi_romaji", "kunyomi", "kunyomi_romaji",
                    "meaning_en", "meaning_id", "example_words", "validation_status", "issues", "notes"])
        for e in entries:
            w.writerow([e["c"], f"N{e['level']}" if e["level"] else "", e["level_source"] or "", e["category"], e["grade"] or "",
                        e["freq"] or "", e["strokes"], e["strokes_kvg"] or "", e["radical"]["n"], e["radical"]["c"],
                        e["radical"]["name"], " ".join(e["on"]), " ".join(e["on_romaji"]), " ".join(e["kun"]),
                        " ".join(e["kun_romaji"]), "; ".join(e["en"]), "", " ".join(x["w"] for x in e["words"]),
                        e["validation_status"], " ".join(e["issues"]), " | ".join(e["notes"])])
    with (OUT_DIR / "kanji_examples.csv").open("w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["kanji", "kind", "position", "text_ja", "reading", "romaji", "meaning_en", "meaning_id",
                    "vocab_jlpt_level", "jmdict_seq", "source", "source_ref"])
        for e in entries:
            for i, x in enumerate(e["words"], 1):
                w.writerow([e["c"], "word", i, x["w"], x["r"], x["romaji"], x["en"], "", f"N{x['vl']}" if x["vl"] else "",
                            x["seq"], "jmdict", x["seq"]])
            for i, x in enumerate(e["sentences"], 1):
                w.writerow([e["c"], "sentence", i, x["ja"], "", "", x["en"], "", "", x["seq"], "tatoeba", x["ref"]])
    with (OUT_DIR / "level_comparison.csv").open("w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["kanji", "waller_kanji_data", "jisho", "kanjidic2_old_jlpt", "category", "note"])
        for e in entries:
            w.writerow([e["c"], f"N{e['level']}" if e["level"] else "", f"N{e['jisho_level']}" if e["jisho_level"] else "",
                        e["old_jlpt"] or "", e["category"], " | ".join(n for n in e["notes"] if n.startswith("Level lama"))])

    # 6. Laporan validasi
    st = Counter((e["level"], e["validation_status"]) for e in entries)
    lv_rows = []
    for lv in [5, 4, 3, 2, 1, None]:
        es = [e for e in entries if e["level"] == lv]
        lv_rows.append(f"| {'N' + str(lv) if lv else 'Di luar daftar'} | {len(es)} | {st[(lv, 'verified')]} | "
                       f"{st[(lv, 'needs_review')]} | {st[(lv, 'incomplete')]} | {sum(1 for e in es if e['words'])} | "
                       f"{sum(1 for e in es if e['sentences'])} | {sum(1 for e in es if e['strokes_kvg'])} |")
    dup = [c for c, n in Counter(e["c"] for e in entries).items() if n > 1]
    rep = [
        "# Laporan validasi dataset Kanji Library", "",
        f"Dibangun {RETRIEVED} oleh `backend/scripts/data_build/build_kanji_library.py`.", "",
        "## Cek wajib (build gagal bila tidak lolos)", "",
        f"- Level Waller (kanji-data) identik dengan bukti Jisho untuk {len(waller)} kanji: lolos",
        f"- Jumlah per level = 79/166/367/367/1.232: lolos ({dict(sorted(counts.items(), reverse=True))})",
        f"- Duplikat kanji di dataset: {len(dup)}",
        f"- Kanji Waller yang tidak ada di KANJIDIC2: 0", "",
        "## Ringkasan per level", "",
        "| Level | Kanji | verified | needs_review | incomplete | Ada contoh kata | Ada contoh kalimat | Ada KanjiVG |",
        "|---|---|---|---|---|---|---|---|", *lv_rows, "",
        "## Jumlah temuan (issues)", "",
        *[f"- `{k}`: {v}" for k, v in sorted(issue_count.items())], "",
        "Arti Indonesia: 0 dari sumber terbuka (tidak tersedia). Akan diisi AI berlabel `needs_review` di aplikasi.", "",
        f"File urutan goresan KanjiVG yang ditulis ulang: {n_kvg}", "",
        "## Transformasi data", "", *[f"{i}. {t}" for i, t in enumerate(TRANSFORMS, 1)], "",
    ]
    (OUT_DIR / "validation_report.md").write_text("\n".join(rep), encoding="utf-8")
    print(json.dumps(meta["counts"]), dict(issue_count), "kvg", n_kvg)


if __name__ == "__main__":
    main(Path(sys.argv[1] if len(sys.argv) > 1 else "/tmp/kanji-sources"))
