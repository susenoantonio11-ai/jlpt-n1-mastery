// E2E Phase 6: Analytics, Study Planner, tautan planner ke Practice Center.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require("playwright")); } catch { ({ chromium } = require(process.env.PLAYWRIGHT_PATH || "/opt/node-tools/node_modules/playwright")); }
import { mkdirSync } from "node:fs";
const out = process.env.OUT || "./screenshots";
mkdirSync(out, { recursive: true });
const B = process.env.BASE_URL || "http://localhost:3000";
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: "id-ID" });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && !/instant navigation/.test(m.text()) && errors.push(m.text()));
const step = (s) => console.log("✓", s);

await page.goto(`${B}/login`);
await page.fill("#email", "demo@example.com");
await page.fill("#password", "DemoPass123!");
await page.click("button[type=submit]");
await page.waitForURL("**/dashboard");

await page.goto(`${B}/analytics`);
await page.waitForSelector("text=Per kategori");
await page.waitForSelector("text=Spaced repetition (SM-2)");
step("analytics 30 hari tampil");
await page.screenshot({ path: `${out}/p6-01-analytics.png`, fullPage: true });
await page.getByRole("button", { name: "90 hari" }).click();
await page.waitForSelector("text=Aktivitas per minggu");
step("rentang 90 hari dipadatkan per minggu");

await page.goto(`${B}/planner?tab=buat`);
for (const d of ["Sab", "Min"]) { // semua hari ikut, jadi hari ini pasti terjadwal
  const b = page.getByRole("group", { name: "Hari belajar" }).getByRole("button", { name: d });
  if ((await b.getAttribute("aria-pressed")) !== "true") await b.click();
}
await page.getByTestId("gen-preview").click();
await page.getByTestId("gen-save").click();
await page.waitForSelector("[data-testid=planner-week]");
await page.waitForSelector("[data-testid=agenda-list]");
step("rencana dibuat dan minggu ini tampil");
await page.screenshot({ path: `${out}/p6-02-planner.png`, fullPage: true });

const markBtn = page.getByRole("button", { name: /Tandai selesai Review SRS/ }).first();
await markBtn.click();
await page.getByRole("button", { name: /Batalkan centang Review SRS/ }).first().waitFor();
step("tugas bisa dicentang manual");

const start = page.getByRole("link", { name: /^Mulai Latihan/ }).first();
if (await start.count()) {
  await start.click();
  await page.waitForURL(/\/practice\?mode=learning&category=/);
  await page.waitForSelector("[aria-pressed=true]");
  step("tombol Mulai membuka Practice Center dengan kategori terpilih");
} else {
  step("hari ini tidak ada tugas latihan kategori (hanya review/mock)");
}

await browser.close();
if (errors.length) { console.error("Console errors:", errors); process.exit(1); }
console.log("Phase 6 E2E OK");
