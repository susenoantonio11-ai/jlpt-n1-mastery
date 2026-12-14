"""Fitur teks lokal untuk topik transkrip: deteksi aksara, kata kunci, judul, dan ringkasan ekstraktif.

Semua dihitung dari teks transkrip sendiri tanpa API eksternal dan tanpa model generatif, sehingga judul,
ringkasan, dan kata kunci tidak bisa memuat informasi yang tidak ada di rekaman:

- Kata kunci: class-based TF-IDF (c-TF-IDF, Grootendorst 2022, arXiv:2203.05794). Setiap topik dianggap
  satu dokumen, sehingga istilah yang sering di satu topik tetapi jarang di topik lain mendapat skor tinggi.
  Bahasa Jepang ditokenisasi dengan SudachiPy (kamus small, sudah dipakai fitur furigana), bahasa Indonesia
  dengan regex + daftar stopword.
- Ringkasan: ekstraktif, yaitu kalimat transkrip apa adanya yang paling mewakili topik (paling dekat ke
  centroid embedding di worker, atau paling banyak memuat kata kunci bila embedding tidak tersedia).
- Judul: gabungan 2-3 frasa kunci teratas, atau potongan kalimat pertama bila tidak ada kata kunci.

Modul ini murni Python (Sudachi opsional) supaya bisa dipakai API Vercel (gabung/pisah topik) dan worker.
"""
import math
import re
import threading
from collections import Counter
from functools import lru_cache

_JA_CHAR = re.compile(r"[぀-ヿ㐀-䶿一-鿿ｦ-ﾟ々〆]")
_LATIN_CHAR = re.compile(r"[A-Za-z]")
_ID_WORD = re.compile(r"[A-Za-z][A-Za-z\-']*[A-Za-z]|[A-Za-z]")
_KATAKANA_RUN = re.compile(r"[ァ-ヺー]{3,}")
_lock = threading.Lock()

# Stopword bahasa Indonesia (kata fungsi umum + pengisi lisan). Disusun sendiri untuk proyek ini.
ID_STOPWORDS = frozenset("""
ada adalah adanya agak agar akan akhirnya aku aja ajak aku amat anda antara apa apakah apalagi atas atau
bagaimana bagi bahkan bahwa baik banyak baru begini begitu belum benar berapa berbagai bersama beserta biar
bila bisa boleh bukan cara cuma dalam dan dapat dari daripada dengan di dia diri dong dulu eh gak ga gimana
hal hanya harus hingga ia ialah ini itu iya ya jadi jangan jika juga justru kalau kali kami kamu kan karena
kata ke kecuali kembali kemudian kenapa kepada ketika kita kok kurang lagi lah lain lalu lebih lewat maka
mana masih mau melalui memang mengapa menjadi menurut mereka meski mungkin nah namun nanti nggak nya oh oke
ok pada padahal para pernah pula pun punya saat saja sama sambil sampai sangat satu saya se sebab sebagai
sebelum sebuah secara sedang sedikit segera sehingga sekali sekarang selain selalu seperti serta sesuatu
setelah setiap siapa silakan sini situ sudah supaya tadi tak tanpa tapi tentang tentu terhadap termasuk
tersebut tetapi tiap tidak toh untuk walau yaitu yakni yang dua tiga empat lima kayak gitu gini sih deh
kah pak bu bapak ibu teman teman-teman mas mbak nih ah hmm em eh oh uh mm baiklah yuk ayo
""".split())

# Morfem Jepang yang terlalu umum untuk kata kunci walau bertipe nomina
JA_STOP = frozenset("""
こと もの ため よう それ これ あれ どれ ここ そこ あそこ さん 方 時 中 前 後 今 皆 私 僕 あなた 彼 彼女
的 等 物 事 所 為 位 方々 みたい ところ とき わけ はず つもり
""".split())


def script_language(text: str) -> str | None:
    """'ja' bila teks didominasi kana/kanji, 'id' bila huruf Latin, None bila tidak jelas."""
    ja = len(_JA_CHAR.findall(text))
    la = len(_LATIN_CHAR.findall(text))
    if ja == 0 and la == 0:
        return None
    return "ja" if ja >= la * 0.5 else "id"


@lru_cache(maxsize=1)
def _sudachi():
    try:
        from sudachipy import Dictionary
        return Dictionary(dict="small").tokenizer()
    except Exception:  # Sudachi tidak terpasang: pakai fallback katakana/kanji run
        return None


def _ja_terms(text: str) -> list[str]:
    tok = _sudachi()
    if tok is None:
        return re.findall(r"[一-鿿々]{2,}|[ァ-ヺー]{3,}", text)
    from sudachipy import SplitMode
    with _lock:
        ms = [(m.surface(), m.dictionary_form(), m.part_of_speech()) for m in tok.tokenize(text, SplitMode.C)]
    terms: list[str] = []
    run: list[str] = []

    def flush():
        if run:
            t = "".join(run)
            if len(t) >= 2 and t not in JA_STOP:
                terms.append(t)
            run.clear()

    for surface, base, pos in ms:
        if pos[0] == "名詞" and pos[1] in ("普通名詞", "固有名詞") and not re.fullmatch(r"[ぁ-ゖー]+", surface):
            run.append(surface)  # nomina majemuk berurutan digabung (文法 + 用語 -> 文法用語)
            continue
        flush()
        if pos[0] == "動詞" and pos[1] == "一般" and len(base) >= 2 and _JA_CHAR.search(base) and base not in JA_STOP:
            if re.search(r"[一-鿿]", base):
                terms.append(base)
    flush()
    return terms


def _id_terms(text: str) -> list[str]:
    words = [w.lower() for w in _ID_WORD.findall(text)]
    unigrams = [w for w in words if len(w) >= 3 and w not in ID_STOPWORDS and not w.isdigit()]
    bigrams = [f"{a} {b}" for a, b in zip(words, words[1:], strict=False)
               if a not in ID_STOPWORDS and b not in ID_STOPWORDS and len(a) >= 3 and len(b) >= 3]
    return unigrams + bigrams


def terms(text: str) -> list[str]:
    """Kandidat istilah dari teks campuran: bagian Jepang lewat Sudachi, bagian Latin lewat regex."""
    ja_parts = re.findall(r"[^A-Za-z]+", text)
    out: list[str] = []
    for part in ja_parts:
        if _JA_CHAR.search(part):
            out.extend(_ja_terms(part))
    out.extend(_id_terms(text))
    return out


def ctfidf_keywords(docs: list[str], top_k: int = 6) -> list[list[str]]:
    """Kata kunci per dokumen (topik) dengan c-TF-IDF: tf(t, c) * log(1 + A / f(t))."""
    counts = [Counter(terms(d)) for d in docs]
    total = Counter()
    for c in counts:
        total.update(c)
    if not total:
        return [[] for _ in docs]
    avg_words = sum(sum(c.values()) for c in counts) / max(1, len(counts))
    out: list[list[str]] = []
    for c in counts:
        n = sum(c.values()) or 1
        scored = sorted(((cnt / n) * math.log(1 + avg_words / total[t]), t) for t, cnt in c.items()
                        if cnt >= 1)
        scored.sort(key=lambda x: (-x[0], x[1]))
        chosen: list[str] = []
        for _, t in scored:
            if len(chosen) >= top_k:
                break
            # hindari duplikat bertingkat: "kata kerja" vs "kerja"
            if any(t in o or o in t for o in chosen):
                continue
            chosen.append(t)
        out.append(chosen)
    return out


def make_title(keywords: list[str], first_text: str, max_len: int = 90) -> str:
    if keywords:
        title = " · ".join(keywords[:3])
    else:
        title = re.sub(r"\s+", " ", first_text).strip()
    if len(title) > max_len:
        cut = title[: max_len - 1]
        if " " in cut[max_len // 2:]:
            cut = cut[: cut.rfind(" ")]
        title = cut.rstrip(" ·,、。") + "…"
    return title or "Topik"


def summary_size(n_segments: int) -> int:
    return 1 if n_segments < 6 else 2 if n_segments < 20 else 3


def extractive_summary(texts: list[str], scores: list[float], max_chars: int = 420) -> str:
    """Pilih kalimat dengan skor tertinggi (apa adanya), lalu urutkan sesuai waktu."""
    if not texts:
        return ""
    k = summary_size(len(texts))
    ranked = sorted(range(len(texts)), key=lambda i: (-scores[i], i))
    picked: list[int] = []
    length = 0
    for i in ranked:
        t = texts[i].strip()
        if len(t) < 4:
            continue
        if picked and length + len(t) > max_chars:
            continue
        picked.append(i)
        length += len(t)
        if len(picked) >= k:
            break
    if not picked:
        picked = [ranked[0]]
    joiner = lambda a, b: a + ("" if script_language(a) == "ja" else " ") + b  # noqa: E731
    out = ""
    for i in sorted(picked):
        t = texts[i].strip()
        out = joiner(out, t) if out else t
    return out[: max_chars + 200]


def keyword_scores(texts: list[str], keywords: list[str]) -> list[float]:
    """Skor kalimat tanpa embedding: jumlah kata kunci topik yang muncul, dinormalisasi panjang."""
    out = []
    for t in texts:
        low = t.lower()
        hits = sum(1 for k in keywords if k.lower() in low)
        out.append(hits / math.sqrt(max(4, len(t))))
    return out


def describe_topics(groups: list[list[str]], centrality: list[list[float]] | None = None) -> list[dict]:
    """Judul, ringkasan, dan kata kunci untuk setiap kelompok teks segmen (urut waktu)."""
    docs = [" ".join(g) for g in groups]
    kws = ctfidf_keywords(docs)
    out = []
    for idx, g in enumerate(groups):
        scores = centrality[idx] if centrality else keyword_scores(g, kws[idx])
        out.append({
            "title": make_title(kws[idx], g[0] if g else ""),
            "summary": extractive_summary(g, scores),
            "keywords": kws[idx],
        })
    return out


def dominant_language(langs: list[str | None], weights: list[float] | None = None) -> str:
    c: Counter = Counter()
    for i, lang in enumerate(langs):
        if lang:
            c[lang] += weights[i] if weights else 1
    if not c:
        return "other"
    total = sum(c.values())
    top, val = c.most_common(1)[0]
    if len(c) > 1 and val / total < 0.8:
        return "mixed"
    return top if top in ("id", "ja") else "other"
