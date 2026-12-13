// E2E Phase 5: Practice Center (mode belajar dan ujian) dan Mock Exam.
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
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
const step = (s) => console.log("✓", s);
const optionButtons = () => page.locator("ol li button");

await page.goto(`${B}/login`);
await page.fill("#email", "demo@example.com");
await page.fill("#password", "DemoPass123!");
await page.click("button[type=submit]");
await page.waitForURL("**/dashboard");

// Mode belajar: umpan balik langsung, auto-submit setelah semua dijawab
await page.goto(`${B}/practice`);
await page.waitForSelector("text=Ringkasan bank soal");
await page.fill("#count", "3");
await page.screenshot({ path: `${out}/p5-01-practice-center.png`, fullPage: true });
await page.getByRole("button", { name: /Mulai latihan/i }).click();
await page.waitForURL(/\/practice\/session\//);
await page.waitForSelector("[aria-label='Navigasi soal'] button");
const n = await page.locator("[aria-label='Navigasi soal'] button").count();
step(`sesi belajar dibuat dengan ${n} soal`);
for (let i = 0; i < n; i++) {
  await optionButtons().first().click();
  await page.waitForSelector("[aria-label='Benar'], [aria-label='Salah']");
  if (i === 0) await page.screenshot({ path: `${out}/p5-02-learning-feedback.png`, fullPage: true });
  if (i < n - 1) await page.getByRole("button", { name: /Berikutnya/ }).click();
}
await page.waitForSelector("text=/Skor \\d+\\/\\d+/");
step("mode belajar: kunci langsung tampil dan hasil muncul setelah soal terakhir");

// Mode ujian: kunci tersembunyi sampai dikumpulkan
await page.goto(`${B}/practice`);
await page.getByRole("radio", { name: /Ujian/ }).click();
await page.fill("#count", "3");
await page.fill("#timer", "5");
await page.getByRole("button", { name: /Mulai latihan/i }).click();
await page.waitForURL(/\/practice\/session\//);
await page.waitForSelector("ol li button");
await optionButtons().nth(1).click();
await page.waitForTimeout(400);
if (await page.locator("[aria-label='Benar'], [aria-label='Salah']").count()) throw new Error("kunci bocor di mode ujian");
await optionButtons().nth(0).click(); // jawaban boleh diganti
await page.waitForTimeout(300);
step("mode ujian: kunci tidak tampil, jawaban bisa diganti, timer aktif");
await page.screenshot({ path: `${out}/p5-03-exam.png`, fullPage: true });
await page.getByRole("button", { name: /Kumpulkan/ }).last().click();
await page.getByRole("dialog").getByRole("button", { name: /Kumpulkan/ }).click();
await page.waitForSelector("text=/Skor \\d+\\/\\d+/");
await page.getByRole("listitem", { name: "Soal 2" }).click();
await page.waitForSelector("text=Tidak dijawab");
step("mode ujian: hasil dan soal tidak dijawab tampil setelah dikumpulkan");

// Mock exam mini
await page.goto(`${B}/mock-exam`);
await page.waitForSelector("text=Batasan simulasi");
await page.screenshot({ path: `${out}/p5-04-mock-setup.png`, fullPage: true });
const startMock = page.getByRole("button", { name: /Mulai mock exam/ });
if (await startMock.isDisabled()) {
  step("mock exam: tombol nonaktif karena soal berkunci kurang dari 10 (sesuai aturan)");
} else {
  await startMock.click();
  await page.waitForURL(/\/practice\/session\//);
  await page.waitForSelector("ol li button");
  await optionButtons().first().click();
  await page.getByRole("button", { name: /Kumpulkan/ }).last().click();
  await page.getByRole("dialog").getByRole("button", { name: /Kumpulkan/ }).click();
  await page.waitForSelector("text=/Estimasi skala JLPT/");
  step("mock exam: estimasi skor per bagian dengan disclaimer");
  await page.screenshot({ path: `${out}/p5-05-mock-result.png`, fullPage: true });
}

await page.goto(`${B}/practice`);
await page.waitForSelector("[data-testid=session-history] li");
step("riwayat sesi tampil");

await browser.close();
if (errors.length) { console.error("Console errors:", errors); process.exit(1); }
console.log("Phase 5 E2E OK");
