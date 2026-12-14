// E2E Study Planner tema Oshogatsu: kosong -> draf jadwal (tidak tersimpan) -> simpan -> agenda, centang,
// kalender hari/minggu/bulan, ekspor .ics, ubah preferensi menggeser jam sesi, status Google jujur, tampilan HP.
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
const require = createRequire(import.meta.url);
let chromium, devices;
try { ({ chromium, devices } = require("playwright")); } catch { ({ chromium, devices } = require(process.env.PLAYWRIGHT_PATH || "/opt/node-tools/node_modules/playwright")); }

const out = process.env.OUT || "./screenshots";
mkdirSync(out, { recursive: true });
const B = process.env.BASE_URL || "http://localhost:3000";
const EMAIL = `planner-${Date.now()}@example.com`;
const errors = [];
let n = 0;
const pass = (s) => console.log(`✓ TEST ${++n}: ${s}`);
const assert = (c, m) => { if (!c) throw new Error(m); };

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
const page = await ctx.newPage();
page.on("console", (m) => m.type() === "error" && !/Failed to load resource|instant navigation/.test(m.text()) && errors.push(m.text()));
await page.goto(`${B}/login`);
const r = await page.request.post(`${B}/api/v1/auth/register`, { data: { email: EMAIL, password: "Password123", display_name: "Tes Planner" } });
assert(r.ok(), `register ${r.status()}`);

await page.goto(`${B}/planner`);
await page.getByTestId("empty-create").waitFor();
assert((await page.getByTestId("planner-title-ja").innerText()).includes("学習プランナー"), "judul JP");
assert(await page.locator('[data-scene="hatsumode-night"]').count() === 1, "tema hatsumode-night");
const tabsTop = await page.getByRole("tablist").evaluate((e) => e.getBoundingClientRect().top / window.innerHeight);
assert(tabsTop > 0.33 && tabsTop < 0.5, `workspace mulai di ${(tabsTop * 100).toFixed(1)}%`);
const stats = await page.getByTestId("planner-stat-value").allInnerTexts();
assert(stats.length === 4 && stats[1] === "0" && stats[2] === "0", `statistik awal nyata ${stats}`);
pass("halaman kosong: hero JP, tema Hatsumode, 40/60, 4 statistik bawah dari data nyata (0)");
await page.screenshot({ path: `${out}/sp-01-empty-1440.png` });

await page.getByTestId("empty-create").click();
await page.waitForURL(/tab=buat/);
await page.getByLabel("Target JLPT").selectOption("3");
for (const d of ["Sab", "Min"]) {
  const b = page.getByRole("group", { name: "Hari belajar" }).getByRole("button", { name: d });
  if ((await b.getAttribute("aria-pressed")) !== "true") await b.click();
}
await page.getByLabel("Jam mulai").fill("07:30");
await page.getByLabel("Durasi sesi (menit)").selectOption("30");
await page.getByLabel("Jeda (menit)").selectOption("5");
await page.getByTestId("gen-preview").click();
await page.getByTestId("gen-draft").waitFor();
const draftText = await page.getByTestId("gen-draft").innerText();
assert(draftText.includes("Menuju JLPT N3") && draftText.includes("07:30–08:00"), "draf berisi jam");
const before = await page.request.get(`${B}/api/v1/planner`);
assert((await before.json()).plan === null, "draf tidak tersimpan");
pass("draf jadwal berbasis aturan tampil dengan jam sesi dan belum tersimpan");
await page.screenshot({ path: `${out}/sp-02-draft-1440.png`, fullPage: true });

await page.getByTestId("gen-save").click();
await page.getByTestId("planner-target").waitFor();
assert((await page.getByTestId("planner-target").innerText()).includes("JLPT N3"), "target N3");
assert(await page.getByTestId("agenda-list").first().locator("li").count() >= 2, "agenda hari ini");
pass("rencana disimpan, Beranda menampilkan target dan agenda hari ini");
await page.screenshot({ path: `${out}/sp-03-beranda-1440.png` });
await page.screenshot({ path: `${out}/sp-03b-beranda-full.png`, fullPage: true });

const mark = page.getByRole("button", { name: /Tandai selesai Review SRS/ }).first();
await mark.click();
await page.getByRole("button", { name: /Batalkan centang Review SRS/ }).first().waitFor();
await page.waitForFunction(() => document.querySelectorAll("[data-testid=planner-stat-value]")[1]?.textContent === "1");
pass("centang sesi memperbarui statistik Sesi Selesai");

await page.getByTestId("tab-kalender").click();
await page.getByTestId("planner-week").waitFor();
await page.getByRole("radio", { name: "Bulan" }).click();
await page.getByTestId("planner-month").waitFor();
await page.screenshot({ path: `${out}/sp-04-month-1440.png` });
await page.getByRole("radio", { name: "Hari" }).click();
await page.getByTestId("agenda-list").waitFor();
await page.getByRole("radio", { name: "Minggu" }).click();
await page.getByRole("button", { name: "Berikutnya" }).click();
await page.getByTestId("planner-week").waitFor();
pass("kalender hari, minggu, bulan dan navigasi berjalan");
await page.screenshot({ path: `${out}/sp-05-week-1440.png` });

await page.getByTestId("tab-integrasi").click();
const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("ics-download-integrasi").click()]);
const ics = await (await dl.createReadStream()).toArray().then((c) => Buffer.concat(c).toString());
assert(ics.startsWith("BEGIN:VCALENDAR") && ics.includes("BEGIN:VEVENT") && ics.includes("TRIGGER:-PT15M"), "isi ics");
assert(await page.getByRole("button", { name: /Hubungkan Google/ }).isDisabled(), "Google tidak dipalsukan");
pass("ekspor .ics berhasil diunduh dan status Google jujur (belum terhubung, tombol nonaktif)");
await page.screenshot({ path: `${out}/sp-06-integrasi-1440.png`, fullPage: true });

await page.getByTestId("tab-pengaturan").click();
await page.getByLabel("Jam mulai").fill("20:00");
await page.getByTestId("settings-save").click();
await page.getByText("Preferensi disimpan").waitFor();
const pl = await (await page.request.get(`${B}/api/v1/planner`)).json();
assert(pl.today_items[0].start_at.slice(11, 16) === "20:00", "jam bergeser");
pass("ubah jam mulai menggeser semua sesi");

await page.getByTestId("tab-progress").click();
await page.getByTestId("progress-by-kind").waitFor();
await page.getByTestId("tab-rencana").click();
await page.getByTestId("plan-list").waitFor();
pass("tab Progress dan Rencana Belajar tampil");
await page.screenshot({ path: `${out}/sp-07-rencana-1440.png` });

const m = await browser.newContext({ ...devices["iPhone 13"], storageState: await ctx.storageState() });
const mp = await m.newPage();
await mp.goto(`${B}/planner`);
await mp.getByTestId("planner-target").waitFor();
const overflow = await mp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
assert(overflow <= 1, `overflow HP ${overflow}`);
pass("tampilan HP tanpa scroll horizontal");
await mp.screenshot({ path: `${out}/sp-08-mobile.png` });
await mp.screenshot({ path: `${out}/sp-08b-mobile-full.png`, fullPage: true });

// Pemilih bahasa id/en/ja (kerangka halaman)
await page.goto(`${B}/planner`);
await page.getByTestId("tab-beranda").waitFor();
await page.selectOption("#login-language", "en");
await page.getByRole("tab", { name: "Calendar Integration" }).waitFor();
assert((await page.getByTestId("planner-stats").innerText()).includes("Study Streak"), "statistik en");
await page.selectOption("#login-language", "ja");
await page.getByRole("tab", { name: "カレンダー連携" }).waitFor();
await page.selectOption("#login-language", "id");
await page.getByRole("tab", { name: "Integrasi Kalender" }).waitFor();
pass("pemilih bahasa id/en/ja");

await browser.close();
if (errors.length) { console.error("Console errors:", errors); process.exit(1); }
console.log(`Study Planner E2E OK (${n} test)`);
