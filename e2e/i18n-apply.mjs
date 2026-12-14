// E2E: pemilih bahasa benar-benar mengganti teks UI (sidebar, dashboard, settings, judul halaman) untuk id/en/ja.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const BASE = process.env.BASE ?? "http://localhost:3000";
const OUT = process.env.OUT ?? "/tmp";
const SHOTS = process.env.SHOTS === "1";
const results = [];
const check = (name, ok, extra = "") => { results.push({ name, ok }); console.log(`${ok ? "PASS" : "FAIL"} ${name} ${extra}`); };

const EXPECT = {
  en: { nav: ["Dashboard", "Vocabulary & Kanji", "Study Planner", "Settings"], dash: ["Weekly activity", "Performance by category"], settings: "Settings",
    heads: { "/cards": "Vocabulary & Kanji", "/questions": "Question Bank", "/media": "Media Library", "/grammar": "Grammar Library", "/library/kanji": "Kanji Library", "/library/vocabulary": "Master Kotoba" } },
  ja: { nav: ["ダッシュボード", "語彙と漢字", "学習プランナー", "設定"], dash: ["週間アクティビティ"], settings: "設定",
    heads: { "/cards": "語彙と漢字", "/questions": "問題バンク", "/media": "メディアライブラリ", "/grammar": "文法ライブラリ", "/library/kanji": "漢字ライブラリ", "/library/vocabulary": "マスター語彙" } },
  id: { nav: ["Dashboard", "Kosakata & Kanji", "Settings"], dash: ["Aktivitas mingguan"], settings: "Settings",
    heads: { "/cards": "Kosakata & Kanji", "/questions": "Question Bank" } },
};
// Kata UI Indonesia yang tidak boleh muncul lagi di en/ja (konten data seperti arti kata tidak dicek).
const ID_WORDS = ["Belum", "Gagal", "Semua", "Cari", "Tambah", "Simpan", "Hapus", "Pilih", "Tampilkan", "Sebelumnya", "Berikutnya", "Memuat", "soal", "Kosakata", "dikuasai", "Dikuasai", "Mulai", "Latihan", "terbaru", "Urutkan"];
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const p = await ctx.newPage();
const errors = [];
p.on("pageerror", (e) => !String(e).includes("instant navigation") && errors.push(String(e)));
await p.goto(`${BASE}/login`);
await p.fill("input[type=email]", "demo@example.com");
await p.fill("input[type=password]", "DemoPass123!");
await p.click("button[type=submit]");
await p.waitForURL(/dashboard/, { timeout: 30000 });

for (const loc of ["en", "ja", "id"]) {
  const E = EXPECT[loc];
  await p.goto(`${BASE}/dashboard`);
  await p.waitForLoadState("networkidle");
  await p.waitForTimeout(800);
  await p.selectOption("#login-language", loc);
  await p.waitForFunction((l) => document.documentElement.lang === l, loc, { timeout: 5000 }).catch(() => {});
  check(`${loc}: <html lang> ikut berganti`, (await p.getAttribute("html", "lang")) === loc);
  const navText = await p.locator("nav").first().innerText();
  for (const s of E.nav) check(`${loc}: sidebar memuat "${s}"`, navText.includes(s));
  await p.waitForSelector("main h2, main [data-slot=card-title]", { timeout: 20000 }).catch(() => {});
  await p.waitForTimeout(1500);
  const main = await p.locator("main").innerText();
  for (const s of E.dash) check(`${loc}: dashboard memuat "${s}"`, main.includes(s));
  if (SHOTS) await p.screenshot({ path: `${OUT}/i18n-dashboard-${loc}.png` });
  await p.goto(`${BASE}/settings`);
  await p.waitForTimeout(1200);
  check(`${loc}: settings berjudul "${E.settings}"`, (await p.locator("main").innerText()).includes(E.settings));
  for (const [route, head] of Object.entries(E.heads)) {
    await p.goto(`${BASE}${route}`);
    await p.waitForLoadState("networkidle");
    const h = p.locator("main h1").first();
    await h.waitFor({ timeout: 20000 }).catch(() => {});
    const txt = (await h.innerText().catch(() => "")).trim();
    check(`${loc}: ${route} judul "${head}"`, txt.includes(head), `got "${txt}"`);
    if (loc !== "id") {
      await p.waitForTimeout(1500);
      const body = await p.locator("main").innerText();
      const leaks = ID_WORDS.filter((w) => new RegExp(`\\b${w}\\b`).test(body));
      check(`${loc}: ${route} isi tanpa teks Indonesia UI`, leaks.length === 0, leaks.join(", "));
    }
    if (SHOTS && loc !== "id") await p.screenshot({ path: `${OUT}/i18n-${route.replaceAll("/", "_")}-${loc}.png` });
  }
}
check("tanpa error halaman", errors.length === 0, errors.slice(0, 3).join(" | "));
await browser.close();
const fail = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - fail}/${results.length} passed`);
process.exit(fail ? 1 : 0);
