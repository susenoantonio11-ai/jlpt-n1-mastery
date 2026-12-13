// E2E AI Tutor tema momiji: backend AI asli (di sini AI_PROVIDER=mock), riwayat dari API, konteks level/topik,
// cari, hapus dengan konfirmasi, responsif, reduced motion.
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
assert((await page.request.post(api("/auth/register"), { data: { email: `tutor-${Date.now()}@example.com`, password: "Password123", display_name: "Tes Tutor" } })).ok(), "register");

await page.goto(`${B}/tutor`);
await page.waitForSelector("text=こんにちは！");
assert(await page.locator("[data-scene=tutor-momiji]").count() === 1, "tema tutor-momiji");
const head = await page.locator("main header").first().innerText();
assert(head.includes("AI Tutor") && head.includes("マナビ　先生"), `judul + subjudul: ${head}`);
assert(await page.locator("text=Belum ada percakapan.").count() === 1, "empty state riwayat");
await page.screenshot({ path: `${out}/tutor-1440.png`, fullPage: true });
pass(1, "tema momiji, judul AI Tutor + マナビ　先生, welcome state, riwayat kosong");

await page.locator("select[aria-label='Level JLPT']").selectOption("3");
await page.getByRole("button", { name: /Kanji/ }).click();
assert((await page.locator("[data-testid=tutor-messages]").innerText()).includes("JLPT N3"), "contoh pertanyaan ikut level");
await page.getByRole("button", { name: /Bagaimana cara mengingat bacaan/ }).click();
await page.waitForURL(/\/tutor\?c=/);
await page.waitForSelector("text=AI Tutor マナビ先生");
const cid = new URL(page.url()).searchParams.get("c");
const d = await (await page.request.get(api(`/ai/tutor/conversations/${cid}`))).json();
assert(d.messages[0].content.startsWith("[Konteks: JLPT N3 · Kanji 漢字]\n"), `konteks ${d.messages[0].content}`);
assert(d.messages[1].role === "assistant" && d.messages[1].content.length > 0, "jawaban AI dari backend");
assert(await page.locator("[data-testid=tutor-messages] span.rounded-full", { hasText: "JLPT N3 · Kanji 漢字" }).count() === 1, "konteks tampil sebagai chip");
// Gelembung user tidak menampilkan prefix mentah (mock AI sengaja menggemakan pesan, jadi hanya cek milik user)
const userBubble = await page.locator("[data-testid=tutor-messages] .bg-\\[\\#c91f35\\]").first().innerText();
assert(!userBubble.includes("[Konteks:"), `prefix tidak tampil mentah: ${userBubble}`);
pass(2, "kartu contoh mengirim ke /ai/tutor/messages, konteks level+topik tersimpan, jawaban dari backend");

// Pesan kedua dengan konteks sama: tanpa prefix lagi
await page.fill("textarea[aria-label='Pesan untuk AI Tutor']", "Beri satu contoh kalimat lagi.");
await page.keyboard.press("Enter");
await page.waitForFunction(() => document.querySelectorAll("[data-testid=tutor-messages] [data-collect-zone], [data-testid=tutor-messages] .whitespace-pre-wrap").length >= 4);
const d2 = await (await page.request.get(api(`/ai/tutor/conversations/${cid}`))).json();
assert(d2.messages.length === 4 && d2.messages[2].content === "Beri satu contoh kalimat lagi.", "pesan lanjutan tanpa prefix");
await page.waitForSelector("[data-testid=tutor-history] li");
const hist = await page.locator("[data-testid=tutor-history]").innerText();
assert(hist.includes("Hari Ini") && hist.includes("Bagaimana cara mengingat") && !hist.includes("[Konteks"), `riwayat ${hist}`);
await page.screenshot({ path: `${out}/tutor-chat-1440.png`, fullPage: true });
pass(3, "Enter mengirim, konteks tidak diulang, riwayat dikelompokkan (Hari Ini) tanpa prefix");

await page.getByRole("button", { name: "Percakapan baru" }).click();
await page.waitForURL((u) => !u.searchParams.get("c"));
await page.waitForSelector("text=こんにちは！");
await page.fill("input[aria-label='Cari percakapan']", "zzz");
await page.waitForSelector("text=Tidak ada percakapan yang cocok.");
await page.fill("input[aria-label='Cari percakapan']", "mengingat");
await page.waitForSelector("[data-testid=tutor-history] li");
pass(4, "percakapan baru dan pencarian riwayat berfungsi");

await page.getByRole("button", { name: "Opsi percakapan" }).first().click();
await page.getByRole("menuitem", { name: /Hapus/ }).click();
await page.getByRole("dialog").getByRole("button", { name: /Hapus/ }).click();
await page.waitForSelector("text=Tidak ada percakapan yang cocok.");
assert((await (await page.request.get(api("/ai/tutor/conversations"))).json()).length === 0, "terhapus di server");
pass(5, "hapus lewat menu + dialog konfirmasi");

for (const [w, h] of [[1024, 800], [390, 844]]) {
  await page.setViewportSize({ width: w, height: h });
  await page.goto(`${B}/tutor`);
  await page.waitForSelector("text=こんにちは！");
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert(over <= 0, `overflow ${over}px di ${w}`);
  await page.screenshot({ path: `${out}/tutor-${w}.png`, fullPage: true });
}
pass(6, "1024 dan 390 tanpa overflow");

const rctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce", storageState: await ctx.storageState() });
const rp = await rctx.newPage();
await rp.goto(`${B}/tutor`);
await rp.waitForSelector("text=こんにちは！");
const anim = await rp.evaluate(() => [...document.querySelectorAll("[data-scene] *")].filter((e) => getComputedStyle(e).animationName !== "none" && getComputedStyle(e).display !== "none").length);
assert(anim === 0, `reduced motion ${anim}`);
const pe = await rp.evaluate(() => getComputedStyle(document.querySelector("[data-scene]")).pointerEvents);
assert(pe === "none", "daun tidak menghalangi klik");
pass(7, "reduced motion 0 animasi, lapisan daun pointer-events none");
assert(errors.length === 0, `console errors: ${errors.join(" | ")}`);
console.log("ALL OK");
await browser.close();
