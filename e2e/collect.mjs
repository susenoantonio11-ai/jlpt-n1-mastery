// E2E koleksi kanji/kosakata terpusat: 9 acceptance test.
// Seleksi teks dibuat lewat Range DOM (sama seperti hasil drag mouse / long-press), toolbar dan modal diklik seperti user.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
let chromium, devices;
try { ({ chromium, devices } = require("playwright")); } catch { ({ chromium, devices } = require(process.env.PLAYWRIGHT_PATH || "/opt/node-tools/node_modules/playwright")); }
import { mkdirSync } from "node:fs";
const out = process.env.OUT || "./screenshots";
mkdirSync(out, { recursive: true });
const B = process.env.BASE_URL || "http://localhost:3000";
const stamp = Date.now();
const EMAIL = `collect-${stamp}@example.com`;
const SENT = "彼は周囲の反対を押し切って、自分の信念を貫いた。";
const PASSAGE = "近年、地方の過疎化が深刻だ。周囲の人々は都市へ移っていく。それでも彼は自分の道を貫く。本を翻訳する仕事も続けている。";

const browser = await chromium.launch();
const results = [];
const pass = (n, s) => { results.push([n, "LULUS", s]); console.log(`✓ TEST ${n}: ${s}`); };
const errors = [];

function watch(page) {
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && !/Failed to load resource|status of 409/.test(m.text()) && errors.push(m.text()));
}

/** Seleksi `needle` di dalam `root` (melewati furigana <rt>), seperti user men-drag teks. */
async function select(page, root, needle, nth = 0) {
  await page.waitForLoadState("networkidle");
  for (let attempt = 0; ; attempt++) {
    try {
      await selectOnce(page, root, needle, nth);
      return;
    } catch (e) {
      // halaman soal memuat furigana setelah tampil dan merender ulang teks, seleksi lama hilang
      if (attempt >= 2) throw e;
    }
  }
}

async function selectOnce(page, root, needle, nth) {
  await page.waitForFunction(([r, n]) => document.querySelector(r)?.textContent.includes(n[0]), [root, needle]);
  await page.evaluate(([r, n, k]) => {
    const el = document.querySelector(r);
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
      acceptNode: (t) => (t.parentElement.closest("rt, rp") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    const nodes = [];
    let full = "";
    for (let t = walker.nextNode(); t; t = walker.nextNode()) { nodes.push([t, full.length]); full += t.data; }
    let idx = -1;
    for (let i = 0; i <= k; i++) idx = full.indexOf(n, idx + 1);
    if (idx < 0) throw new Error(`teks ${n} tidak ditemukan`);
    const at = (pos, end) => {
      for (let i = nodes.length - 1; i >= 0; i--) {
        const [t, off] = nodes[i];
        if (end ? off < pos : off <= pos) return [t, pos - off];
      }
    };
    const range = document.createRange();
    range.setStart(...at(idx, false));
    range.setEnd(...at(idx + n.length, true));
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }, [root, needle, nth]);
  // tunggu toolbar untuk teks ini dan identifikasinya selesai
  await page.waitForFunction((n) => {
    const t = document.querySelector("[data-testid=collect-toolbar]");
    return t && t.dataset.text === n && t.dataset.ready === "true";
  }, needle, { timeout: 8000 }).catch(async (e) => { console.log("DEBUG", await page.evaluate(() => { const t = document.querySelector("[data-testid=collect-toolbar]"); return t ? JSON.stringify(t.dataset) : "no toolbar"; })); throw e; });
}

// ---------------------------------------------------------------- desktop
const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: "id-ID" });
const page = await ctx.newPage();
watch(page);
await page.goto(`${B}/login`);
let r = await page.request.post(`${B}/api/v1/auth/register`, { data: { email: EMAIL, password: "Password123", display_name: "Tes Koleksi" } });
if (!r.ok()) throw new Error(`register ${r.status()} ${await r.text()}`);
await page.request.post(`${B}/api/v1/ai/consent`, { data: { consent: true } });
const opts = [{ text_ja: "しゅうい" }, { text_ja: "しゅうえ" }, { text_ja: "しゅい" }, { text_ja: "すうい" }];
r = await page.request.post(`${B}/api/v1/questions`, { data: { category: "vocabulary", stem_ja: SENT, options: opts, correct_position: 1 } });
const q1 = await r.json();
r = await page.request.post(`${B}/api/v1/questions`, {
  data: { category: "reading", passage_ja: PASSAGE, stem_ja: "筆者の考えに合うものはどれか。", options: opts, correct_position: 2 },
});
const q2 = await r.json();
if (!q1.id || !q2.id) throw new Error("gagal membuat soal");

// TEST 1: 周囲 dari Bank Soal -> Kosakata Library
await page.goto(`${B}/questions/${q1.id}`);
const ZONE = "[data-collect-zone]";
await select(page, ZONE, "周囲");
if ((await page.getAttribute("[data-testid=collect-vocab]", "data-recommended")) !== "true") throw new Error("周囲 harus disarankan ke Kosakata");
await page.screenshot({ path: `${out}/c-01-toolbar.png` });
await page.click("[data-testid=collect-vocab]");
await page.waitForSelector("[data-testid=collect-dialog]");
await page.waitForSelector("[data-testid=collect-ai-label]");
const reading = await page.inputValue("[data-testid=collect-reading]");
const en = await page.inputValue("[data-testid=collect-meaning-en]");
const idm = await page.inputValue("[data-testid=collect-meaning-id]");
const sent = await page.textContent("[data-testid=collect-sentence]");
if (reading !== "しゅうい" || !en.includes("surroundings") || !idm || sent.trim() !== SENT) {
  throw new Error(`isi modal salah: ${reading} | ${en} | ${idm} | ${sent}`);
}
await page.screenshot({ path: `${out}/c-02-modal-vocab.png`, fullPage: true });
await page.click("[data-testid=collect-save]");
await page.waitForSelector("text=周囲 disimpan ke Kosakata Library");
pass(1, `周囲 tersimpan: hiragana ${reading}, arti Indonesia "${idm}", arti Inggris "${en}", kalimat sumber ikut tersimpan`);

// TEST 2: 貫 -> kanji
await select(page, ZONE, "貫");
if ((await page.getAttribute("[data-testid=collect-kanji]", "data-recommended")) !== "true") throw new Error("貫 harus disarankan ke Kanji");
pass(2, "貫 dikenali sebagai kanji tunggal, tombol Kanji disarankan");

// TEST 9: kanji + kana campur (frasa) -> keduanya tersedia, user pilih manual
await select(page, ZONE, "信念を貫いた");
const vocabRec = await page.getAttribute("[data-testid=collect-vocab]", "data-recommended");
const kanjiOn = await page.isEnabled("[data-testid=collect-kanji]");
if (vocabRec !== "true" || !kanjiOn) throw new Error("frasa harus menawarkan Kosakata dan Kanji");
await page.click("[data-testid=collect-vocab]");
await page.waitForSelector("[data-testid=collect-reason]");
const reason9 = await page.textContent("[data-testid=collect-reason]");
await page.click("[data-testid=collect-kind-kanji]");
await page.waitForSelector("[data-testid=collect-kanji-chip-貫]");
await page.click("[data-testid=collect-kanji-chip-貫]");
await page.waitForSelector("[data-testid=collect-dictionary] >> text=KANJIDIC2");
await page.screenshot({ path: `${out}/c-03-phrase-manual-kanji.png`, fullPage: true });
await page.getByRole("button", { name: "Batal" }).last().click();
pass(9, `信念を貫いた dikenali sebagai frasa ("${reason9.slice(0, 70)}..."), user bisa pindah manual ke Kanji dan memilih 貫`);

// TEST 3: 貫く (di bacaan) -> kosakata/verba
await page.goto(`${B}/questions/${q2.id}`);
await select(page, ZONE, "貫く");
if ((await page.getAttribute("[data-testid=collect-vocab]", "data-recommended")) !== "true") throw new Error("貫く harus kosakata");
await page.click("[data-testid=collect-vocab]");
const reason3 = await page.textContent("[data-testid=collect-reason]");
if (!/Verba/.test(reason3)) throw new Error(`貫く harus dikenali sebagai verba: ${reason3}`);
await page.getByRole("button", { name: "Batal" }).last().click();
pass(3, `貫く dikenali sebagai kosakata verba, bukan kanji tunggal ("${reason3.slice(0, 60)}...")`);

// TEST 4: 翻訳 -> kata majemuk ke Kosakata, atau kanji 翻 ke Kanji Library
await select(page, ZONE, "翻訳");
if (!(await page.isEnabled("[data-testid=collect-kanji]"))) throw new Error("翻訳 harus bisa ke Kanji");
await page.click("[data-testid=collect-kanji]");
await page.waitForSelector("[data-testid=collect-kanji-chip-訳]");
await page.click("[data-testid=collect-kanji-chip-翻]");
await page.waitForSelector("[data-testid=collect-dictionary] >> text=18");
await page.waitForSelector("[data-testid=collect-ai-label]");
await page.click("[data-testid=collect-save]");
await page.waitForSelector("text=翻 disimpan ke Kanji Library");
await select(page, ZONE, "翻訳");
await page.click("[data-testid=collect-vocab]");
await page.waitForSelector("[data-testid=collect-ai-label]");
await page.click("[data-testid=collect-save]");
await page.waitForSelector("text=翻訳 disimpan ke Kosakata Library");
pass(4, "翻訳 tersimpan utuh ke Kosakata Library dan kanji 翻 tersimpan terpisah ke Kanji Library");

// TEST 5 + 6: 周囲 lagi dari bacaan -> duplikat, tambah konteks
await select(page, ZONE, "周囲");
await page.click("[data-testid=collect-vocab]");
await page.waitForSelector("[data-testid=collect-duplicate] >> text=Item ini sudah ada di library kamu.");
await page.screenshot({ path: `${out}/c-04-duplicate.png`, fullPage: true });
await page.click("[data-testid=dup-add-context]");
await page.waitForSelector("text=Konteks baru ditambahkan ke 周囲");
pass(5, "周囲 terdeteksi sudah ada, user memilih Tambah konteks sumber, tidak ada kartu ganda");

// TEST 8 + 6: muncul di library tanpa refresh, tetap ada setelah reload, konteks bacaan tersimpan
await page.goto(`${B}/library/vocabulary?tab=my`);
await page.waitForSelector("[data-testid=word-row] >> text=周囲");
await page.goto(`${B}/library/vocabulary?word=${encodeURIComponent("周囲")}`);
await page.reload();
await page.waitForSelector("[data-testid=collection-contexts] li >> nth=1");
const ctxText = await page.textContent("[data-testid=collection-contexts]");
if (!ctxText.includes("周囲の人々は都市へ移っていく。") || !ctxText.includes("Bacaan (Dokkai)") || !ctxText.includes(q2.code) || !ctxText.includes(SENT)) {
  throw new Error(`konteks salah: ${ctxText}`);
}
const cards = await (await page.request.get(`${B}/api/v1/cards?kind=vocabulary&q=${encodeURIComponent("周囲")}`)).json();
if (cards.total !== 1) throw new Error(`harus 1 kartu 周囲, ada ${cards.total}`);
await page.screenshot({ path: `${out}/c-05-vocab-library-contexts.png`, fullPage: true });
pass(6, `kalimat asli dari bacaan dan sumbernya (Bacaan (Dokkai) · ${q2.code}) tersimpan`);

// Live update tanpa refresh: simpan dari Kanji detail lalu cek grid Kanji Library
await page.goto(`${B}/library/kanji`);
await page.waitForSelector("[data-testid=recent-collected] >> text=翻");
await page.selectOption("[data-testid=kanji-status-filter]", "new");
await page.waitForSelector(`[data-testid=kanji-grid] a[href$='${encodeURIComponent("翻")}']`);
await page.goto(`${B}/library/kanji/${encodeURIComponent("翻")}`);
await page.waitForSelector("[data-testid=collection-panel]");
await page.selectOption("[data-testid=collection-status]", "learning");
await page.waitForTimeout(500);
await page.reload();
await page.waitForSelector("[data-testid=collection-panel]");
if ((await page.inputValue("[data-testid=collection-status]")) !== "learning") throw new Error("status tidak tersimpan");
await page.screenshot({ path: `${out}/c-06-kanji-detail-collection.png`, fullPage: true });
// entri baru muncul di halaman library yang sedang terbuka (tanpa refresh)
await page.goto(`${B}/library/vocabulary?tab=my&view=found`);
await page.waitForSelector("[data-testid=vocab-list]");
await page.evaluate(() => {
  const z = document.createElement("p");
  z.setAttribute("data-collect-zone", "");
  z.setAttribute("data-collect-module", "other");
  z.textContent = "経済の停滞が続く。";
  document.querySelector("[data-testid=vocab-list]").before(z);
});
await select(page, "p[data-collect-zone]", "停滞");
await page.click("[data-testid=collect-vocab]");
await page.waitForSelector("[data-testid=collect-ai-label]");
await page.click("[data-testid=collect-save]");
await page.waitForSelector("[data-testid=vocab-list] >> text=停滞");
await page.reload();
await page.waitForSelector("[data-testid=vocab-list] >> text=停滞");
pass(8, "entri baru langsung muncul di library yang sedang terbuka (tanpa refresh) dan tetap ada setelah reload");
await ctx.close();

// ---------------------------------------------------------------- mobile
const m = await browser.newContext({ ...devices["Pixel 7"], locale: "id-ID" });
const mp = await m.newPage();
watch(mp);
await mp.goto(`${B}/login`);
await mp.fill("#email", EMAIL);
await mp.fill("#password", "Password123");
await mp.click("button[type=submit]");
await mp.waitForURL("**/dashboard");
await mp.goto(`${B}/questions/${q1.id}`);
await select(mp, ZONE, "信念");
const box = await mp.locator("[data-testid=collect-toolbar]").boundingBox();
const vp = mp.viewportSize();
const selBox = await mp.evaluate(() => window.getSelection().getRangeAt(0).getBoundingClientRect().bottom);
if (!box || box.x < 0 || box.x + box.width > vp.width || box.y < selBox) throw new Error(`toolbar HP di luar layar atau menutupi seleksi: ${JSON.stringify(box)}`);
await mp.screenshot({ path: `${out}/c-07-mobile-toolbar.png` });
await mp.tap("[data-testid=collect-vocab]");
await mp.waitForSelector("[data-testid=collect-ai-label]");
await mp.locator("[data-testid=collect-save]").scrollIntoViewIfNeeded();
await mp.screenshot({ path: `${out}/c-08-mobile-modal.png` });
await mp.tap("[data-testid=collect-save]");
await mp.waitForSelector("text=信念 disimpan ke Kosakata Library");
pass(7, `di HP (Pixel 7, ${vp.width}px) toolbar muncul di bawah seleksi dalam layar, tombol bisa di-tap, modal bisa disimpan`);
await m.close();
await browser.close();

if (errors.length) { console.error("Error console:", errors); process.exit(1); }
results.sort((a, b) => a[0] - b[0]);
console.log("\nRINGKASAN");
for (const [n, s, d] of results) console.log(`TEST ${n}: ${s} - ${d}`);
