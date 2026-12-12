// E2E Phase 4: furigana otomatis, penjelasan AI (mock), AI Assistant di builder, AI Tutor, Grammar Library.
// Jalankan backend dengan AI_PROVIDER=mock.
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

await page.goto(`${B}/login`);
await page.fill("#email", "demo@example.com");
await page.fill("#password", "DemoPass123!");
await page.click("button[type=submit]");
await page.waitForURL("**/dashboard");

// Buat soal sendiri lewat builder + AI Assistant
await page.goto(`${B}/questions/new`);
const stem = `会議の結果を（　　）、彼は黙って部屋を出て行った。${Date.now()}`;
await page.fill("#stem", stem);
const opts = ["よそに", "もとに", "めぐって", "限りに"];
for (let i = 0; i < 4; i++) await page.fill(`input[aria-label="Pilihan ${i + 1}"]`, opts[i]);
await page.getByRole("button", { name: /Analisis dengan AI/ }).click();
await page.waitForSelector("text=AI Suggested Answer (Requires Verification)");
step("AI Assistant memberi saran");
await page.screenshot({ path: `${out}/p4-01-assistant.png`, fullPage: true });
const applyButtons = page.getByRole("button", { name: "Terapkan" });
await applyButtons.nth(0).click(); // kategori dll
await page.getByRole("button", { name: "Terapkan" }).nth(1).click(); // bacaan
await page.waitForFunction(() => document.querySelector("#reading")?.value?.length > 5);
step("saran bacaan diterapkan ke form");
await page.click("button[type=submit]");
await page.waitForURL(/\/questions\/[0-9a-f-]+$/);
step("soal tersimpan");

// Furigana otomatis
await page.waitForSelector("ruby rt");
step("furigana analisis morfologi tampil: " + (await page.locator("ruby rt").first().textContent()));
await page.getByRole("button", { name: /Jelaskan dengan AI/ }).click();
await page.waitForSelector("text=Pembahasan tiap pilihan");
await page.waitForSelector("text=Soal belum punya kunci");
step("penjelasan AI tampil, ditandai saran karena belum ada kunci");
await page.screenshot({ path: `${out}/p4-02-enrich.png`, fullPage: true });

// AI Tutor dari soal
await page.getByRole("link", { name: /Tanya AI Tutor/ }).click();
await page.waitForURL(/\/tutor\?question=/);
await page.waitForSelector("text=Membahas soal");
await page.fill("textarea[aria-label='Pesan untuk AI Tutor']", "Kenapa jawabannya よそに?");
await page.keyboard.press("Enter");
await page.waitForSelector("text=[MOCK] Kamu bertanya");
await page.waitForURL(/\/tutor\?c=/);
step("AI Tutor menjawab dan percakapan tersimpan");
await page.screenshot({ path: `${out}/p4-03-tutor.png`, fullPage: true });

// Grammar Library
await page.goto(`${B}/grammar`);
await page.getByTestId("grammar-item").first().waitFor();
const cards = await page.getByTestId("grammar-item").count();
step(`grammar library: ${cards} pola`);
await page.getByTestId("grammar-item").first().click();
await page.getByTestId("grammar-detail").waitFor();
await page.getByText("2. Pola Bentuk").click();
await page.screenshot({ path: `${out}/p4-04-grammar.png`, fullPage: true });
step("detail grammar terbuka");

if (errors.length) { console.error("console errors:", errors); process.exitCode = 1; }
await browser.close();
