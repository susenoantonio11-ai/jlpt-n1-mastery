// E2E Phase 3: Document Import (upload, proses dengan AI mock, review, edit, simpan, tolak)
// Jalankan backend dengan AI_PROVIDER=mock STORAGE_BACKEND=local agar tidak memanggil AI sungguhan.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require("playwright")); } catch { ({ chromium } = require(process.env.PLAYWRIGHT_PATH || "/opt/node-tools/node_modules/playwright")); }
import { mkdirSync, writeFileSync } from "node:fs";
const out = process.env.OUT || "./screenshots";
mkdirSync(out, { recursive: true });
const B = process.env.BASE_URL || "http://localhost:3000";
const stamp = Date.now();
const sample = `問題1 次の文の（　　）に入れるのに最もよいものを、1・2・3・4から一つ選びなさい。
1. 彼は忙しい（　　）、毎日ジムに通っている。${stamp}
1. にもかかわらず  2. からには  3. ものの  4. どころか
2. 雨が降ろう（　　）、試合は予定通り行われる。
1. が  2. と  3. に  4. を
正解：2
3. 社長の許可（　　）、この部屋には入れない。
① なしには
② ばかりか
③ のみならず
④ をよそに
【解答】
1-1
`;
const file = `/tmp/latihan-${stamp}.txt`;
writeFileSync(file, sample);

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

await page.goto(`${B}/import`);
await page.waitForSelector("text=Riwayat import");
// Konsep baru: folder dulu, baru upload
await page.getByRole("button", { name: "Folder baru" }).click();
await page.fill("[data-testid=new-folder-name]", `Import ${stamp}`);
await page.getByRole("button", { name: "Buat", exact: true }).click();
await page.waitForFunction(() => document.querySelector("[data-testid=folder-select]")?.value);
await page.setInputFiles("input[type=file]", [file]);
await page.waitForSelector(`text=latihan-${stamp}.txt`);
await page.waitForSelector("text=1 file dipilih");
await page.getByRole("button", { name: "Mulai Import" }).click();
await page.waitForSelector("text=Terupload");
step("pilih file lalu Mulai Import");
await page.screenshot({ path: `${out}/p3-01-upload.png`, fullPage: true });

// satu file: dialog proses terbuka otomatis
await page.waitForSelector("text=Proses dokumen");
const start = page.getByRole("button", { name: "Mulai", exact: true });
if (!(await start.isDisabled())) throw new Error("Mulai harus nonaktif sebelum konfirmasi hak");
await page.getByLabel(/Saya berhak memakai/).check();
if (!(await start.isDisabled())) throw new Error("Mulai harus nonaktif sebelum persetujuan AI");
await page.getByLabel(/Saya setuju isi dokumen/).check();
await page.screenshot({ path: `${out}/p3-02-dialog.png` });
await start.click();
await page.waitForURL(/\/import\/jobs\//);
await page.waitForSelector("text=Menunggu review", { timeout: 30000 });
await page.waitForSelector("text=Belum direview (3)");
step("job selesai: 3 kandidat");
await page.screenshot({ path: `${out}/p3-03-review.png`, fullPage: true });

const cards = page.locator("div[data-slot=card]").filter({ hasText: "Teks asli" });
if ((await cards.count()) !== 3) throw new Error("harus 3 kartu kandidat");
const n1 = cards.filter({ hasText: "No. 1" });
await n1.getByText("Kunci dari dokumen sumber").waitFor();
step("soal 1 kunci dari daftar 【解答】");
const n3 = cards.filter({ hasText: "No. 3" });
await n3.getByText("AI Suggested Answer (Requires Verification)").waitFor();
step("soal 3 ditandai AI Suggested");

// Edit soal 3: pilih kunci 1 dan konfirmasi
await n3.getByRole("button", { name: "Edit" }).click();
await n3.getByLabel("Jadikan pilihan 1 kunci jawaban").check();
await n3.getByLabel(/Saya sudah memeriksa kunci/).check();
await n3.getByRole("button", { name: "Simpan perubahan" }).click();
await n3.getByText("Kunci diverifikasi user").waitFor();
step("edit kandidat + konfirmasi kunci");

await n1.getByRole("button", { name: "Simpan", exact: true }).click();
await page.waitForSelector("text=Belum direview (2)");
step("simpan satu soal");
await page.getByLabel(/Pilih semua/).check();
await page.fill("#tags", "e2e-import");
await page.getByRole("button", { name: /Simpan ke Question Bank \(/ }).click();
await page.waitForSelector("text=Semua kandidat sudah direview.");
await page.waitForSelector("text=Selesai");
step("bulk simpan, job selesai");
await page.click("button:has-text('Disimpan (3)')");
await page.screenshot({ path: `${out}/p3-04-done.png`, fullPage: true });
await page.locator("a:has-text('Buka di Question Bank')").first().click();
await page.waitForURL(/\/questions\/[0-9a-f-]+$/);
await page.waitForSelector("text=Kunci dari dokumen sumber");
step("soal tersimpan terbuka di Question Bank");

await page.goto(`${B}/import`);
await page.waitForSelector(`text=latihan-${stamp}.txt`);
await page.waitForSelector("text=3 soal tersimpan");
step("riwayat import menampilkan 3 soal tersimpan");

if (errors.length) { console.error("console errors:", errors); process.exitCode = 1; }
await browser.close();
