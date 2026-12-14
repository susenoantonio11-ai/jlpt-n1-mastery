// E2E AI Transcription & Topic Segmentation (Media Library).
// Upload audio + video, antrekan transkripsi dari UI, proses dengan worker palsu (alur worker asli:
// FFmpeg + Silero VAD + chunk + segmentasi topik, tetapi ASR/embedding diganti naskah karena model
// Whisper butuh unduhan dari Hugging Face), lalu cek tab Transkrip/Topik, edit, gabung/pisah, ekspor, i18n.
// Butuh: AUDIO_FILE, VIDEO_FILE, SCRIPT_FILE (naskah "id|kalimat" per baris), backend + frontend lokal.
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import { spawn } from "node:child_process";
import path from "node:path";
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require("playwright")); } catch { ({ chromium } = require(process.env.PLAYWRIGHT_PATH || "/opt/node-tools/node_modules/playwright")); }

const out = process.env.OUT || "./screenshots";
mkdirSync(out, { recursive: true });
const B = process.env.BASE_URL || "http://localhost:3000";
const AUDIO = process.env.AUDIO_FILE || "/tmp/tts/kuliah-campuran.mp3";
const VIDEO = process.env.VIDEO_FILE || "/tmp/tts/kuliah-video.mp4";
const SCRIPT = process.env.SCRIPT_FILE || "/tmp/tts/script.txt";
const PY = process.env.PYTHON || "python3";
const BACKEND = path.resolve(process.env.BACKEND_DIR || "../backend");
const EMAIL = `trx-${Date.now()}@example.com`;
const assert = (c, m) => { if (!c) throw new Error(m); };
const pass = (n, s) => console.log(`✓ TEST ${n}: ${s}`);
const errors = [];

function runWorker() {
  return new Promise((resolve, reject) => {
    const p = spawn(PY, ["-m", "scripts.e2e_fake_worker", "--script", SCRIPT, "--once", "--timeout", "60"],
      { cwd: BACKEND, env: { ...process.env, STORAGE_BACKEND: "local" } });
    let log = "";
    p.stdout.on("data", (d) => (log += d));
    p.stderr.on("data", (d) => (log += d));
    p.on("close", (code) => (code === 0 ? resolve(log) : reject(new Error(`worker exit ${code}\n${log}`))));
  });
}

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "id-ID" });
const page = await ctx.newPage();
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && !/Failed to load resource|status of 4\d\d|instant navigation|play\(\)|NotSupportedError|NotAllowedError/.test(m.text()) && errors.push(m.text()));

await page.goto(`${B}/login`);
const r = await page.request.post(`${B}/api/v1/auth/register`, { data: { email: EMAIL, password: "Password123", display_name: "Tes Transkrip" } });
assert(r.ok(), `register ${r.status()}`);

await page.goto(`${B}/media`);
await page.waitForSelector("button:has-text('Upload'):not([disabled])");
await page.getByTestId("media-file-input").setInputFiles([AUDIO, VIDEO]);
await page.waitForFunction(() => document.querySelectorAll("[data-testid=asset-list] li").length === 2, null, { timeout: 60000 });
const tabText = async (name) => (await page.getByRole("tab", { name: new RegExp(`^${name}`) }).first().textContent()).trim();
assert((await tabText("Video")).endsWith("1") && (await tabText("Audio")).endsWith("1"), "tab Video dan Audio masing-masing 1");
pass(1, "upload audio MP3 dan video MP4 ke Media Library, tab Video menghitung dari data asli");

// buka audio
await page.getByRole("tab", { name: /^Audio/ }).click();
await page.locator("[data-testid=asset-list] li button").first().click();
await page.waitForSelector("[data-testid=transcription-panel] [data-testid=audio-player] audio");
await page.waitForSelector("[data-testid=trx-settings]");
assert(await page.locator("[data-testid=live-transcript]").count() === 1, "fitur transkrip lama (Gemini) tetap ada di tab Media");
assert(await page.getByTestId("trx-tab-transcript").count() === 1 && await page.getByTestId("trx-tab-topics").count() === 1, "tab Transkrip dan Topik ada");
await page.getByTestId("trx-tab-transcript").click();
await page.waitForSelector("[data-testid=trx-transcript-empty]");
await page.getByTestId("trx-tab-media").click();
await page.selectOption("#trx-language", "auto");
await page.selectOption("#trx-model", "small");
await page.getByTestId("trx-start").click();
await page.waitForSelector("[data-testid=trx-status][data-status=queued]");
pass(2, "pengaturan (bahasa otomatis, model small, segmentasi topik) dan job masuk antrean");

const log = await runWorker();
assert(/processed/.test(log), "worker memproses job");
await page.waitForSelector("[data-testid=trx-status][data-status=completed]", { timeout: 20000 });
const statusText = await page.getByTestId("trx-status").textContent();
assert(statusText.includes("100%") && /Campuran|Bahasa Indonesia/.test(statusText), `status selesai: ${statusText}`);
await page.screenshot({ path: `${out}/trx-media-1440.png` });
pass(3, "worker (FFmpeg + Silero VAD + chunk + segmentasi) selesai, progress 100% dan bahasa terdeteksi tampil");

// transkrip
await page.getByTestId("trx-tab-transcript").click();
await page.waitForSelector("[data-testid=trx-transcript] li[data-segment-id]");
const segCount = await page.locator("[data-testid=trx-transcript] li[data-segment-id]").count();
assert(segCount === 11, `11 segmen sesuai naskah, dapat ${segCount}`);
const stamps = await page.locator("[data-testid=trx-transcript] li[data-segment-id] > button").allTextContents();
const secs = stamps.map((s) => s.split(":").reduce((a, b) => a * 60 + Number(b), 0));
assert(secs.every((v, i) => i === 0 || v >= secs[i - 1]), `timestamp urut: ${stamps}`);
await page.getByTestId("trx-search").fill("kanji");
await page.waitForFunction(() => document.querySelectorAll("[data-testid=trx-transcript] li[data-segment-id]").length === 3);
assert(await page.locator("[data-testid=trx-transcript] mark").count() === 3, "hasil pencarian disorot");
await page.getByTestId("trx-search").fill("");
const target = secs[4];
await page.locator("[data-testid=trx-transcript] li[data-segment-id] > button").nth(4).click();
await page.waitForTimeout(600);
const cur = await page.evaluate(() => document.querySelector("[data-testid=transcription-panel] audio").currentTime);
assert(Math.abs(cur - target) < 1.5, `klik timestamp memindahkan audio ke ${target}, dapat ${cur}`);
assert(await page.locator("[data-testid=trx-transcript] li[data-active]").count() === 1, "segmen aktif disorot");
assert(await page.getByText("kurang yakin").count() >= 1, "segmen dengan confidence rendah ditandai");
const row = page.locator("[data-testid=trx-transcript] li[data-segment-id]").first();
await row.hover();
await row.getByRole("button", { name: "Edit teks" }).click();
await row.locator("textarea").fill("Hari ini kita belajar partikel wa dan ga (diperbaiki).");
await row.getByRole("button", { name: "Simpan" }).click();
await page.waitForSelector("text=(diperbaiki)");
assert(await row.getByText("diedit").count() === 1, "badge diedit muncul");
await page.screenshot({ path: `${out}/trx-transcript-1440.png` });
pass(4, "Transcript Viewer: 11 segmen urut, cari + sorot, klik timestamp memutar posisi, confidence rendah, edit teks");

// topik
await page.getByTestId("trx-tab-topics").click();
await page.waitForSelector("[data-testid=trx-topic]");
const nTopics = await page.getByTestId("trx-topic").count();
assert(nTopics >= 2, `minimal 2 topik, dapat ${nTopics}`);
const detail = await page.getByTestId("trx-topic-detail").textContent();
assert(/partikel/i.test(detail), `topik pertama tentang partikel: ${detail.slice(0, 200)}`);
await page.getByTestId("trx-topic").nth(1).click();
const d2 = await page.getByTestId("trx-topic-detail").textContent();
assert(/天気|雨|雪/.test(d2), `topik kedua tentang cuaca: ${d2.slice(0, 200)}`);
await page.screenshot({ path: `${out}/trx-topics-1440.png` });
// pisah topik kedua di segmen ke-3
const relRow = page.locator("[data-testid=trx-topic-detail] li[data-segment-id]").nth(2);
await relRow.hover();
await relRow.getByRole("button", { name: "Pisah di sini" }).click();
await page.waitForFunction((n) => document.querySelectorAll("[data-testid=trx-topic]").length === n + 1, nTopics);
// gabungkan lagi topik 2 dan 3
const boxes = page.locator("[data-testid=trx-topics] ol li input[type=checkbox]");
await boxes.nth(1).check();
await boxes.nth(2).check();
await page.getByTestId("trx-merge").click();
await page.waitForFunction((n) => document.querySelectorAll("[data-testid=trx-topic]").length === n, nTopics);
// edit judul + ringkasan
await page.getByTestId("trx-topic").first().click();
await page.getByRole("button", { name: "Ubah judul" }).click();
await page.getByLabel("Ubah judul").fill("Partikel wa dan ga");
await page.getByLabel("Ubah ringkasan").fill("Perbedaan partikel wa dan ga.");
await page.getByTestId("trx-topic-detail").getByRole("button", { name: "Simpan" }).click();
await page.waitForSelector("[data-testid=trx-topic-detail] h3:has-text('Partikel wa dan ga')");
pass(5, `Topic Viewer: ${nTopics} topik sesuai isi, pisah lalu gabung, edit judul dan ringkasan`);

// ekspor
const jobId = (await page.locator("[data-testid=trx-export] a").first().getAttribute("href")).split("/")[5];
const ex = async (f) => page.request.get(`${B}/api/v1/media/transcriptions/${jobId}/export?format=${f}`);
const srt = await (await ex("srt")).text();
assert(/^1\n\d\d:\d\d:\d\d,\d{3} --> \d\d:\d\d:\d\d,\d{3}\nHari ini kita belajar partikel wa dan ga \(diperbaiki\)\./.test(srt), `SRT valid: ${srt.slice(0, 120)}`);
assert(srt.trim().split("\n\n").length === 11, "SRT 11 cue");
const vtt = await (await ex("vtt")).text();
assert(vtt.startsWith("WEBVTT\n\n") && /\d\d:\d\d:\d\d\.\d{3} --> /.test(vtt), "VTT valid");
const txt = await (await ex("txt")).text();
assert(txt.includes("== Topik 1: Partikel wa dan ga") && txt.includes("Ringkasan: Perbedaan partikel wa dan ga."), "TXT berisi topik");
const docx = await (await ex("docx")).body();
assert(docx[0] === 0x50 && docx[1] === 0x4b && docx.length > 5000, "DOCX berupa arsip zip");
pass(6, "ekspor SRT (11 cue), VTT, TXT (dengan topik hasil edit), DOCX");

// video + batal + retry
await page.getByRole("tab", { name: /^Video/ }).click();
await page.locator("[data-testid=asset-list] li button").first().click();
await page.waitForSelector("[data-testid=video-player]");
await page.selectOption("#trx-language", "auto");
await page.getByTestId("trx-start").click();
await page.waitForSelector("[data-testid=trx-status][data-status=queued]");
await page.getByTestId("trx-status").getByRole("button", { name: "Batalkan" }).click();
await page.waitForSelector("[data-testid=trx-status][data-status=cancelled]");
await page.getByTestId("trx-retry").click();
await page.waitForSelector("[data-testid=trx-status][data-status=queued]");
await runWorker();
await page.waitForSelector("[data-testid=trx-status][data-status=completed]", { timeout: 20000 });
await page.getByTestId("trx-tab-transcript").click();
await page.waitForSelector("[data-testid=trx-transcript] li[data-segment-id]");
await page.locator("[data-testid=trx-transcript] li[data-segment-id] > button").nth(2).click();
await page.waitForTimeout(600);
const vt = await page.evaluate(() => document.querySelector("[data-testid=video-player]").currentTime);
assert(vt > 1, `klik timestamp memindahkan video (${vt})`);
await page.screenshot({ path: `${out}/trx-video-1440.png` });
pass(7, "video MP4: batal, coba lagi, diproses worker (audio diekstrak FFmpeg), timestamp memindahkan video");

// i18n
for (const [loc, label, ja] of [["en", "Transcript", "Topics"], ["ja", "文字起こし", "トピック"]]) {
  await page.evaluate((l) => localStorage.setItem("manabi.locale", l), loc);
  await page.reload();
  await page.getByRole("tab", { name: /^(Video|動画)/ }).click();
  await page.locator("[data-testid=asset-list] li button").first().click();
  await page.waitForSelector("[data-testid=transcription-panel]");
  const t1 = (await page.getByTestId("trx-tab-transcript").textContent()).trim();
  const t2 = (await page.getByTestId("trx-tab-topics").textContent()).trim();
  assert(t1.startsWith(label) && t2.startsWith(ja), `${loc}: ${t1} / ${t2}`);
  const body = await page.getByTestId("transcription-panel").textContent();
  assert(!/Pengaturan transkripsi|Status pemrosesan|Mulai transkripsi/.test(body), `${loc}: tidak ada teks Indonesia di panel`);
  await page.getByTestId("trx-tab-topics").click();
  await page.waitForSelector("[data-testid=trx-topic]");
  await page.screenshot({ path: `${out}/trx-topics-${loc}.png` });
}
await page.evaluate(() => localStorage.setItem("manabi.locale", "id"));
pass(8, "panel ikut bahasa en dan ja");

// mobile
const m = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "id-ID", storageState: await ctx.storageState() });
const mp = await m.newPage();
await mp.goto(`${B}/media`);
await mp.waitForSelector("button:has-text('Upload'):not([disabled])");
await mp.getByRole("tab", { name: /^Audio/ }).click();
await mp.locator("[data-testid=asset-list] li button").first().click();
await mp.waitForSelector("[data-testid=transcription-panel]");
await mp.getByTestId("trx-tab-topics").click();
await mp.waitForSelector("[data-testid=trx-topic]");
const overflow = await mp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
assert(overflow <= 1, `mobile tidak boleh scroll horizontal (${overflow}px)`);
await mp.screenshot({ path: `${out}/trx-topics-390.png`, fullPage: true });
pass(9, "mobile 390px tanpa scroll horizontal");

await browser.close();
if (errors.length) { console.error(errors); process.exit(1); }
console.log("ALL OK");
