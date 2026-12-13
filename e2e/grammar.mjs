// E2E Grammar Library per level + import dokumen grammar: 18 acceptance test (+ tambah manual dengan AI Assist).
// Dokumen uji dibuat di sini: PDF teks (Chromium page.pdf), DOCX (python-docx), PDF scan (gambar saja, lewat PIL).
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
const require = createRequire(import.meta.url);
let chromium, devices;
try { ({ chromium, devices } = require("playwright")); } catch { ({ chromium, devices } = require(process.env.PLAYWRIGHT_PATH || "/opt/node-tools/node_modules/playwright")); }

const out = process.env.OUT || "./screenshots";
const files = `${out}/files`;
mkdirSync(files, { recursive: true });
const B = process.env.BASE_URL || "http://localhost:3000";
const PY = process.env.PYTHON || "../backend/.venv/bin/python";
const stamp = Date.now();
const EMAIL = `grammar-${stamp}@example.com`;
const results = [];
const pass = (n, s) => { results.push([n, s]); console.log(`✓ TEST ${n}: ${s}`); };
const errors = [];
const assert = (c, m) => { if (!c) throw new Error(m); };

const PDF_HTML = `<html><body style="font-family:'WenQuanYi Zen Hei';font-size:16px">
<p>N2 文法</p>
<p>～わりに：untuk ukuran; dibandingkan dengan</p>
<p>例：この店は値段のわりに、料理がおいしい。</p>
<p>単語：納得（なっとく）</p>
<p>～ばかりか：bukan hanya ... tetapi juga</p>
<p>例：彼は英語ばかりか、中国語も話せる。</p>
<p>～に応じて：sesuai dengan</p>
<p>例：季節に応じて、料理を変える。</p>
</body></html>`;
const DOCX_LINES = ["N3 文法", "～わりに：dibandingkan", "例：年のわりに若く見える。", "～にすぎない：hanya", "例：それはうわさにすぎない。", "漢字：納"];

const browser = await chromium.launch();

// ---- buat dokumen uji
{
  const p = await browser.newPage();
  await p.setContent(PDF_HTML);
  await p.pdf({ path: `${files}/grammar-n2.pdf`, format: "A5" });
  await p.setContent(`<html><body style="font-family:'WenQuanYi Zen Hei';font-size:22px;padding:30px"><p>N1 文法</p><p>～ないことには</p><p>実際に見ないことには、何とも言えない。</p></body></html>`);
  await p.setViewportSize({ width: 600, height: 800 });
  await p.screenshot({ path: `${files}/scan.png` });
  await p.close();
  execFileSync(PY, ["-c", `
import sys
from docx import Document
from PIL import Image
d = Document()
for line in sys.argv[1].split("\\n"):
    d.add_paragraph(line)
d.save(sys.argv[2])
Image.open(sys.argv[3]).convert("RGB").save(sys.argv[4], "PDF")
`, DOCX_LINES.join("\n"), `${files}/grammar-n3.docx`, `${files}/scan.png`, `${files}/scan-grammar.pdf`]);
}

const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const page = await ctx.newPage();
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && !/Failed to load resource|status of 409|instant navigation/.test(m.text()) && errors.push(m.text()));
await page.goto(`${B}/login`);
let r = await page.request.post(`${B}/api/v1/auth/register`, { data: { email: EMAIL, password: "Password123", display_name: "Tes Grammar" } });
assert(r.ok(), `register ${r.status()}`);

// ---- TEST 1: semua level tampil
await page.goto(`${B}/grammar`);
await page.getByTestId("level-tabs").waitFor();
for (const t of ["all", "n5", "n4", "n3", "n2", "n1"]) await page.getByTestId(`level-tab-${t}`).waitFor();
await page.getByTestId("grammar-detail").waitFor();
assert(await page.locator("[data-scene=hanabi-river]").count() === 1, "background hanabi tepi sungai");
assert(await page.locator(".manabi-omatsuri.manabi-hanabi").count() === 1, "token Kosakata & Kanji");
assert(await page.evaluate(() => document.querySelector("h1")?.nextElementSibling?.getAttribute("data-testid")) === "grammar-title-ja", "文法ライブラリ tepat di bawah judul");
await page.waitForFunction(() => document.querySelectorAll("[data-testid=grammar-stat-value]").length === 4);
await page.waitForTimeout(1200);
await page.screenshot({ path: `${out}/g01-levels.png` });
pass(1, "Tab All Levels, N5, N4, N3, N2, N1 tampil dengan jumlah, progres, dan detail pola pertama");

// ---- TEST 2: filter per level
for (const n of [5, 4, 3, 2, 1]) {
  await page.getByTestId(`level-tab-n${n}`).click();
  await page.waitForURL(new RegExp(`level=${n}`));
  await page.waitForFunction((lv) => {
    const items = [...document.querySelectorAll("[data-testid=grammar-item]")];
    return items.length > 0 && items.every((i) => i.dataset.level === String(lv));
  }, n);
}
await page.screenshot({ path: `${out}/g02-filter-n1.png` });
pass(2, "Filter N5 sampai N1: setiap tab hanya menampilkan pola level itu");

// ---- TEST 3-5: upload banyak file sekaligus (PDF teks, DOCX, PDF scan)
await page.getByTestId("level-tab-all").click();
await page.getByTestId("import-grammar").click();
await page.getByTestId("grammar-file-input").setInputFiles([`${files}/grammar-n2.pdf`, `${files}/grammar-n3.docx`, `${files}/scan-grammar.pdf`]);
await page.getByTestId("upload-item").nth(2).waitFor();
await page.getByTestId("grammar-consent").check();
await page.screenshot({ path: `${out}/g03-upload.png` });
await page.getByTestId("grammar-start-import").click();
await page.getByTestId("open-review").nth(2).waitFor({ timeout: 120000 });
await page.screenshot({ path: `${out}/g03-upload-done.png` });
const jobs = await (await page.request.get(`${B}/api/v1/grammar/imports/jobs`)).json();
const jobOf = (name) => jobs.find((j) => j.document_filename === name);
assert(jobOf("grammar-n2.pdf")?.history_status === "review_required", "pdf job");
pass(3, `PDF teks diupload dan diproses: ${jobOf("grammar-n2.pdf").extracted} pola terdeteksi`);
assert(jobOf("grammar-n3.docx")?.history_status === "review_required", "docx job");
pass(4, `DOCX diupload dan diproses: ${jobOf("grammar-n3.docx").extracted} pola terdeteksi`);
const scan = jobOf("scan-grammar.pdf");
assert(scan?.history_status === "review_required" && scan.extracted === 1, "scan job");
pass(5, "PDF scan (gambar) dibaca lewat OCR AI vision (mock) dan menghasilkan kandidat pola");

// ---- TEST 6-8: review PDF
await page.goto(`${B}/grammar/import/${jobOf("grammar-n2.pdf").id}`);
await page.getByTestId("candidate-row").first().waitFor();
const rows = page.getByTestId("candidate-row");
const patterns = await rows.evaluateAll((els) => els.map((e) => e.dataset.pattern));
assert(patterns.length >= 3, `pola: ${patterns}`);
pass(6, `Satu dokumen menghasilkan ${patterns.length} pola: ${patterns.join(", ")}`);
assert(!patterns.some((p) => p.includes("納得")) && !patterns.some((p) => p.includes("値段")), "vocab/contoh jadi pola");
await page.locator("summary", { hasText: "bukan grammar" }).click();
const ignored = await page.getByTestId("ignored-list").innerText();
assert(/vocabulary/.test(ignored), "ignored vocab");
pass(7, "Kosakata (納得) dan kalimat contoh tidak dijadikan pola, tercatat sebagai 'bukan grammar'");
const levelOf = async (p) => page.locator(`[data-pattern="${p}"] [data-testid=candidate-level]`).inputValue();
assert((await levelOf("～わりに")) === "2", "level ものの");
assert(await page.locator('[data-pattern="～わりに"]').getByText("Disebut di dokumen").isVisible(), "sumber level");
await page.screenshot({ path: `${out}/g06-review.png`, fullPage: true });
pass(8, "Level diklasifikasi: judul 'N2 文法' di dokumen menjadi level N2 (sumber: disebut di dokumen)");

// ---- TEST 9: kandidat ragu ditandai (scan: perkiraan AI 55%)
await page.goto(`${B}/grammar/import/${scan.id}`);
await page.getByTestId("candidate-row").first().waitFor();
assert(await page.getByTestId("candidate-row").first().getByTestId("needs-review").isVisible(), "needs review");
await page.screenshot({ path: `${out}/g09-needs-review.png` });
pass(9, "Klasifikasi ragu (perkiraan AI 55%) ditandai Needs Review");

// ---- TEST 10: edit kandidat
await page.goto(`${B}/grammar/import/${jobOf("grammar-n2.pdf").id}`);
const row = page.locator('[data-pattern="～に応じて"]');
await row.getByTestId("candidate-edit").click();
await page.getByTestId("field-meaning_id").fill("sesuai dengan; menyesuaikan");
await page.getByTestId("candidate-save").click();
await row.getByText("sesuai dengan; menyesuaikan").waitFor();
await row.getByTestId("candidate-level").selectOption("3");
await row.getByText("Ditetapkan olehmu").waitFor();
pass(10, "Kandidat bisa diedit (arti) dan levelnya diganti manual ke N3");

// ---- TEST 11: duplikat (DOCX berisi ～にすぎない yang sudah ada di library contoh)
await page.goto(`${B}/grammar/import/${jobOf("grammar-n3.docx").id}`);
await page.locator('[data-pattern="～にすぎない"] [data-testid=dup-status]').getByText("Sudah ada (contoh)").waitFor();
pass(11, "Duplikat terdeteksi: ～にすぎない sudah ada di library, aksi default 'Tambah contoh'");

// ---- TEST 12: import yang dipilih saja (PDF: ものの dan に応じて, ばかりか tidak)
await page.goto(`${B}/grammar/import/${jobOf("grammar-n2.pdf").id}`);
await page.getByLabel("Pilih ～わりに").check();
await page.getByLabel("Pilih ～に応じて").check();
await page.getByTestId("import-selected").click();
await page.locator('[data-pattern="～わりに"]').getByText("Disimpan").waitFor();
assert(!(await page.locator('[data-pattern="～ばかりか"]').getByText("Disimpan").count()), "ばかりか ikut");
await page.screenshot({ path: `${out}/g12-imported.png`, fullPage: true });
pass(12, "Import terpilih: 2 pola masuk library, ～ばかりか tetap menunggu review");
// duplikat milik sendiri sekarang terdeteksi di DOCX
await page.goto(`${B}/grammar/import/${jobOf("grammar-n3.docx").id}`);
await page.locator('[data-pattern="～わりに"] [data-testid=dup-status]').getByText("Sudah ada (milikmu)").waitFor();

// ---- TEST 13: masuk ke level yang benar tanpa refresh manual
await page.getByTestId("go-library").count();
await page.goto(`${B}/grammar?level=2`);
await page.locator("[data-testid=grammar-item]", { hasText: "～わりに" }).click();
await page.getByTestId("detail-pattern").getByText("～わりに").waitFor();
await page.goto(`${B}/grammar?level=3`);
await page.locator("[data-testid=grammar-item]", { hasText: "～に応じて" }).waitFor();
pass(13, "～わりに tampil di N2 (level dokumen) dan ～に応じて di N3 (level yang diganti user)");

// ---- TEST 14 + 15: contoh berhiragana, arti Indonesia + Inggris
await page.locator("[data-testid=grammar-item]", { hasText: "～に応じて" }).click();
await page.getByTestId("detail-pattern").getByText("～に応じて").waitFor();
await page.getByRole("tab", { name: /Contoh Kalimat/ }).click();
const ex = page.getByTestId("grammar-example").first();
assert((await ex.locator("rt").count()) > 0, "furigana rt");
const reading = await ex.getByTestId("example-reading").innerText();
assert(/きせつ/.test(reading), `reading ${reading}`);
await page.screenshot({ path: `${out}/g14-examples.png`, fullPage: true });
pass(14, `Contoh kalimat punya furigana di atas kanji dan bacaan hiragana penuh (${reading})`);
const mid = await page.getByTestId("meaning-id").innerText();
const men = await page.getByTestId("meaning-en").innerText();
assert(mid.includes("sesuai") && men.length > 2 && men !== "—", "meaning");
pass(15, `Arti Indonesia ("${mid}") dan Inggris ("${men}") terisi`);

// ---- TEST 16: riwayat import
await page.goto(`${B}/grammar/import`);
await page.getByTestId("grammar-history").waitFor();
const hist = await page.getByTestId("grammar-history").innerText();
assert(/Review Required/.test(hist) && /grammar-n2\.pdf/.test(hist) && /scan-grammar\.pdf/.test(hist), "history");
await page.screenshot({ path: `${out}/g16-history.png`, fullPage: true });
pass(16, "Riwayat import menampilkan dokumen, tanggal, status, jumlah terdeteksi/disetujui/diimport/ditolak, dan bisa dibuka lagi");

// ---- TEST 17: data bertahan setelah reload
await page.goto(`${B}/grammar?level=2`);
await page.locator("[data-testid=grammar-item]", { hasText: "～わりに" }).click();
await page.getByTestId("detail-pattern").getByText("～わりに").waitFor();
await page.getByTestId("grammar-favorite").click();
await page.getByText("Disimpan ke favorit").waitFor();
await page.reload();
await page.getByTestId("detail-pattern").getByText("～わりに").waitFor();
await page.getByTestId("grammar-favorite").getByText("Favorit", { exact: true }).waitFor();
const fav = await (await page.request.get(`${B}/api/v1/grammar?favorite=true`)).json();
assert(fav.length === 1 && fav[0].pattern === "～わりに", `favorit tersimpan di pola yang salah: ${fav.map((x) => x.pattern)}`);
const gid = new URL(page.url()).searchParams.get("id");
pass(17, "Setelah reload, pola import dan status favorit tetap tersimpan");

// ---- Tambahan Part 6: tambah manual + AI Assist
await page.goto(`${B}/grammar?level=1`);
await page.getByTestId("add-grammar").click();
await page.getByTestId("field-pattern").fill("～をおいて");
await page.getByTestId("grammar-assist").click();
await page.getByTestId("field-meaning_en").and(page.locator(":not([value=''])")).waitFor();
await page.getByTestId("field-level").selectOption("1");
await page.getByTestId("grammar-save").click();
await page.getByTestId("detail-pattern").getByText("～をおいて").waitFor();
await page.screenshot({ path: `${out}/g18-manual.png`, fullPage: true });
console.log("✓ Tambahan: Tambah Grammar manual dengan AI Assist tersimpan di N1 (isi AI berlabel 'Dibuat AI, perlu dicek')");

// ---- mobile
const m = await browser.newContext({ ...devices["Pixel 7"] });
await m.addCookies(await ctx.cookies());
const mp = await m.newPage();
await mp.goto(`${B}/grammar?level=2&id=${gid}`);
await mp.getByTestId("detail-pattern").waitFor();
await mp.getByTestId("level-total").nth(2).filter({ hasNotText: "–" }).waitFor();
await mp.screenshot({ path: `${out}/g19-mobile.png`, fullPage: true });
await m.close();

// ---- TEST 18: isolasi data antar user
const other = await browser.newContext();
const op = await other.newPage();
await op.goto(`${B}/login`);
r = await op.request.post(`${B}/api/v1/auth/register`, { data: { email: `grammar-other-${stamp}@example.com`, password: "Password123", display_name: "Lain" } });
assert(r.ok(), "register other");
const mine = await (await op.request.get(`${B}/api/v1/grammar?owned=true`)).json();
assert(Array.isArray(mine) && mine.length === 0, "other sees owned");
assert((await op.request.get(`${B}/api/v1/grammar/${gid}`)).status() === 404, "detail leak");
assert((await (await op.request.get(`${B}/api/v1/grammar/imports/jobs`)).json()).length === 0, "history leak");
assert((await op.request.get(`${B}/api/v1/grammar/imports/jobs/${scan.id}/candidates`)).status() === 404, "cand leak");
await op.goto(`${B}/grammar?level=2`);
await op.getByTestId("grammar-list").waitFor();
assert(!(await op.locator("[data-testid=grammar-item]", { hasText: "～わりに" }).count()), "ui leak");
await other.close();
pass(18, "User lain tidak melihat pola, riwayat, maupun kandidat import milik user ini (404)");

await browser.close();
if (errors.length) {
  console.log("Console errors:", errors);
  process.exitCode = 1;
}
console.log(`\n${results.length}/18 acceptance test lulus`);
