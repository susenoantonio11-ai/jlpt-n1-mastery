// E2E Vocabulary Library: 10 kriteria penerimaan (+ CSV dan tampilan mobile). AI memakai provider mock.
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
const require = createRequire(import.meta.url);
let chromium, devices;
try { ({ chromium, devices } = require("playwright")); } catch { ({ chromium, devices } = require(process.env.PLAYWRIGHT_PATH || "/opt/node-tools/node_modules/playwright")); }

const out = process.env.OUT || "./screenshots";
mkdirSync(`${out}/files`, { recursive: true });
const B = process.env.BASE_URL || "http://localhost:3000";
const EMAIL = `vocab-${Date.now()}@example.com`;
const SENT = "彼は周囲の反対を押し切って、自分の信念を貫いた。";
const results = [];
const pass = (n, s) => { results.push([n, s]); console.log(`✓ TEST ${n}: ${s}`); };
const assert = (c, m) => { if (!c) throw new Error(m); };
const errors = [];

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: "id-ID", acceptDownloads: true });
const page = await ctx.newPage();
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && !/Failed to load resource|status of 409|instant navigation/.test(m.text()) && errors.push(m.text()));
page.on("dialog", (d) => d.accept());
const get = async (p) => (await page.request.get(`${B}/api/v1${p}`)).json();

await page.goto(`${B}/login`);
let r = await page.request.post(`${B}/api/v1/auth/register`, { data: { email: EMAIL, password: "Password123", display_name: "Tes Kosakata" } });
assert(r.ok(), `register ${r.status()}`);
await page.request.post(`${B}/api/v1/ai/consent`, { data: { consent: true } });
const grammarBefore = (await get("/grammar/facets")).total ?? JSON.stringify(await get("/grammar/facets"));

// TEST 1: semua level N5-N1
await page.goto(`${B}/library/vocabulary`);
await page.waitForSelector("[data-testid=set-item]");
const counts = {};
for (const n of [5, 4, 3, 2, 1]) {
  await page.click(`[data-testid=level-n${n}]`);
  await page.waitForSelector(`[data-testid=set-list] >> text=JLPT N${n} – Vocabulary Set`);
  await page.waitForSelector("[data-testid=set-item]");
  counts[n] = await page.locator("[data-testid=set-item]").count();
}
assert(Object.values(counts).every((c) => c >= 1), `level tanpa set: ${JSON.stringify(counts)}`);
const total = await page.textContent("[data-testid=stat-total]");
assert(await page.locator("[data-scene=nara-spring]").count() === 1, "background taman Nara");
assert(await page.locator(".manabi-omatsuri.manabi-kotoba").count() === 1, "format Kosakata & Kanji");
assert(await page.evaluate(() => document.querySelector("h1")?.nextElementSibling?.getAttribute("data-testid")) === "kotoba-title-ja", "マスター語彙 tepat di bawah judul");
assert(await page.locator("[data-testid=stats] article").count() === 4, "4 statistik");
assert(await page.evaluate(() => { const st = document.querySelector("[data-testid=stats]"); const at = document.querySelector("[data-testid=attribution]"); const lv = document.querySelector("[data-testid=level-tabs]"); return !!(st && lv && (lv.compareDocumentPosition(st) & 4) && (st.compareDocumentPosition(at) & 4)); }), "statistik ada di bawah konten");
pass(1, `tab N5-N1 bisa dibuka, total database ${total} kata, jumlah set per level ${JSON.stringify(counts)}`);

// TEST 2 + 3: N1 punya banyak set, set default 100 kata
assert(counts[1] > 5, "N1 harus punya banyak set");
await page.locator("[data-testid=set-item]").first().click();
await page.waitForSelector("[data-testid=set-title] >> text=Vocabulary Set 01 (JLPT N1)");
await page.waitForFunction(() => document.querySelectorAll("[data-testid=word-row]").length === 100);
const sub = await page.textContent("[data-testid=set-panel] p");
assert(sub.includes("100 kosakata"), sub);
await page.screenshot({ path: `${out}/v-01-jlpt-n1-set01.png`, fullPage: true });
pass(2, `JLPT N1 punya ${counts[1]} set yang bisa dipilih`);
pass(3, `Vocabulary Set 01 N1 berisi 100 kata (${sub.trim()})`);

// TEST 4: data Jepang + Indonesia + Inggris (arti Indonesia dilengkapi AI mock, berlabel)
// Arti Indonesia disimpan di database bersama: run sebelumnya mungkin sudah melengkapi set ini
if (await page.isVisible("[data-testid=translate-set]")) await page.click("[data-testid=translate-set]");
await page.waitForFunction(() => ![...document.querySelectorAll("[data-testid=row-meaning-id]")].some((td) => td.textContent.includes("belum ada")), null, { timeout: 30000 });
await page.locator("[data-testid=word-row]").first().click();
await page.waitForSelector("[data-testid=vocab-detail] [data-testid=meaning-en]");
const det = await page.textContent("[data-testid=vocab-detail]");
assert(/Arti \(Indonesia\)/.test(det) && det.includes("[MOCK]") && det.includes("Dibuat AI, perlu dicek"), "arti Indonesia AI harus berlabel");
const ex = await page.locator("[data-testid=vocab-detail] [data-testid=example]").count();
await page.screenshot({ path: `${out}/v-02-detail.png` });
pass(4, `detail kata menampilkan kanji, hiragana, romaji, arti Indonesia (AI, berlabel), arti Inggris JMdict, ${ex} contoh kalimat dengan bacaan + terjemahan`);

// TEST 8 (bagian 1): tandai Mastered dan bookmark dari detail
await page.click("[data-testid=vocab-detail] [data-testid=mark-mastered]");
await page.waitForSelector("[data-testid=vocab-detail] >> text=Dikuasai");
await page.keyboard.press("Escape");

// TEST 5: simpan dari Bank Soal dengan highlight + pilih level
r = await page.request.post(`${B}/api/v1/questions`, { data: { category: "vocabulary", stem_ja: SENT, correct_position: 1, options: [{ text_ja: "しゅうい" }, { text_ja: "しゅうえ" }, { text_ja: "しゅい" }, { text_ja: "すうい" }] } });
const q = await r.json();
await page.goto(`${B}/questions/${q.id}`);
await page.waitForLoadState("networkidle");
for (let attempt = 0; ; attempt++) {
  try {
    await page.evaluate((n) => {
      const el = document.querySelector("[data-collect-zone]");
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, { acceptNode: (t) => (t.parentElement.closest("rt, rp") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
      const nodes = []; let full = "";
      for (let t = walker.nextNode(); t; t = walker.nextNode()) { nodes.push([t, full.length]); full += t.data; }
      const idx = full.indexOf(n);
      const at = (pos, end) => { for (let i = nodes.length - 1; i >= 0; i--) { const [t, off] = nodes[i]; if (end ? off < pos : off <= pos) return [t, pos - off]; } };
      const range = document.createRange(); range.setStart(...at(idx, false)); range.setEnd(...at(idx + n.length, true));
      const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
    }, "周囲");
    await page.waitForFunction(() => { const t = document.querySelector("[data-testid=collect-toolbar]"); return t && t.dataset.text === "周囲" && t.dataset.ready === "true"; }, null, { timeout: 8000 });
    break;
  } catch (e) { if (attempt >= 2) throw e; }
}
await page.click("[data-testid=collect-vocab]");
await page.waitForSelector("[data-testid=collect-dialog]");
await page.selectOption("[data-testid=collect-jlpt]", "3");
await page.screenshot({ path: `${out}/v-03-save-from-question.png`, fullPage: true });
await page.click("[data-testid=collect-save]");
await page.waitForSelector("text=周囲 disimpan ke Master Kotoba");
await page.goto(`${B}/library/vocabulary?tab=my&q=${encodeURIComponent("周囲")}`);
await page.waitForSelector("[data-testid=word-row] >> text=周囲");
await page.locator("[data-testid=word-row]").first().click();
await page.waitForSelector("[data-testid=vocab-detail] [data-testid=question-refs]");
const det5 = await page.textContent("[data-testid=vocab-detail]");
assert(det5.includes("Manual") && det5.includes(SENT) && det5.includes("N3"), `detail 周囲 salah: ${det5.slice(0, 300)}`);
await page.screenshot({ path: `${out}/v-04-my-from-question.png` });
await page.keyboard.press("Escape");
pass(5, "周囲 disorot di Bank Soal, level N3 dipilih, tersimpan di My Vocabulary (Manual) dengan kalimat dan tautan ke soal asal");

// TEST 6: database otomatis bisa dicari dan diambil ke koleksi
await page.click("[data-testid=global-search]");
await page.fill("[data-testid=global-search]", "taberu");
await page.waitForSelector("[data-testid=global-hits] >> text=食べる");
await page.locator("[data-testid=global-hits] button", { hasText: "食べる" }).first().click();
await page.waitForSelector("[data-testid=vocab-detail] >> text=Database JLPT");
await page.click("[data-testid=vocab-detail] [data-testid=collect]");
await page.waitForSelector("[data-testid=vocab-detail] >> text=Otomatis (database JLPT)");
await page.keyboard.press("Escape");
pass(6, "pencarian romaji 'taberu' menemukan 食べる (N5) di database otomatis dan kata itu bisa disimpan ke koleksi");

// TEST 7: duplikat dicegah (tambah manual 食べる lagi -> ditolak, tetap 1 kartu)
await page.click("[data-testid=add-word]");
await page.fill("#vf-term", "食べる");
await page.fill("#vf-reading", "たべる");
await page.fill("#vf-mid", "makan");
await page.click("[data-testid=save-word]");
await page.waitForSelector("text=Kosakata ini sudah ada di koleksi kamu.");
await page.keyboard.press("Escape");
const dupCount = (await get(`/vocab/my?q=${encodeURIComponent("食べる")}`)).total;
const r7 = await page.request.post(`${B}/api/v1/collect`, { data: { kind: "vocabulary", term: "周囲", reading: "しゅうい", meaning_id: "x", context: { selected_text: "周囲", sentence: SENT, source_module: "question_bank" } } });
assert(dupCount === 1 && r7.status() === 409, `duplikat lolos: ${dupCount} / ${r7.status()}`);
pass(7, "tambah manual 食べる yang sudah ada ditolak (toast duplikat), simpan ulang 周囲 dari Bank Soal mendapat 409, tetap 1 kartu");

// TEST 8: progres tersimpan setelah reload
await page.goto(`${B}/library/vocabulary?level=1`);
await page.waitForSelector("[data-testid=set-item]");
await page.reload();
await page.waitForSelector("[data-testid=set-item] >> nth=0");
const pct = await page.locator("[data-testid=set-item]").first().locator("[data-testid=set-pct]").textContent();
const mastered = await page.textContent("[data-testid=stat-mastered]");
assert(pct.trim() === "1%" && mastered.trim() === "1", `progres tidak tersimpan: ${pct} / ${mastered}`);
pass(8, `setelah reload Set 01 N1 menunjukkan progres ${pct.trim()} dan statistik Sudah Dikuasai = ${mastered.trim()}`);

// TEST 9: flashcard + SRS
await page.locator("[data-testid=set-item]").first().click();
await page.click("[data-testid=start-set]");
await page.waitForSelector("[data-testid=flashcard]");
const c1 = await page.textContent("[data-testid=study-count]");
await page.click("[data-testid=flashcard]");
await page.waitForSelector("[data-testid=flashcard-back]");
await page.click("[data-testid=toggle-example]");
assert(!(await page.isVisible("[data-testid=flashcard-example]")), "contoh harus tersembunyi");
await page.click("[data-testid=toggle-example]");
await page.screenshot({ path: `${out}/v-05-flashcard.png`, fullPage: true });
const firstTerm = (await get(`/vocab/study?mode=set&set_id=${new URL(page.url()).searchParams.get("set")}&limit=1`)).items[0].term;
await page.click("[data-testid=grade-again]");
await page.waitForFunction((t) => document.querySelector("[data-testid=study-count]")?.textContent !== t, c1);
for (let k = 0; k < 2; k++) {
  await page.click("[data-testid=flashcard]");
  await page.click("[data-testid=grade-good]");
  await page.waitForTimeout(300);
}
const wrong = await get("/vocab/study?mode=incorrect");
assert(wrong.items.length === 1 && wrong.items[0].term === firstTerm, `mode salah: ${JSON.stringify(wrong.items.map((w) => w.term))}`);
await page.selectOption("[data-testid=study-mode]", "incorrect");
await page.waitForSelector("[data-testid=study-count] >> text=Kartu 1 / 1");
await page.click("[data-testid=flashcard]");
await page.click("[data-testid=grade-easy]");
await page.waitForSelector("[data-testid=study-done]");
const prog = await get("/vocab/progress");
assert(prog.overview.reviewed_today === 3, `reviewed_today ${prog.overview.reviewed_today}`);
pass(9, `flashcard set: balik kartu, sembunyikan contoh, nilai Lupa/Ingat (3 kartu tersimpan SM-2), mode Ulangi yang salah memunculkan ${firstTerm}`);

// Learning Progress
await page.click("[data-testid=tab-progress]");
await page.waitForSelector("[data-testid=level-distribution]");
await page.screenshot({ path: `${out}/v-06-progress.png`, fullPage: true });

// CSV export + import
await page.click("[data-testid=tab-my]");
await page.waitForSelector("[data-testid=export-csv]");
const [dl] = await Promise.all([page.waitForEvent("download"), page.click("[data-testid=export-csv]")]);
const csvPath = `${out}/files/kosakata-saya.csv`;
await dl.saveAs(csvPath);
const csv = readFileSync(csvPath, "utf-8");
assert(csv.includes("周囲") && csv.includes("食べる"), "CSV export tidak lengkap");
writeFileSync(`${out}/files/impor.csv`, "kanji,hiragana,arti_id,meaning_en,level\n漸次,ぜんじ,berangsur-angsur,gradually,N1\n食べる,たべる,makan,to eat,N5\n");
await page.setInputFiles("[data-testid=import-file]", `${out}/files/impor.csv`);
await page.waitForSelector("text=Impor selesai: 1 ditambahkan, 1 duplikat dilewati");
await page.selectOption("[data-testid=filter-source]", "manual");
await page.waitForSelector("[data-testid=word-row] >> text=漸次");
await page.screenshot({ path: `${out}/v-07-my-vocabulary.png`, fullPage: true });
pass("CSV", `export ${csv.trim().split("\n").length - 1} baris, impor CSV: 1 baru + 1 duplikat dilewati, filter Manual bekerja`);

// TEST 10: Grammar Library tidak terpengaruh
const grammarAfter = (await get("/grammar/facets")).total ?? JSON.stringify(await get("/grammar/facets"));
await page.goto(`${B}/grammar`);
await page.waitForSelector("[data-testid=level-tabs]");
assert(JSON.stringify(grammarBefore) === JSON.stringify(grammarAfter), "data grammar berubah");
pass(10, "Grammar Library tetap terpisah: data grammar sebelum/sesudah sama dan halaman /grammar tetap normal");

// Mobile
const m = await browser.newContext({ ...devices["iPhone 13"], storageState: await ctx.storageState() });
const mp = await m.newPage();
await mp.goto(`${B}/library/vocabulary?level=1`);
await mp.waitForSelector("[data-testid=word-row]");
await mp.screenshot({ path: `${out}/v-08-mobile.png`, fullPage: true });
const overflow = await mp.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
assert(!overflow, "halaman mobile melebar horizontal");
pass("Mobile", "tampilan iPhone 13 tidak melebar horizontal");

console.log(`\n${results.length} cek lulus`);
if (errors.length) { console.log("Error konsol:", errors); process.exitCode = 1; }
await browser.close();
