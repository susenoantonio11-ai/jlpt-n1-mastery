# API key AI terenkripsi (mode "Proses dengan AI")

## Ringkasan
- API key Gemini atau Anthropic **tidak pernah** ada di repo, image Docker, log, atau respons API.
- Admin mengisi key lewat **Setting → Pengaturan AI (admin)** atau perintah server `scripts.set_ai_key`.
- Backend menyimpan key sebagai **ciphertext Fernet** (AES-128-CBC + HMAC-SHA256) di tabel `app_secrets`.
  Yang bisa dilihat siapa pun hanya **4 karakter terakhir**.
- Master key enkripsi ada di luar repo dan di luar database: `SECRETS_ENCRYPTION_KEY` di file env server
  (izin 600). Bila kosong, master key diturunkan dari `JWT_SECRET_KEY` dengan HKDF-SHA256.
- Hanya backend yang memakai key. AI Worker (Whisper, OCR) tidak membutuhkannya.

## Provider
| Provider | Endpoint | Catatan |
| --- | --- | --- |
| Google Gemini | Generative Language API | audio langsung (Files API) |
| Anthropic Claude | Messages API (SDK resmi) | |
| Awan AI / OpenAI-compatible | `{base_url}/chat/completions` | default `https://my.awan.co.id/api/v1`, model `sonnet-5`; base URL dan model diatur di Setting, jadi gateway OpenAI-compatible lain (OpenAI, OpenRouter) juga bisa |

Provider OpenAI-compatible merender halaman PDF menjadi PNG lalu mengirimnya sebagai `image_url`. Model harus mendukung
input gambar (vision) agar PDF scan bisa diproses. Tombol **Uji** mengirim gambar kecil dan melaporkan apakah model
menerimanya. Output JSON: `response_format` json_schema, turun ke json_object, lalu instruksi di prompt bila gateway
menolak, dan selalu divalidasi Pydantic.

Provider untuk mode "Proses dengan AI" dipilih admin di Setting. Bila "Otomatis", urutannya Gemini, Anthropic, Awan AI.

## Urutan prioritas key
1. Key di `app_secrets` (diisi admin, terenkripsi).
2. `GEMINI_API_KEY` / `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` di env backend (cara lama, tetap didukung).

Provider `auto` memilih Gemini bila ada key Gemini, lalu Anthropic. Key baru langsung dipakai tanpa restart
(cache per proses 15 detik).

## Mengisi key
Halaman admin: buka `/settings`, kartu "Pengaturan AI (admin)", pilih provider, tempel key, **Simpan terenkripsi**.
Key diuji dulu ke provider (endpoint daftar model, tanpa biaya token). Key yang ditolak provider tidak disimpan.

Dari server (key tidak tampil saat diketik):

```sh
docker exec -it manabi-backend-prod python -m scripts.set_ai_key gemini
docker exec -it manabi-backend-prod python -m scripts.set_ai_key openai --prefer   # Awan AI + jadikan aktif
docker exec -it manabi-backend-prod python -m scripts.set_ai_key --status
```

## Master key khusus (disarankan)
```sh
python3 -c "import base64,os;print(base64.urlsafe_b64encode(os.urandom(32)).decode())"
```
Tambahkan sebagai `SECRETS_ENCRYPTION_KEY=` di file env produksi (izin 600) lalu deploy ulang. Ciphertext lama tetap
terbaca (MultiFernet mencoba key khusus lalu key turunan). Simpan ulang key di halaman admin agar dienkripsi ulang
dengan key khusus. **Jangan hilangkan master key**: tanpa itu key di database tidak bisa dibaca dan harus diisi ulang
(tidak ada data lain yang terdampak).

## Pencegahan kebocoran
- CI job `secret-scan` menjalankan gitleaks pada seluruh riwayat git di setiap PR dan push ke main.
- `.pre-commit-config.yaml` (opsional) menjalankan gitleaks sebelum commit di laptop.
- `.gitignore` menolak `.env`, `*.secret`, private key, dan file kredensial.
- Audit log mencatat siapa mengganti key dan 4 karakter terakhirnya, tidak pernah key utuh.

## Satu lapisan AI untuk semua fitur
Semua fitur yang memakai model AI lewat API key memanggil `app.ai.providers.get_provider()`, jadi memakai key,
provider, dan model yang sama dari Setting. Setiap panggilan dibungkus `MeteredProvider` (`app/ai/metering.py`) yang
mencatat fitur, provider, model, token, durasi, dan status ke `audit_logs` (`ai.usage`), tanpa key, prompt, atau isi.
Ringkasannya tampil di kartu Pengaturan AI. Fitur untuk learner tetap dibatasi `AI_DAILY_LIMIT_PER_USER`.

| Fitur | Purpose | Catatan |
| --- | --- | --- |
| Content Studio "Proses dengan AI" (soal) | `content_studio_extract` | admin, tanpa batas harian |
| Content Studio grammar (ekstraksi + pelengkap) | `grammar_extract`, `grammar_enrich` | admin |
| Penjelasan soal / AI Assistant | `enrich`, `assist` | jawaban saran AI ditandai `ai_suggested`, perlu verifikasi |
| Manabi Sensei (tutor) | `tutor` | |
| Analisis Mock Exam | `mock_analysis` | koreksi tetap memakai kunci tersimpan |
| Grammar Library, Kanji Library, Collect, terjemahan kosakata/kanji | `grammar_assist`, `kanji`, `collect`, `vocab_translate`, `kanji_translate` | |
| Transkripsi audio Media Library | `transcribe` | default memakai provider dan key yang sama. Awan AI/OpenAI-compatible: ASR `{base_url}/audio/transcriptions` (model transkripsi bisa diatur, default `whisper-1`) lalu model chat merapikan ke segmen + kosakata. Gemini hanya bila admin memilihnya khusus transkripsi. Anthropic tidak bisa audio |

Bukan model berkunci: transkripsi Whisper, OCR PP-OCRv6, dan segmentasi topik berjalan lokal di AI Worker. Pilihan
"Otomatis (seleksi pintar)" di Mock Exam dan Latihan Adaptif di Learning Center memakai aturan, bukan model AI.
"Sertakan jawaban saran AI" hanya menyaring soal yang kuncinya disarankan AI saat ekstraksi.
