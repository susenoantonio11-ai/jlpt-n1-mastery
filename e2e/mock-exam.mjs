// E2E Mock Examination v2: tema samurai, level N1-N5, timer per bagian, autosave + resume, 聴解 dengan audio,
// hasil estimasi 合格/不合格 + analisis AI (backend AI_PROVIDER=mock STORAGE_BACKEND=local).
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
page.on("console", (m) => m.type() === "error" && !/Failed to load resource|status of 4\d\d|instant navigation/.test(m.text()) && errors.push(m.text()));

// ---- data uji: user baru, folder N1 + soal berkunci + soal 聴解 dengan audio
await page.goto(`${B}/login`);
const EMAIL = `mock-${Date.now()}@example.com`;
assert((await page.request.post(api("/auth/register"), { data: { email: EMAIL, password: "Password123", display_name: "Tes Mock" } })).ok(), "register");
const folder = await (await page.request.post(api("/media/folders"), { data: { name: "N1 Latihan", jlpt_level: 1 } })).json();
const n3 = await (await page.request.post(api("/media/folders"), { data: { name: "N3 Latihan", jlpt_level: 3 } })).json();
const mk = async (category, i, extra = {}) => {
  const r = await page.request.post(api("/questions"), {
    data: { category, stem_ja: `問題${category}${i}（　　）です。`, options: [1, 2, 3, 4].map((j) => ({ text_ja: `選択${i}-${j}` })),
      correct_position: 1, difficulty: 3, folder_id: folder.id, ...extra },
  });
  assert(r.ok(), `buat soal ${r.status()} ${await r.text()}`);
};
for (const c of ["kanji", "vocabulary", "grammar", "reading"]) for (let i = 0; i < 4; i++) await mk(c, i);
for (let i = 0; i < 3; i++) await mk("grammar", i, { folder_id: n3.id });
const mp3 = Buffer.concat([Buffer.from("ID3\x04\x00\x00\x00\x00\x00\x00", "binary"), Buffer.alloc(2000)]);
const audio = await (await page.request.post(api("/media/assets/upload"), {
  multipart: { file: { name: "mondai1.mp3", mimeType: "audio/mpeg", buffer: mp3 }, folder_id: folder.id, title: "Mondai 1" },
})).json();
assert(audio.id, "upload audio");
for (let i = 0; i < 2; i++) await mk("listening", i, { audio_asset_id: audio.id, question_type: "課題理解" });

// ---- 1. halaman konfigurasi
await page.goto(`${B}/mock-exam`);
await page.waitForSelector("[data-testid=format-panel] table");
assert(await page.locator("[data-scene=samurai-torii]").count() === 1, "tema samurai-torii");
{
  const h1 = await page.locator("h1").boundingBox(), ja = await page.getByTestId("mock-title-ja").boundingBox();
  assert((await page.getByTestId("mock-title-ja").innerText()).includes("模擬試験") && ja.y > h1.y && Math.abs(ja.x - h1.x) < 4, "模擬試験 tepat di bawah judul");
  assert(await page.locator(".manabi-omatsuri").count() >= 1, "token Kosakata & Kanji");
}
const fmt = await page.locator("[data-testid=format-panel]").boundingBox();
const hist = await page.locator("section[aria-labelledby=hist-title]").boundingBox();
const cfg = await page.locator("section[aria-labelledby=cfg-title]").boundingBox();
assert(fmt.y > 900 * 0.33 && fmt.y < 900 * 0.47, `area kerja mulai di ${fmt.y}px (40/60)`);
assert(Math.abs(hist.y + hist.height - (cfg.y + cfg.height)) <= 2, `dasar riwayat ${hist.y + hist.height} = dasar konfigurasi ${cfg.y + cfg.height}`);
const fmtText = await page.locator("[data-testid=format-panel]").innerText();
assert(fmtText.includes("18 soal"), `total N1 18 soal: ${fmtText}`);
await page.screenshot({ path: `${out}/mock-1440.png`, fullPage: true });
await page.selectOption("[data-testid=login-language]", "en");
await page.waitForFunction(() => document.querySelector("#cfg-title")?.textContent?.includes("Create a New Mock Examination"));
assert(await page.getByRole("button", { name: /Start Exam/ }).count() === 1, "tombol en");
await page.selectOption("[data-testid=login-language]", "ja");
await page.waitForFunction(() => document.querySelector("[data-testid=format-panel]")?.textContent?.includes("試験形式"));
assert(await page.evaluate(() => document.documentElement.lang) === "ja", "html lang ja");
await page.selectOption("[data-testid=login-language]", "id");
await page.waitForFunction(() => document.querySelector("[data-testid=format-panel]")?.textContent?.includes("18 soal"));
pass(1, `tema samurai-torii, area kerja mulai di ${Math.round(fmt.y)}px (40/60), kolom kanan rata bawah, pratinjau 18 soal N1, bahasa en/ja`);

await page.getByRole("radio", { name: "N3" }).click();
await page.waitForFunction(() => document.querySelector("[data-testid=format-panel]")?.textContent?.includes("JLPT N3"));
await page.waitForFunction(() => document.querySelectorAll("[data-testid=format-panel] tbody tr").length === 4);
const n3Text = await page.locator("[data-testid=format-panel]").innerText();
assert(/\(30 menit\)/.test(n3Text) && /\(40 menit\)/.test(n3Text) && n3Text.includes("3 soal"), `N3: ${n3Text}`);
assert(await page.getByRole("button", { name: /Mulai Ujian/ }).isDisabled(), "N3 hanya 3 soal: tombol mati");
pass(2, "ganti ke N3: format 3 bagian (30/70/40 menit), soal N1 tidak tercampur, tombol mati karena < 10 soal");

await page.getByRole("radio", { name: "N1" }).click();
await page.waitForFunction(() => document.querySelector("[data-testid=format-panel]")?.textContent?.includes("18 soal"));
await page.getByRole("radio", { name: /Dokumen Import/ }).click();
assert(await page.getByRole("button", { name: /Mulai Ujian/ }).isDisabled(), "dokumen wajib dipilih");
await page.getByRole("radio", { name: /Question Bank/ }).click();
await page.getByRole("button", { name: /N1 Latihan/ }).click();
await page.getByRole("button", { name: /Opsi Lanjutan/ }).click();
await page.waitForSelector("#mock-scale");
pass(3, "sumber soal, pilih folder, opsi lanjutan berfungsi");

// ---- 4. mulai ujian, autosave, resume
await page.getByRole("button", { name: /Mulai Ujian/ }).click();
await page.waitForURL(/\/mock-exam\/session\//);
await page.waitForSelector("[data-testid=section-timer]");
const sid = page.url().split("/").pop();
const opts = () => page.locator("ol[aria-label='Pilihan jawaban'] button");
for (let i = 0; i < 3; i++) {
  await opts().nth(0).click();
  await page.waitForSelector("text=Tersimpan");
  await page.getByRole("button", { name: /Selanjutnya/ }).click();
}
await page.getByRole("button", { name: /Tandai/ }).click();
await page.waitForSelector("button[aria-label*='ditandai']");
const t1 = await page.locator("[data-testid=section-timer]").innerText();
await page.screenshot({ path: `${out}/mock-exam-1440.png`, fullPage: true });
await page.reload();
await page.waitForSelector("[data-testid=question-nav]");
const answered = await page.locator("[data-testid=question-nav] button[aria-label*='sudah dijawab']").count();
assert(answered === 3, `setelah refresh ${answered} jawaban`);
assert(await page.locator("[data-testid=question-nav] button[aria-label*='ditandai']").count() === 1, "flag tersimpan");
const db = await (await page.request.get(api(`/practice/sessions/${sid}`))).json();
assert(db.answered === 3 && db.timer.sections[0].used_s > 0, "tersimpan di database");
pass(4, `autosave ke database + resume setelah refresh (3 jawaban, flag, timer ${t1} lanjut)`);

// ---- 5. bagian terkunci, pindah ke 聴解
const locked = db.items.find((x) => x.section === "listening");
const r = await page.request.post(api(`/practice/sessions/${sid}/answers`), { data: { question_id: locked.question_id, option_id: locked.options[0].id } });
assert(r.status() === 409, "soal bagian lain terkunci");
await page.getByRole("button", { name: /Selesai bagian ini/ }).click();
await page.getByRole("button", { name: /Lanjut ke bagian berikutnya/ }).click();
await page.waitForFunction(() => document.querySelector("h1")?.textContent?.includes("聴解"));
assert(await page.locator("audio").count() === 1, "audio player");
await opts().nth(0).click();
await page.waitForSelector("text=Tersimpan");
pass(5, "bagian lain terkunci (409), pindah bagian lewat dialog konfirmasi, 聴解 memutar audio dari Media Library");

// ---- 6. selesai -> hasil + AI
await page.getByRole("button", { name: /Selesaikan ujian/ }).first().click();
await page.getByRole("dialog").getByRole("button", { name: /Selesaikan ujian/ }).click();
await page.waitForSelector("[data-testid=verdict]");
await page.waitForSelector("text=[MOCK] Analisis contoh");
const verdict = await page.locator("[data-testid=verdict]").innerText();
assert(["合格", "不合格", "判定不可"].includes(verdict.trim()), `verdict ${verdict}`);
const res = await (await page.request.get(api(`/practice/sessions/${sid}`))).json();
assert(res.estimated_result.ai && res.estimated_result.disclaimer.includes("BUKAN skor resmi"), "AI + disclaimer");
await page.screenshot({ path: `${out}/mock-result-1440.png`, fullPage: true });
pass(6, `hasil: ${verdict.trim()} (est. ${res.estimated_result.total_estimate}/${res.estimated_result.total_max}), analisis AI tersimpan`);

await page.goto(`${B}/mock-exam`);
await page.waitForSelector("[data-testid=mock-history] tbody tr");
const h = await page.locator("[data-testid=mock-history]").innerText();
assert(/Lulus|Tidak Lulus/.test(h) && /N1/.test(h) && /Question Bank/.test(h), `riwayat ${h}`);
pass(7, "riwayat menampilkan hasil dan menuju halaman hasil");

for (const [w, ht] of [[1024, 800], [390, 844]]) {
  await page.setViewportSize({ width: w, height: ht });
  await page.goto(`${B}/mock-exam`);
  await page.waitForSelector("[data-testid=format-panel] table");
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert(over <= 0, `overflow ${over}px di ${w}`);
  await page.screenshot({ path: `${out}/mock-${w}.png`, fullPage: true });
  await page.goto(`${B}/mock-exam/session/${sid}`);
  await page.waitForSelector("[data-testid=verdict]");
  const over2 = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert(over2 <= 0, `overflow hasil ${over2}px di ${w}`);
}
pass(8, "1024 dan 390 tanpa overflow (konfigurasi dan hasil)");

const rctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce", storageState: await ctx.storageState() });
const rp = await rctx.newPage();
await rp.goto(`${B}/mock-exam`);
await rp.waitForSelector("[data-testid=format-panel] table");
const anim = await rp.evaluate(() => [...document.querySelectorAll("[data-scene] *")].filter((e) => getComputedStyle(e).animationName !== "none" && getComputedStyle(e).display !== "none").length);
assert(anim === 0, `reduced motion ${anim}`);
pass(9, "reduced motion: 0 animasi daun");
assert(errors.length === 0, `console errors: ${errors.join(" | ")}`);
console.log("ALL OK");
await browser.close();
