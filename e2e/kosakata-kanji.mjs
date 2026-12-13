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

async function selectText(page, root, needle) {
  await page.waitForLoadState("networkidle");
  for (let attempt = 0; ; attempt++) {
    try {
      await page.waitForFunction(([r, n]) => document.querySelector(r)?.textContent.includes(n), [root, needle]);
      await page.evaluate(([r, n]) => {
        const el = document.querySelector(r);
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
          acceptNode: (t) => (t.parentElement.closest("rt, rp") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
        });
        const nodes = []; let full = "";
        for (let t = walker.nextNode(); t; t = walker.nextNode()) { nodes.push([t, full.length]); full += t.data; }
        const idx = full.indexOf(n);
        const at = (pos, end) => { for (let i = nodes.length - 1; i >= 0; i--) { const [t, off] = nodes[i]; if (end ? off < pos : off <= pos) return [t, pos - off]; } };
        const range = document.createRange();
        range.setStart(...at(idx, false)); range.setEnd(...at(idx + n.length, true));
        const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
      }, [root, needle]);
      await page.waitForFunction((n) => { const t = document.querySelector("[data-testid=collect-toolbar]"); return t && t.dataset.text === n && t.dataset.ready === "true"; }, needle, { timeout: 8000 });
      return;
    } catch (e) { if (attempt >= 2) throw e; }
  }
}
const errors = [];
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "id-ID" });
const page = await ctx.newPage();
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && !/Failed to load resource|instant navigation/.test(m.text()) && errors.push(m.text()));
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

// Kelompok: import kelompok kanji N5 dari Kanji Library -> 保存済み, ulang -> 言葉あり
await page.goto(`${B}/cards`);
await page.waitForSelector("[data-testid=vk-groups]");
await page.getByRole("button", { name: "Kanji Library 漢字" }).click();
await page.waitForSelector("[data-testid=vk-group-list] li");
const g1 = await page.locator("[data-testid=vk-group-list] li").first().innerText();
assert(g1.includes("Kanji 1") && g1.includes("N5"), `kelompok kanji ${g1}`);
await page.getByRole("button", { name: "Import Kanji 1 N5" }).click();
await page.waitForSelector("[data-sonner-toast] >> text=保存済み");
await page.waitForFunction(() => /[1-9]\d*\/\d+ di koleksi/.test(document.querySelector("[data-testid=vk-group-list] li")?.innerText || ""));
const after = await page.locator("[data-testid=vk-group-list] li").first().innerText();
const m1 = after.match(/(\d+)\/(\d+) di koleksi/);
assert(m1 && m1[1] === m1[2], `kelompok lengkap setelah import: ${after}`);
await page.getByRole("button", { name: "Import Kanji 1 N5" }).click();
await page.waitForSelector("[data-sonner-toast] >> text=言葉あり");
await page.screenshot({ path: `${out}/vk-groups-1440.png`, fullPage: true });
pass(6, "import kelompok Kanji 1 N5: 保存済み, import ulang: 言葉あり (tanpa duplikat)");

// Favorit dari Question Bank: blok kata -> Favorit -> 保存済み, ulang -> 言葉あり
const SENT = "彼は周囲の反対を押し切って、自分の信念を貫いた。";
const q = await (await page.request.post(api("/questions"), { data: { category: "vocabulary", stem_ja: SENT,
  options: [{ text_ja: "しゅうい" }, { text_ja: "しゅうえ" }, { text_ja: "しゅい" }, { text_ja: "すうい" }], correct_position: 1 } })).json();
await page.goto(`${B}/questions/${q.id}`);
await selectText(page, "[data-collect-zone]", "信念");
await page.getByTestId("collect-favorite").click();
await page.waitForSelector("[data-sonner-toast] >> text=保存済み");
await page.waitForTimeout(600);
await selectText(page, "[data-collect-zone]", "信念");
await page.getByTestId("collect-favorite").click();
await page.waitForSelector("[data-sonner-toast] >> text=言葉あり");
await page.screenshot({ path: `${out}/vk-favorite-exists.png` });
const fav = await (await page.request.get(api("/cards?favorite=true"))).json();
assert(fav.total === 1 && fav.items[0].term === "信念", `favorit ${JSON.stringify(fav.items.map((x) => x.term))}`);
await page.goto(`${B}/cards`);
await page.getByRole("tab", { name: /Favorit \(1\)/ }).click();
await page.waitForSelector("[data-testid=vk-favorites] >> text=信念");
await page.getByRole("button", { name: /Lihat semua Favorit/ }).click();
await page.waitForFunction(() => document.querySelectorAll("[data-testid=card-list] li").length === 1);
pass(7, "Favorit dari Question Bank: 保存済み lalu 言葉あり, muncul di tab Favorit dan filter Koleksi");

// Detail kanji bertema omatsuri
await page.goto(`${B}/cards/kanji/${encodeURIComponent("祭")}`);
await page.waitForSelector("[data-testid=vk-kanji-detail]");
assert(await page.locator("[data-scene=omatsuri]").count() === 1, "detail kanji bertema omatsuri");
const kd = await page.getByTestId("vk-kanji-detail").innerText();
assert(kd.includes("11画") && kd.includes("サイ") && kd.includes("まつ(り)") && kd.includes("さい") && kd.includes("Radikal") && kd.includes("示"), `detail kanji ${kd.slice(0, 400)}`);
assert((await page.getByTestId("vk-kanji-words").innerText()).includes("祭り"), "contoh kosakata JMdict");
await page.getByTestId("vk-bookmark").click();
await page.waitForSelector("[data-testid=vk-bookmark][aria-pressed=true]");
await page.getByTestId("vk-status").selectOption("learning");
await page.waitForSelector("[data-sonner-toast] >> text=Status: Sedang dipelajari");
const kc = (await (await page.request.get(api("/cards?kind=kanji&q=" + encodeURIComponent("祭")))).json()).items.find((c) => c.term === "祭");
assert(kc.bookmarked === true && kc.status === "learning", `bookmark/status tersimpan ${JSON.stringify(kc)}`);
await page.getByRole("button", { name: /Buat dengan AI/ }).click();
await page.waitForSelector("[data-testid=vk-kanji-sentences] >> text=AI, perlu dicek");
await page.screenshot({ path: `${out}/vk-kanji-detail-1440.png`, fullPage: true });
pass(9, "detail kanji 祭: 11画, onyomi/kunyomi/hiragana, radikal 示, kosakata JMdict, bookmark + status tersimpan, contoh AI berlabel");

// Urutan coretan (KanjiVG): animasi, kontrol, latihan menulis
await page.getByTestId("vk-stroke-section").scrollIntoViewIfNeeded();
await page.waitForFunction(() => /Coretan \d+ \/ 11/.test(document.querySelector("[data-testid=vk-stroke-counter]")?.textContent || ""));
await page.waitForFunction(() => document.querySelector("[data-testid=vk-stroke-counter]")?.textContent.includes("11 / 11"), null, { timeout: 25000 });
assert((await page.getByTestId("vk-stroke-section").innerText()).includes("KanjiVG"), "atribusi KanjiVG");
await page.getByTestId("vk-stroke-replay").click();
await page.getByTestId("vk-stroke-play").click(); // jeda
await page.waitForFunction(() => document.querySelector("[data-testid=vk-stroke-play]")?.textContent.includes("Putar"));
const c0 = await page.getByTestId("vk-stroke-counter").innerText();
const n0 = Number(c0.match(/Coretan (\d+)/)[1]);
assert(n0 < 11, `ulang mereset animasi ${c0}`);
await page.getByTestId("vk-stroke-prev").click();
const nPrev = Number((await page.getByTestId("vk-stroke-counter").innerText()).match(/Coretan (\d+)/)[1]);
await page.getByTestId("vk-stroke-next").click();
await page.getByTestId("vk-stroke-next").click();
const n1 = Number((await page.getByTestId("vk-stroke-counter").innerText()).match(/Coretan (\d+)/)[1]);
assert(n1 === nPrev + 2, `langkah per coretan ${nPrev} -> ${n1}`);
await page.getByTestId("vk-stroke-speed-0.25").click();
assert(await page.getByTestId("vk-stroke-speed-0.25").getAttribute("aria-pressed") === "true", "mode lambat");
await page.screenshot({ path: `${out}/vk-stroke-1440.png`, clip: await page.getByTestId("vk-stroke-section").boundingBox() });
// Latihan: coretan 1 benar, coretan 2 dibalik -> arah terbalik
await page.getByTestId("vk-stroke-mode-practice").click();
await page.waitForSelector("[data-testid=vk-practice-svg]");
async function drawStroke(i, reverse) {
  const pts = await page.evaluate(([i, reverse]) => {
    const svg = document.querySelector("[data-testid=vk-practice-svg]");
    const path = svg.querySelectorAll("path")[i];
    const r = svg.getBoundingClientRect(); const L = path.getTotalLength();
    const out = [];
    for (let k = 0; k <= 12; k++) { const p = path.getPointAtLength((L * k) / 12); out.push([r.left + (p.x / 109) * r.width, r.top + (p.y / 109) * r.height]); }
    return reverse ? out.reverse() : out;
  }, [i, reverse]);
  await page.mouse.move(...pts[0]); await page.mouse.down();
  for (const p of pts.slice(1)) await page.mouse.move(...p, { steps: 2 });
  await page.mouse.up();
}
await drawStroke(0, false);
await page.waitForSelector("[data-testid=vk-practice-counter] >> text=coretan ke-2 dari 11");
await drawStroke(1, true);
await page.waitForSelector("[data-testid=vk-practice-feedback] >> text=Arahnya terbalik");
assert((await page.getByTestId("vk-practice-mistakes").innerText()).includes("1"), "kesalahan dihitung");
await page.screenshot({ path: `${out}/vk-stroke-practice-1440.png`, clip: await page.getByTestId("vk-stroke-section").boundingBox() });
// Data yang jumlah coretannya tidak cocok dengan KANJIDIC2 tidak dianimasikan otomatis
await page.goto(`${B}/cards/kanji/${encodeURIComponent("辻")}`);
await page.getByTestId("vk-stroke-section").scrollIntoViewIfNeeded();
await page.waitForSelector("[data-testid=vk-stroke-unverified]");
assert(await page.locator("[data-testid=vk-stroke-svg]").count() === 0, "tidak ada animasi untuk data tak tervalidasi");
pass(11, "urutan coretan 祭 11 coretan: autoplay, jeda, ulang, langkah, lambat, latihan benar/arah terbalik, 辻 tidak tervalidasi");

// Detail kosakata dari panel
await page.goto(`${B}/cards`);
await page.getByTestId("vk-vocab-link").click();
await page.waitForSelector("[data-testid=vk-word-detail]");
const wd = await page.getByTestId("vk-word-detail").innerText();
assert(wd.includes("Romaji") && wd.includes("Meaning (EN)") && wd.includes("Kategori"), `detail kata ${wd.slice(0, 300)}`);
await page.getByTestId("vk-bookmark").click();
await page.waitForSelector("[data-testid=vk-bookmark][aria-pressed=true]");
await page.getByTestId("vk-status").selectOption("mastered");
await page.waitForSelector("[data-sonner-toast] >> text=Status: Dikuasai");
const wid = new URL(page.url()).pathname.split("/").pop();
const wj = await (await page.request.get(api(`/vocab/my/${wid}`))).json();
assert(wj.bookmarked === true && wj.status === "mastered", "bookmark/status kata tersimpan");
await page.screenshot({ path: `${out}/vk-word-detail-1440.png`, fullPage: true });
pass(10, "detail kosakata dari panel: romaji, arti EN, kategori, bookmark + status tersimpan");

// Hafalan: jadwal SM-2 terpisah kosakata/kanji, statistik, riwayat
const vBefore = await (await page.request.get(api("/cards/srs-stats?kind=vocabulary"))).json();
await page.goto(`${B}/cards`);
await page.getByTestId("vk-study-link").click();
await page.waitForSelector("[data-testid=vk-study-stats]");
await page.getByTestId("vk-study-tab-kanji").click();
await page.waitForURL(/kind=kanji/);
await page.waitForFunction(() => document.querySelector("[data-testid=vk-study-tab-kanji]")?.getAttribute("aria-selected") === "true");
await page.waitForSelector("[data-testid=vk-study-weak] a");
const kBefore = await (await page.request.get(api("/cards/srs-stats?kind=kanji"))).json();
await page.getByTestId("vk-study-all").click();
await page.waitForSelector("[data-testid=flashcard]");
for (let i = 0; i < 2; i++) {
  assert((await page.getByTestId("flashcard").innerText()).includes("Kanji"), "flashcard kanji saja");
  await page.getByTestId("flip").click();
  await page.waitForSelector("[data-testid=flashcard-detail]");
  await page.keyboard.press("3");
  await page.waitForFunction((n) => document.body.innerText.includes(`${n} dari`), i + 1);
}
await page.getByRole("button", { name: "Kembali ke daftar" }).click();
await page.waitForSelector("[data-testid=vk-study-recent]");
const kAfter = await (await page.request.get(api("/cards/srs-stats?kind=kanji"))).json();
const vAfter = await (await page.request.get(api("/cards/srs-stats?kind=vocabulary"))).json();
assert(kAfter.reviewed_today === kBefore.reviewed_today + 2 && kAfter.new === kBefore.new - 2, `kanji direview ${JSON.stringify([kBefore.reviewed_today, kAfter.reviewed_today])}`);
assert(vAfter.reviewed_today === vBefore.reviewed_today && vAfter.new === vBefore.new, "jadwal kosakata tidak ikut berubah");
const hist = await (await page.request.get(api("/cards/history?days=30"))).json();
assert(hist.total >= 2 && hist.days.at(-1).kanji >= 2, `riwayat ${JSON.stringify(hist.days.at(-1))}`);
assert((await page.getByTestId("vk-study-forecast").innerText()).includes("Hari ini"), "perkiraan 7 hari");
await page.screenshot({ path: `${out}/vk-study-1440.png`, fullPage: true });
pass(12, "hafalan: tab kanji, flashcard kanji saja, 2 review tercatat di riwayat, jadwal kosakata tidak berubah");

const m = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "id-ID", storageState: await ctx.storageState() });
const mp = await m.newPage();
await mp.goto(`${B}/cards/kanji/${encodeURIComponent("祭")}`);
await mp.waitForSelector("[data-testid=vk-kanji-detail]");
assert(await mp.evaluate(() => document.documentElement.scrollWidth) <= 390, "detail kanji mobile tanpa overflow");
await mp.screenshot({ path: `${out}/vk-kanji-detail-390.png`, fullPage: true });
await mp.goto(`${B}/cards/study?kind=kanji`);
await mp.waitForSelector("[data-testid=vk-study-history]");
assert(await mp.evaluate(() => document.documentElement.scrollWidth) <= 390, "hafalan mobile tanpa overflow");
await mp.screenshot({ path: `${out}/vk-study-390.png`, fullPage: true });
await mp.goto(`${B}/cards`);
await mp.waitForSelector("[data-testid=vk-kanji-char]");
const sw = await mp.evaluate(() => document.documentElement.scrollWidth);
assert(sw <= 390, `tidak overflow horizontal: ${sw}`);
await mp.screenshot({ path: `${out}/vk-390.png`, fullPage: true });
pass(8, "mobile 390px tanpa overflow horizontal");

assert(errors.length === 0, `error konsol: ${errors.join(" | ")}`);
await browser.close();
console.log("ALL OK");
