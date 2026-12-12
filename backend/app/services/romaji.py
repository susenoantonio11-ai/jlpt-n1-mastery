"""Hiragana/katakana ke romaji Hepburn sederhana (deterministik, tanpa AI)."""
_BASE = {
    "あ": "a", "い": "i", "う": "u", "え": "e", "お": "o", "か": "ka", "き": "ki", "く": "ku", "け": "ke", "こ": "ko",
    "さ": "sa", "し": "shi", "す": "su", "せ": "se", "そ": "so", "た": "ta", "ち": "chi", "つ": "tsu", "て": "te", "と": "to",
    "な": "na", "に": "ni", "ぬ": "nu", "ね": "ne", "の": "no", "は": "ha", "ひ": "hi", "ふ": "fu", "へ": "he", "ほ": "ho",
    "ま": "ma", "み": "mi", "む": "mu", "め": "me", "も": "mo", "や": "ya", "ゆ": "yu", "よ": "yo",
    "ら": "ra", "り": "ri", "る": "ru", "れ": "re", "ろ": "ro", "わ": "wa", "ゐ": "i", "ゑ": "e", "を": "o", "ん": "n",
    "が": "ga", "ぎ": "gi", "ぐ": "gu", "げ": "ge", "ご": "go", "ざ": "za", "じ": "ji", "ず": "zu", "ぜ": "ze", "ぞ": "zo",
    "だ": "da", "ぢ": "ji", "づ": "zu", "で": "de", "ど": "do", "ば": "ba", "び": "bi", "ぶ": "bu", "べ": "be", "ぼ": "bo",
    "ぱ": "pa", "ぴ": "pi", "ぷ": "pu", "ぺ": "pe", "ぽ": "po", "ゔ": "vu",
    "ぁ": "a", "ぃ": "i", "ぅ": "u", "ぇ": "e", "ぉ": "o", "ゃ": "ya", "ゅ": "yu", "ょ": "yo", "ゎ": "wa",
}
_YOON = {"ゃ": "a", "ゅ": "u", "ょ": "o"}


def to_romaji(text: str) -> str:
    s = "".join(chr(ord(c) - 0x60) if "ァ" <= c <= "ヶ" else c for c in text)
    out: list[str] = []
    i = 0
    while i < len(s):
        c = s[i]
        nxt = s[i + 1] if i + 1 < len(s) else ""
        if c == "っ":
            following = to_romaji(s[i + 1:i + 3])[:1]
            out.append("t" if following == "c" else following if following.isalpha() else "")
            i += 1
            continue
        if c == "ー":
            out.append(out[-1][-1] if out and out[-1] else "")
            i += 1
            continue
        if nxt in _YOON and c in _BASE and c not in _YOON:
            base = _BASE[c]
            if base in ("shi", "chi", "ji"):
                out.append(base[:-1] + _YOON[nxt])
            else:
                out.append(base[:-1] + "y" + _YOON[nxt])
            i += 2
            continue
        if c == "ん" and nxt and _BASE.get(nxt, "x")[0] in "aiueoy":
            out.append("n'")
            i += 1
            continue
        out.append(_BASE.get(c, c))
        i += 1
    return "".join(out)
