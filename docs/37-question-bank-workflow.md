# 37. Workflow konten: Content Studio → Question Bank → Learning Materials / Media Library

Sumber: paket "MANABI Content Workflow Upgrade" (master prompt, diagram, 4 mockup, CSS, kode referensi, checklist QA).
Mockup hanya acuan visual. Semua angka di UI berasal dari API.

## Alur data final

```
Content Studio (ekstraksi di VPS) → Review admin → Save (SAVED)
  → question_bank_records (1 per materi Content Studio, UNIQUE material_id)
      ├─ Transfer to Learning Material → publish gate Content Studio → publish_status=published → Learning Center
      └─ Transfer to Media Library     → snapshot jumlah (level/kategori) → dashboard analitik baca-saja
  Sumber berubah (soal diedit/dihapus, metadata diubah) → versi naik + revisi content_changed → tujuan OUTDATED → re-sync eksplisit
```

Soal tidak pernah disalin. Record menautkan `learning_materials` (yang menautkan dokumen/media S3 dan soal hasil review).
Provenance (dokumen, sha256, storage_key, extraction_job_id, media) disimpan di `question_bank_records.provenance`.

## Skema (migrasi `e4b9a2c6d8f1`, hanya menambah tabel)

| Tabel | Isi |
|---|---|
| `question_bank_folders` | folder + subfolder (`parent_id`), nama unik per induk (case-insensitive) |
| `question_bank_records` | record kanonik: `material_id` UNIQUE, `folder_id`, `version`, `content_fingerprint`, `provenance`, saved_by/at |
| `question_bank_revisions` | riwayat append-only: action (saved, backfill, metadata_updated, moved, content_changed), changes, snapshot |
| `question_bank_transfers` | status terkini per record per tujuan (UNIQUE record+destination): not_transferred, queued, transferred, failed, outdated, source_version, snapshot, attempts, last_error |
| `question_bank_transfer_events` | jejak setiap percobaan, `idempotency_key` UNIQUE |

Rollback: `alembic downgrade c3a7d5e1f2b8` (hanya menghapus lima tabel ini; materi, soal, file tetap utuh).
Backfill materi yang sudah published sebelum workflow ini: `question_bank_service.backfill()` idempotent, otomatis saat
Question Bank / Media Library / Learning Materials dibuka, `dry_run=True` untuk laporan rekonsiliasi. Materi published lama
mendapat status TRANSFERRED di kedua tujuan sehingga tampilan learner tidak berubah.

## API

Admin only (`AdminUser`, 403 `admin_required` untuk non-admin):
- `POST /content-studio/items/{id}/save` Save → Question Bank (gate: isi ada, proses selesai, review selesai). Idempotent.
- `GET /question-bank/records` filter level/group/folder/review/transfer/q, sort, pagination, ringkasan, folder + jumlah.
- `GET|PATCH /question-bank/records/{id}`, `GET /question-bank/records/{id}/history`, `POST /question-bank/records/move`.
- `POST /question-bank/transfers/preview` (tidak mengubah data), `POST /question-bank/transfers` `{record_ids, destination,
  idempotency_key, action: transfer|withdraw}`. Gagal per item tidak menggagalkan item lain (savepoint per item).
- `GET|POST /question-bank/folders`, `PATCH|DELETE /question-bank/folders/{id}` (hapus hanya folder kosong).

Semua user login (baca-saja):
- `GET /media/analytics?level&group` agregat dari snapshot transfer media_library. Tanpa teks soal, kunci, transkrip, file.
  Setiap resource berstatus `"resource"` saja, tanpa `material_id`/tautan: Media Library tidak pernah mengarah ke
  Learning Workspace atau halaman belajar lain (akses belajar hanya lewat Learning Center > Learning Materials).
  Cek e2e: `BASE_URL=... node e2e/media-library-readonly.mjs`.
  Koleksi milik sistem (soal contoh seed, owner kosong, `system:sample`) tidak pernah tampil di Media Library.
- Delete record: sesi `in_progress` hanya memblokir bila ada aktivitas dalam 1 jam terakhir. Sesi yang ditinggalkan
  ditutup sebagai `abandoned` saat record dihapus (jawaban tetap ada, id sesi dicatat di audit `question_bank.deleted`).
- `GET /learning-materials/catalog?level` jumlah soal siap belajar per kategori dari materi yang ditransfer.
- `POST /learning-materials/session {level, categories[1..5], restart}` sesi mode Learning HANYA kategori terpilih
  (mesin sesi Practice yang sama, resume otomatis).

Kompatibilitas: `POST /content-studio/items/{id}/publish` lama = Save + transfer Learning Material. Unpublish/archive dari
Content Studio menandai transfer Learning Material `not_transferred`. `/media/library` lama tetap ada.

## UI

- Sidebar: Studio Class → Learning Center, **Learning Materials** (`/practice/materials`), Exam Center, Mock Exam Center.
  Resources Studio → Content Studio (admin), **Question Bank** (`/resources/question-bank`, admin), Media Library (`/media`).
- Content Studio: tab dan tombol "Publish" menjadi **Save to Question Bank**; setelah Save tampil "Open in Question Bank".
- Question Bank: kartu ringkasan, toolbar (Buat Folder, Edit/Update, Move, Transfer to Learning Material, Transfer to
  Media Library), pohon folder (JLPT, Learning Category, folder admin), filter, cari, sort, pagination, bulk select,
  status transfer per tujuan, drawer Edit/Update + riwayat revisi/transfer, dialog konfirmasi transfer dengan pratinjau.
- Media Library: kartu overview, diagram per JLPT dan per Learning Category (klik = filter silang, tombol keyboard,
  tooltip, tabel alternatif), Library Studio (Grammar/Kanji/Kosakata per level), daftar resource baca-saja.
- Learning Materials: level N1–N5, kategori multi-select bebas (漢字, 語彙, 文法, 読解, 聴解, dengan grup 言語知識),
  jumlah per kategori, empty state, Start Learning aktif hanya bila ada soal, daftar materi menampilkan kategori terpilih saja.

## Keputusan

- `/questions` (daftar soal + bookmark learner, detail soal dari review sesi) tetap ada tanpa menu agar fitur bookmark
  dan review sesi learner tidak rusak. Question Bank pengelolaan (admin) adalah halaman baru.
- Taxonomy internal kanji dan vocabulary tetap terpisah. 言語知識（漢字、語彙） hanya label gabungan.
- Transfer berjalan sinkron (operasi DB kecil). Status `queued` disediakan di skema untuk transfer async di masa depan.

## Test

`backend/tests/test_question_bank_workflow.py`: RBAC 403 semua endpoint, Save idempotent + provenance, folder/subfolder
(unik, siklus ditolak, hapus folder berisi ditolak), revisi, transfer terpisah + replay idempotency key + unchanged,
OUTDATED setelah soal diedit lalu re-sync, kegagalan parsial + retry aman, agregasi Media Library hanya yang ditransfer
dan tanpa kebocoran payload, Learning Materials sesuai kategori terpilih + resume, backfill dry-run dan idempotent,
endpoint publish lama.

## Media Library = cermin otomatis seluruh Question Bank (Desember 2026)

Keputusan pemilik: sebaran data di Question Bank harus terlihat juga di Media Library agar user selain admin bisa
melihat sebaran seluruh file dan soal. Sebelumnya Media Library hanya menghitung record yang ditransfer manual, punya
JLPT level, dan terikat file, sehingga koleksi (soal tanpa file, file sumber terhapus, soal contoh sistem) dan record
tanpa level tidak pernah muncul (produksi: 6 record / 315 soal di Question Bank, 0 di Media Library).

- `question_bank_service.sync_media_library()` membuat/menyinkronkan transfer `media_library` untuk SETIAP record
  berstatus saved yang punya soal: file maupun koleksi, dengan atau tanpa level. Dipanggil saat Question Bank list dan
  `GET /media/analytics` dibuka. Idempotent (tanpa perubahan sumber tidak ada tulisan), event `auto_sync`, audit
  `question_bank.media_library_sync`.
- Snapshot (`media_snapshot`) memakai angka yang SAMA dengan kolom Questions di Question Bank (semua soal, bukan hanya
  yang berkunci). `verified_total` disimpan terpisah. Tanpa teks soal, pilihan, kunci, pembahasan, transkrip, file.
- Record tanpa level masuk bucket level `0` ("Tanpa level") di `by_level` dan `library_studio`, filter `?level=0`.
  Level tidak pernah ditebak dari nama file: begitu admin memberi level di Question Bank, Media Library ikut pindah.
- Record kosong atau diarsipkan dicabut otomatis. Withdraw manual admin dihormati (tidak dikirim ulang) sampai admin
  menekan Transfer to Media Library lagi. Transfer manual ke Media Library kini juga menerima koleksi dan record tanpa level.
- Learning Material tetap transfer eksplisit + publish gate (lihat bagian berikut untuk koleksi).
- Akses: `/media` dan `GET /media/analytics` untuk semua user login (baca-saja). Question Bank tetap admin only.
- Backfill/rekonsiliasi: `python -m scripts.sync_media_library` (dry-run), `--apply --export FILE` (simpan status
  sebelum perubahan), `--rollback FILE --apply`. Tes: `test_media_library_includes_collections_unleveled_and_respects_withdraw`.

## Transfer ke Learning Material: perbaikan dari dialog + koleksi (Desember 2026)

Masalah produksi: dialog transfer menampilkan "0 ready, 1 blocked" (halaman 10-7.pdf gagal dan file sumbernya hilang
dari storage sehingga tidak bisa diproses ulang), sementara koleksi tanpa file (soal hasil penggabungan question bank
lama) sama sekali tidak bisa ditransfer. Learning Center > Learning Materials jadi kosong.

- Gate tidak dimatikan. `POST /question-bank/transfers/preview` kini mengirim `blocking_pages`
  (job, dokumen, halaman) dan `needs_level` per item.
- `POST /question-bank/records/{id}/acknowledge-pages` `{note (min 10 karakter), confirm: true}`: admin dengan sadar
  meng-acknowledge SEMUA halaman gagal/terlewat pada dokumen record itu. Setiap job dicatat `import.pages_acknowledged`
  (sama dengan acknowledge di import review), plus audit `question_bank.pages_acknowledged` dan revisi
  `pages_acknowledged` di riwayat record (tanpa menaikkan versi). Proses ulang halaman membatalkan acknowledge-nya.
- Level diisi langsung dari dialog (PATCH record yang sama). Level tidak pernah ditebak dari nama file.
- Koleksi (`kind=collection`) boleh ditransfer ke Learning Material bila level sudah diisi dan ada minimal satu soal
  berkunci terverifikasi. Snapshot: metadata + jumlah soal. Koleksi yang aktif di Learning Material wajib tetap punya
  level (PATCH level kosong = 409, withdraw dulu). Mengubah level membuat transfer OUTDATED (re-sync).
- Learner: soal koleksi yang ditransfer ikut `published_question_clause` (terlihat, bisa dikerjakan, tetap baca-saja),
  muncul di katalog sebagai item `kind=collection` (tanpa halaman /practice/materials/{id}), dan masuk sesi Start
  Learning lewat `material_ids` (id record koleksi) atau semua materi pada level itu. Withdraw menyembunyikannya lagi.
- Tes: `backend/tests/test_qb_transfer_fixes.py`.
