#!/usr/bin/env bash
# Unduh sumber data Kanji Library ke satu folder (default /tmp/kanji-sources) dan cek sha256.
# Semua URL adalah rilis/arsip resmi berlisensi terbuka. Tidak ada scraping.
# Lihat data/kanji-library/PROVENANCE.md untuk lisensi dan tanggal ambil.
set -euo pipefail
OUT="${1:-/tmp/kanji-sources}"
mkdir -p "$OUT"
cd "$OUT"

JS_TAG='3.6.2%2B20261208010459'
JS_VER='3.6.2+20261208010459'
get() { # url file sha256
  if [ ! -f "$2" ]; then curl -fsSL -o "$2" "$1"; fi
  echo "$3  $2" | sha256sum -c -
}
get "https://github.com/scriptin/jmdict-simplified/releases/download/$JS_TAG/kanjidic2-all-$JS_VER.json.zip" \
    kanjidic2-all.zip b93c9f3919602be03f027b441c8bbd3c5bd6a07af38b4756034257c4070a3654
get "https://github.com/scriptin/jmdict-simplified/releases/download/$JS_TAG/jmdict-examples-eng-$JS_VER.json.zip" \
    jmdict-examples-eng.zip ce9c3752ac0374382375436af271b097a7e6154b33a546dd6b3d54abf78593d0
get "https://github.com/KanjiVG/kanjivg/releases/download/r20260714/kanjivg-20260714-main.zip" \
    kanjivg.zip b5df6cd2bc249dd49b8041eb99e38ba9f8dc6b9ea57962a80084b4a315d1a7fc
# Daftar level Waller (field jlpt_new), commit 7ada8dd (2 Mar 2019)
get "https://raw.githubusercontent.com/davidluzgouveia/kanji-data/7ada8ddbfe7359286f4db4e766d1242b9e6f7969/kanji.json" \
    kanji-data.json 561b72ea9df703c58fae0c68585812e172aaa7611d2fcee6719d55fd2dfd4fa4
get "https://raw.githubusercontent.com/kanjialive/kanji-data-media/master/language-data/ka_data.csv" \
    ka_data.csv 7b463876a0837bfb1f754a4e1bec43617b62f92b9839bbdf060d6ad0d8dbaf65

for z in kanjidic2-all jmdict-examples-eng kanjivg; do
  [ -d "x_$z" ] || unzip -q -o "$z.zip" -d "x_$z"
done
echo "OK: sumber ada di $OUT"
