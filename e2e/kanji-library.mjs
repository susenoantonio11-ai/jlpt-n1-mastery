// E2E Kanji Library per level JLPT (tema kuil Shinto). AI memakai provider mock.
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
const require = createRequire(import.meta.url);
let chromium, devices;
try { ({ chromium, devices } = require("playwright")); } catch { ({ chromium, devices } = require(process.env.PLAYWRIGHT_PATH || "/opt/node-tools/node_modules/playwright")); }

const out = process.env.OUT || "./screenshots";
mkdirSync(out, { recursive: true });
const B = process.env.BASE_URL || "http://localhost:3000";
const EMAIL = `kanji-${Date.now()}@example.com`;
const results = [];
const pass = (n, s) => { results.push([n, s]); console.log(`✓ TEST ${n}: ${s}`); };
const assert = (c, m) => { if (!c) throw new Error(m); };
const errors = [];

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "id-ID", deviceScaleFactor: Number(process.env.DSF || 1) });
const page = await ctx.newPage();
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && !/Failed to load resource|instant navigation/.test(m.text()) && errors.push(m.text()));
const get = async (p) => (await page.request.get(`${B}/api/v1${p}`)).json();
const text = (sel) => page.locator(sel).innerText();

await page.goto(`${B}/login`);
const r = await page.request.post(`${B}/api/v1/auth/register`, { data: { email: EMAIL, password: "Password123", display_name: "Tes Kanji" } });
assert(r.ok(), `register ${r.status()}`);
await page.request.post(`${B}/api/v1/ai/consent`, { data: { consent: true } });

// TEST 1: tema, judul, tab level dengan jumlah asli dari dataset
await page.goto(`${B}/library/kanji`);
await page.waitForSelector("[data-testid=kanji-card]");
assert(await page.locator("[data-scene=kanji-shrine]").count() === 1, "background kuil Shinto");
assert(await page.locator(".manabi-omatsuri.manabi-kanji").count() === 1, "format Kosakata & Kanji");
assert(await page.evaluate(() => document.querySelector("h1")?.nextElementSibling?.getAttribute("data-testid")) === "kanji-title-ja", "漢字ライブラリ di bawah judul");
const ov = await get("/kanji-library/overview");
const byLevel = Object.fromEntries(ov.levels.map((l) => [l.level, l.total]));
assert(JSON.stringify([5, 4, 3, 2, 1].map((l) => byLevel[l])) === "[79,166,367,367,1232]", `jumlah per level ${JSON.stringify(byLevel)}`);
assert(ov.total === 2211 && byLevel[0] === ov.outside_total, "total 2.211 + di luar daftar");
assert((await text("[data-testid=level-n1]")).includes("1.232 kanji"), "tab N1 menampilkan 1.232");
assert((await text("[data-testid=kanji-count]")).startsWith("79 kanji"), "N5 berisi 79 kanji");
assert(await page.locator("[data-testid=kanji-card]").count() === 60, "halaman pertama 60 kartu");
await page.waitForFunction(() => !document.querySelector("[data-testid=level-note]")?.textContent?.includes("..."));
assert((await text("[data-testid=level-note]")).includes("bukan daftar resmi"), "catatan level tidak resmi");
await page.screenshot({ path: `${out}/k-01-n5-desktop.png` });
pass(1, `tab N5-N1 + di luar daftar, jumlah ${JSON.stringify(byLevel)}, catatan level tidak resmi tampil`);

// TEST 2: panel detail dari data sumber
await page.locator("[data-testid=kanji-card][data-char='日']").click();
await page.waitForSelector("[data-testid=kanji-detail][data-char='日']");
const det = await get(`/kanji-library/kanji/${encodeURIComponent("日")}`);
{ const t = await text("[data-testid=detail-meaning-en]"); assert(t.includes(det.meanings_en[0]), `arti Inggris ${t} vs ${JSON.stringify(det).slice(0, 300)}`); }
assert(det.stroke_count === 4 && (await text("[data-testid=kanji-detail]")).includes("4 goresan"), "jumlah goresan 日 = 4");
assert((await text("[data-testid=detail-readings]")).includes("ニチ"), "on'yomi");
await page.locator("[data-testid=detail-stroke]").scrollIntoViewIfNeeded();
await page.waitForSelector("[data-testid=vk-stroke-order] svg");
assert(det.words.length > 0 && (await text("[data-testid=detail-words]")).includes(det.words[0].ja), "contoh kata JMdict");
await page.screenshot({ path: `${out}/k-02-detail-desktop.png` });
pass(2, `detail 日: ${det.meanings_en.slice(0, 2).join(", ")}, ${det.stroke_count} goresan, ${det.words.length} contoh kata, ${det.sentences.length} kalimat`);

// TEST 3: status + bookmark tersimpan dan statistik bawah ikut berubah
await page.selectOption("[data-testid=detail-status]", "learning");
await page.waitForFunction(() => document.querySelector("[data-testid=stat-studied]")?.textContent === "1");
await page.click("[data-testid=detail-bookmark]");
await page.waitForFunction(() => document.querySelector("[data-testid=stat-bookmark]")?.textContent === "1");
await page.waitForFunction(() => document.querySelector("[data-testid=lvl-studied]")?.textContent === "1");
await page.reload();
await page.waitForSelector("[data-testid=kanji-detail][data-char='日']");
assert(await page.inputValue("[data-testid=detail-status]") === "learning", "status tersimpan");
assert(await page.getAttribute("[data-testid=detail-bookmark]", "aria-pressed") === "true", "bookmark tersimpan");
assert(await page.evaluate(() => { const st = document.querySelector("[data-testid=stats]"); const g = document.querySelector("[data-testid=kanji-grid]"); return !!(st && g && (g.compareDocumentPosition(st) & 4)); }), "4 statistik di bawah grid");
assert(await page.locator("[data-testid=stats] article").count() === 4, "4 statistik");
pass(3, "status Sedang dipelajari dan bookmark tersimpan, statistik bawah dan ringkasan level ikut berubah");

// TEST 4: filter dan urutan
await page.selectOption("[data-testid=filter-status]", "learning");
await page.waitForFunction(() => document.querySelectorAll("[data-testid=kanji-card]").length === 1);
await page.selectOption("[data-testid=filter-status]", "");
await page.click("[data-testid=filter-bookmark]");
await page.waitForFunction(() => document.querySelectorAll("[data-testid=kanji-card]").length === 1);
await page.click("[data-testid=filter-bookmark]");
await page.selectOption("[data-testid=filter-strokes]", "1-4");
await page.waitForFunction(() => document.querySelector("[data-testid=kanji-count]")?.textContent?.match(/^(\d+) kanji/) && !document.querySelector("[data-testid=kanji-count]").textContent.startsWith("79"));
const few = await get("/kanji-library/kanji?level=5&strokes_min=1&strokes_max=4&page_size=240");
assert(few.items.every((k) => k.stroke_count <= 4), "filter goresan");
await page.selectOption("[data-testid=filter-strokes]", "");
const sorted = await get("/kanji-library/kanji?level=5&sort=strokes_desc&page_size=5");
await page.selectOption("[data-testid=sort]", "strokes_desc");
await page.waitForFunction((c) => document.querySelector("[data-testid=kanji-card]")?.getAttribute("data-char") === c, sorted.items[0].character, { timeout: 8000 }).catch(async (e) => { console.log("URL", page.url(), await page.locator("[data-testid=kanji-card]").first().getAttribute("data-char"), await page.locator("[data-testid=kanji-count]").innerText(), JSON.stringify(sorted.items.map((k) => k.character))); throw e; });
assert(sorted.items[0].stroke_count >= sorted.items[1].stroke_count, "urutan goresan terbanyak");
pass(4, `filter status, bookmark, goresan (${few.total} kanji N5 1-4 goresan) dan urutan goresan berjalan`);

// TEST 5: pencarian lintas level
await page.goto(`${B}/library/kanji`);
await page.fill("[data-testid=kanji-search]", "ひるがえ");
await page.waitForSelector("[data-testid=kanji-card][data-char='翻']");
assert(await page.locator("[data-testid=search-scope]").count() === 1, "info pencarian semua level");
pass(5, "pencarian kana ひるがえ menemukan 翻 dari level lain");

// TEST 6: terjemahan Indonesia AI berlabel
const noId = (await get("/kanji-library/kanji?level=3&page_size=240")).items.find((k) => !k.meaning_id).character;
await page.goto(`${B}/library/kanji?level=3&kanji=${encodeURIComponent(noId)}`);
await page.waitForSelector(`[data-testid=kanji-detail][data-char='${noId}']`);
await page.click("[data-testid=detail-translate]");
await page.waitForSelector("[data-testid=detail-meaning-id] >> text=AI, perlu dicek");
pass(6, `${noId}: tombol Lengkapi arti Indonesia mengisi arti dengan label AI, perlu dicek`);

// TEST 7: flashcard SM-2
await page.goto(`${B}/library/kanji?view=flashcard`);
await page.click("[data-testid=opt-new]");
await page.waitForSelector("[data-testid=flashcard]");
await page.click("[data-testid=flashcard]");
await page.waitForSelector("[data-testid=flashcard-back]");
await page.screenshot({ path: `${out}/k-03-flashcard.png` });
await page.click("[data-testid=grade-good]");
await page.waitForFunction(() => document.querySelector("[data-testid=stat-studied]")?.textContent === "2");
pass(7, "flashcard kanji baru dinilai Ingat lewat SM-2, jumlah dipelajari jadi 2");

// TEST 8: kuis + ulangi yang salah
await page.goto(`${B}/library/kanji?view=quiz`);
await page.waitForSelector("[data-testid=quiz-question]");
let wrongChar = null;
for (let i = 0; i < 10; i++) {
  const q = page.locator("[data-testid=quiz-question]");
  if (!(await q.count())) break;
  const ch = await q.locator("p[lang=ja]").first().innerText();
  if (i === 0) { wrongChar = ch; await page.locator("[data-testid^=quiz-option-]:not([data-correct])").first().click(); }
  else await page.locator("[data-testid^=quiz-option-][data-correct]").click();
  await page.click("[data-testid=quiz-next]");
}
await page.waitForSelector("[data-testid=quiz-result]");
await page.screenshot({ path: `${out}/k-04-quiz-result.png` });
await page.click("[data-testid=quiz-review-wrong]");
await page.waitForSelector("[data-testid=quiz-question]");
assert((await page.locator("[data-testid=quiz-question] p[lang=ja]").first().innerText()) === wrongChar, "kuis ulang berisi kanji yang salah");
pass(8, `kuis tebak arti 10 soal, jawaban salah (${wrongChar}) muncul lagi di Ulangi yang salah`);

// TEST 9: latihan menulis
await page.goto(`${B}/library/kanji?view=writing`);
await page.click("[data-testid=writing-reveal]");
await page.waitForSelector("[data-testid=vk-stroke-order]");
await page.screenshot({ path: `${out}/k-05-writing.png` });
await page.click("[data-testid=grade-good]");
pass(9, "latihan menulis menampilkan urutan goresan KanjiVG dan menyimpan nilai");

// TEST 10: di luar daftar + ekspor
await page.goto(`${B}/library/kanji`);
await page.click("[data-testid=level-outside]");
await page.waitForFunction((n) => document.querySelector("[data-testid=kanji-count]")?.textContent?.startsWith(`${n} kanji`), ov.outside_total);
const csv = await page.request.get(`${B}/api/v1/kanji-library/export?format=csv&level=5`);
assert(csv.ok() && (await csv.text()).split("\n").length > 79, "ekspor CSV N5");
pass(10, `tab Di luar daftar berisi ${ov.outside_total} kanji tanpa level, ekspor CSV berjalan`);

// Mobile
const m = await browser.newContext({ ...devices["iPhone 13"], storageState: await ctx.storageState() });
const mp = await m.newPage();
await mp.goto(`${B}/library/kanji`);
await mp.waitForSelector("[data-testid=kanji-card]");
await mp.screenshot({ path: `${out}/k-06-mobile.png` });
assert(await mp.evaluate(() => window.innerWidth <= 391 && document.documentElement.scrollWidth <= 391), "halaman mobile melebar horizontal");
await mp.locator("[data-testid=kanji-card]").first().click();
await mp.waitForSelector("[data-testid=kanji-detail]");
await mp.screenshot({ path: `${out}/k-07-mobile-detail.png` });
pass("Mobile", "iPhone 13 tidak melebar, detail tampil sebagai lembar bawah");

console.log(`\n${results.length} cek lulus`);
if (errors.length) { console.log("Error konsol:", errors); process.exitCode = 1; }
await browser.close();
