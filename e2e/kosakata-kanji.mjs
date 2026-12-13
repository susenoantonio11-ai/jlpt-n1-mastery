// E2E Kosakata & Kanji tahap 1 (tema omatsuri): statistik asli dari API, filter level, pencarian,
// panel kosakata/kanji dari koleksi user, pintasan flashcard/spaced repetition, koleksi, responsif.
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require("playwright")); } catch { ({ chromium } = require(process.env.PLAYWRIGHT_PATH || "/opt/node-tools/node_modules/playwright")); }
const out = process.env.OUT || "./screenshots";
mkdirSync(out, { recursive: true });
const B = process.env.BASE_URL || "http://localhost:3000";
const api = (p) => `${B}/api/v1${p}`;
const assert = (c, m) => { if (!c) throw new Error(m); };
const pass = (n, s) => console.log(`✓ TEST ${n}: ${s}`);
const errors = [];
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "id-ID" });
const page = await ctx.newPage();
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
await page.goto(`${B}/login`);
assert((await page.request.post(api("/auth/register"), { data: { email: `vk-${Date.now()}@example.com`, password: "Password123", display_name: "Tes VK" } })).ok(), "register");

await page.goto(`${B}/cards`);
await page.waitForSelector("text=Koleksi kosakata masih kosong.");
assert(await page.locator("[data-scene=omatsuri]").count() === 1, "tema omatsuri");
const head = await page.locator("main header").first().innerText();
assert(head.includes("Kosakata & Kanji") && head.includes("語彙 と 漢字"), `judul ${head}`);
const st0 = await page.getByTestId("vk-stats").innerText();
assert(/Kosakata Tersimpan\s*0/.test(st0) && /Belum Pernah Dihafal\s*0/.test(st0), `statistik kosong ${st0}`);
await page.screenshot({ path: `${out}/vk-empty-1440.png`, fullPage: true });
pass(1, "tema omatsuri, judul + 語彙 と 漢字, statistik 0 dan empty state jujur");

// Data asli: koleksi satu kata dari dataset Master Kotoba + satu kanji
const words = await (await page.request.get(api("/vocab/words?q=" + encodeURIComponent("祭り") + "&limit=5"))).json();
const w = words.items.find((x) => x.term === "祭り") || words.items[0];
assert(w, "kata 祭り ada di dataset");
assert((await page.request.post(api(`/vocab/words/${w.vocabulary_id}/collect`))).ok(), "collect kata");
assert((await page.request.post(api("/cards"), { data: { kind: "kanji", term: "祭", meaning_id: "festival, perayaan" } })).ok(), "kanji");
const ref = await (await page.request.get(api("/library/kanji/" + encodeURIComponent("祭")))).json();
await page.reload();
await page.waitForSelector("[data-testid=vk-kanji-char]");
const kp = await page.getByTestId("vk-kanji-panel").innerText();
assert(kp.includes("祭") && kp.includes(`${ref.strokes}画`) && ref.strokes === 11, `jumlah coretan asli ${kp}`);
const vp = await page.getByTestId("vk-vocab-panel").innerText();
assert(vp.includes(w.term), `panel kosakata ${vp}`);
const st1 = await page.getByTestId("vk-stats").innerText();
assert(/Kosakata Tersimpan\s*1/.test(st1) && /Kanji Tersimpan\s*1/.test(st1) && st1.includes("+1 minggu ini"), `statistik ${st1}`);
await page.screenshot({ path: `${out}/vk-1440.png`, fullPage: true });
pass(2, `panel kosakata (${w.term}) dan kanji 祭 ${ref.strokes}画 dari data asli, statistik mingguan`);

// Filter level: kanji 祭 ikut level perkiraan referensi
const lv = ref.jlpt;
await page.getByRole("radio", { name: `N${lv}` }).click();
await page.waitForSelector("[data-testid=vk-kanji-char]");
const other = lv === 1 ? 2 : 1;
await page.getByRole("radio", { name: `N${other}`, exact: true }).click();
await page.waitForSelector(`text=Belum ada kanji di koleksimu yang cocok dengan N${other}.`);
await page.getByRole("radio", { name: "Semua" }).click();
await page.getByTestId("vk-search").fill("zzzz");
await page.waitForSelector("text=Tidak ada kartu yang cocok.");
await page.getByTestId("vk-search").fill("");
await page.waitForSelector("[data-testid=card-list] li");
pass(3, `filter level N${lv}/N${other} dan pencarian otomatis bekerja`);

await page.getByRole("button", { name: /Lihat Semua/ }).nth(1).click();
await page.waitForFunction(() => document.querySelectorAll("[data-testid=card-list] li").length === 1);
assert((await page.locator("#koleksi").innerText()).includes("Kanji"), "lihat semua kanji");
await page.getByTestId("vk-spaced").click();
await page.waitForSelector("text=Belum ada kartu yang jatuh tempo");
await page.getByTestId("vk-flashcard").click();
await page.waitForSelector("text=Kembali ke daftar");
assert(await page.locator("[data-scene=omatsuri]").count() === 1, "sesi flashcard tetap bertema");
await page.screenshot({ path: `${out}/vk-flashcard-1440.png` });
pass(4, "Lihat Semua memfilter koleksi, Spaced Repetition jujur saat belum jatuh tempo, Flashcard membuka sesi");

const m = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "id-ID", storageState: await ctx.storageState() });
const mp = await m.newPage();
await mp.goto(`${B}/cards`);
await mp.waitForSelector("[data-testid=vk-kanji-char]");
const sw = await mp.evaluate(() => document.documentElement.scrollWidth);
assert(sw <= 390, `tidak overflow horizontal: ${sw}`);
await mp.screenshot({ path: `${out}/vk-390.png`, fullPage: true });
pass(5, "mobile 390px tanpa overflow horizontal");

assert(errors.length === 0, `error konsol: ${errors.join(" | ")}`);
await browser.close();
console.log("ALL OK");
