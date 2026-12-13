// E2E Question Bank berbasis folder (tema festival Kyoto). Data dibuat lewat API untuk user baru.
// EMAIL bisa diisi lewat env untuk memakai user yang sudah ada (mis. untuk screenshot ulang).
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require("playwright")); } catch { ({ chromium } = require(process.env.PLAYWRIGHT_PATH || "/opt/node-tools/node_modules/playwright")); }

const out = process.env.OUT || "./screenshots";
mkdirSync(out, { recursive: true });
const B = process.env.BASE_URL || "http://localhost:3000";
const EMAIL = process.env.EMAIL || `qb-${Date.now()}@example.com`;
const SEED = !process.env.EMAIL;
const assert = (c, m) => { if (!c) throw new Error(m); };
const pass = (n, s) => console.log(`✓ TEST ${n}: ${s}`);
const errors = [];

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "id-ID" });
const page = await ctx.newPage();
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && !/Failed to load resource|status of 409|instant navigation/.test(m.text()) && errors.push(m.text()));
const api = (p) => `${B}/api/v1${p}`;

await page.goto(`${B}/login`);
if (SEED) {
  const r = await page.request.post(api("/auth/register"), { data: { email: EMAIL, password: "Password123", display_name: "Tes QB" } });
  assert(r.ok(), `register ${r.status()}`);
} else {
  const r = await page.request.post(api("/auth/login"), { data: { email: EMAIL, password: "Password123" } });
  assert(r.ok(), `login ${r.status()}`);
}

const q = (category, folder_id, i, extra = {}) => ({
  category, folder_id, question_type: category === "kanji" ? "kanji_reading" : null,
  prompt_ja: "最もよいものを選びなさい。", stem_ja: `${category} の問題 ${i}`,
  options: [{ text_ja: "一" }, { text_ja: "二" }, { text_ja: "三" }, { text_ja: "四" }],
  correct_position: 1, difficulty: 3, tags: [], ...extra,
});

let ids = {};
if (SEED) {
  const mk = async (name, jlpt_level) => (await (await page.request.post(api("/media/folders"), { data: { name, jlpt_level } })).json()).id;
  ids.f2015 = await mk("2015", 1);
  ids.f2014 = await mk("N1 2014/7", 1);
  ids.mock = await mk("N1 Mock Test", 1);
  ids.n2 = await mk("N2 2018", 2);
  ids.empty = await mk("Folder kosong", null);
  const plan = [[ids.f2015, { kanji: 4, vocabulary: 5, grammar: 6, reading: 3, listening: 4 }], [ids.f2014, { kanji: 3, grammar: 5, listening: 2 }],
    [ids.mock, { kanji: 6, vocabulary: 6, grammar: 9, reading: 7, listening: 8 }], [ids.n2, { grammar: 4, reading: 2 }]];
  for (const [fid, counts] of plan)
    for (const [cat, n] of Object.entries(counts))
      for (let i = 0; i < n; i++) {
        const r = await page.request.post(api("/questions"), { data: q(cat, fid, i) });
        assert(r.ok(), `create ${r.status()} ${await r.text()}`);
      }
  // soal tanpa folder dan tanpa kunci jawaban
  await page.request.post(api("/questions"), { data: q("grammar", null, 99, { correct_position: null }) });
  console.log("EMAIL", EMAIL);
}

const summary = await (await page.request.get(api("/questions/bank-summary"))).json();

// TEST 1: halaman folder, statistik dari data asli
await page.goto(`${B}/questions`);
await page.waitForSelector("text=Daftar Folder");
await page.waitForSelector("h1:has-text('Question Bank')");
const statText = await page.locator("section[aria-label=Ringkasan]").innerText();
assert(statText.includes(summary.total_questions.toLocaleString("id-ID")), "total soal tampil");
assert(await page.locator("[data-scene=fuji-koi]").count() === 1, "tema fuji-koi aktif");
{
  const h1 = await page.locator("h1").boundingBox(), ja = await page.getByTestId("qb-title-ja").boundingBox();
  assert((await page.getByTestId("qb-title-ja").innerText()).includes("問題バンク") && ja.y > h1.y && Math.abs(ja.x - h1.x) < 4, "問題バンク tepat di bawah judul");
  assert(await page.locator(".manabi-omatsuri").count() >= 1, "token Kosakata & Kanji");
  // Animasi hanya daun momiji (tanpa ikan atau riak air)
  assert((await page.locator("[data-scene=fuji-koi] .momiji-leaf").count()) > 0, "daun momiji ada");
}
pass(1, `folder page + stats, 問題バンク di bawah judul, token Kosakata & Kanji (${summary.total_folders} folder, ${summary.total_questions} soal)`);

// TEST 2: buka folder -> 4 kategori, Moji-goi gabungan kanji+kosakata
const mock = summary.folders.find((f) => f.name === "N1 Mock Test");
await page.getByRole("button", { name: /N1 Mock Test/ }).first().click();
await page.waitForSelector("[aria-label='Detail folder N1 Mock Test']");
const rows = page.locator("[aria-label='Detail folder N1 Mock Test'] li a");
assert(await rows.count() >= 4, "4 kategori");
const moji = mock.sections.find((s) => s.key === "mojigoi").total;
assert((await rows.first().innerText()).includes(`${moji} soal`), "count moji-goi");
await page.screenshot({ path: `${out}/qb-1440.png`, fullPage: true });
pass(2, `detail folder: 4 bagian, Moji-goi ${moji}`);

// TEST 3: klik kategori -> daftar soal terfilter folder + bagian, breadcrumb, sub-filter kanji
await rows.first().click();
await page.waitForURL(/section=mojigoi/);
await page.waitForSelector("nav[aria-label=Breadcrumb]");
await page.waitForSelector(`text=${moji} soal`);
await page.getByRole("button", { name: /Kanji/ }).first().click();
await page.waitForURL(/category=kanji/);
const kanji = mock.category_counts.kanji ?? 0;
await page.waitForSelector(`text=${kanji} soal`);
await page.screenshot({ path: `${out}/qb-list-1440.png`, fullPage: true });
pass(3, `list ${moji} soal, sub-filter kanji ${kanji}`);

// TEST 4: breadcrumb kembali ke folder
await page.locator("nav[aria-label=Breadcrumb] a").nth(1).click();
await page.waitForSelector("[aria-label='Detail folder N1 Mock Test']");
pass(4, "breadcrumb kembali ke folder");

// TEST 5: search + sort + list view + filter level
await page.goto(`${B}/questions`);
await page.waitForSelector("text=Daftar Folder");
await page.fill("input[aria-label='Cari folder']", "2014");
assert(await page.locator("ul >> li").filter({ hasText: "N1 2014/7" }).count() === 1, "search");
assert(await page.locator("ul >> li").filter({ hasText: "N2 2018" }).count() === 0, "search hides");
await page.fill("input[aria-label='Cari folder']", "");
await page.getByRole("button", { name: "Tampilan daftar" }).click();
await page.selectOption("select[aria-label='Urutkan folder']", "count");
await page.getByRole("button", { name: /^Filter/ }).click();
await page.selectOption("#qb-level", "2");
assert(await page.locator("ul >> li").filter({ hasText: "N2 2018" }).count() === 1, "filter N2");
assert(await page.locator("ul >> li").filter({ hasText: "N1 Mock Test" }).count() === 0, "filter N2 hides N1");
pass(5, "search, sort, list view, filter level");

// TEST 6: folder kosong + Belum dikelompokkan
await page.goto(`${B}/questions?folder=${summary.folders.find((f) => f.question_count === 0)?.id}`);
await page.waitForSelector("text=Folder ini belum berisi soal");
await page.goto(`${B}/questions?folder=none&section=bunpou`);
await page.waitForSelector("nav[aria-label=Breadcrumb] >> text=Belum dikelompokkan");
pass(6, "folder kosong + belum dikelompokkan");

// TEST 7: folder baru + hapus folder berisi soal ditolak
await page.goto(`${B}/questions`);
await page.waitForSelector("text=Daftar Folder");
const fname = `Baru ${Date.now() % 100000}`;
await page.getByRole("button", { name: "Folder baru" }).first().click();
await page.fill("#qb-folder-name", fname);
await page.selectOption("#qb-folder-level", "1");
await page.getByRole("button", { name: "Buat folder" }).click();
await page.waitForSelector(`[aria-label='Detail folder ${fname}']`);
await page.getByRole("button", { name: `Menu folder ${fname}` }).click();
await page.getByRole("menuitem", { name: /Hapus folder/ }).click();
await page.getByRole("dialog").getByRole("button", { name: /Hapus folder/ }).click();
await page.waitForSelector(`text=Folder “${fname}” dihapus`);
await page.getByRole("button", { name: "Menu folder N1 Mock Test" }).click();
await page.getByRole("menuitem", { name: /Hapus folder/ }).click();
assert(await page.getByRole("dialog").getByRole("button", { name: /Hapus folder/ }).isDisabled(), "hapus folder berisi soal dikunci");
await page.keyboard.press("Escape");
pass(7, "buat + hapus folder kosong, folder berisi soal tidak bisa dihapus");

// TEST 8: viewport + reduced motion
for (const [w, h] of [[1024, 800], [390, 844]]) {
  await page.setViewportSize({ width: w, height: h });
  await page.goto(`${B}/questions?folder=${mock.id}`);
  await page.waitForSelector("[aria-label='Detail folder N1 Mock Test']");
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert(over <= 0, `overflow ${over}px di ${w}`);
  await page.screenshot({ path: `${out}/qb-${w}.png`, fullPage: true });
}
const leaves = await page.locator("[data-scene=fuji-koi] .momiji-leaf:visible").count().catch(() => -1);
const rctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce", storageState: await ctx.storageState() });
const rp = await rctx.newPage();
await rp.goto(`${B}/questions`);
await rp.waitForSelector("text=Daftar Folder");
const anim = await rp.evaluate(() => [...document.querySelectorAll("[data-scene] *")].filter((e) => getComputedStyle(e).animationName !== "none" && getComputedStyle(e).display !== "none").length);
assert(anim === 0, `reduced motion masih ${anim} animasi`);
pass(8, `1024/390 tanpa overflow, daun mobile ${leaves}, reduced-motion 0 animasi`);

assert(errors.length === 0, `console errors: ${errors.join(" | ")}`);
console.log("ALL OK");
await browser.close();
