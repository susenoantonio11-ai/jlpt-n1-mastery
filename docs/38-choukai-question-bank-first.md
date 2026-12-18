# 38. Choukai mengikuti alur Question Bank First

Sumber: paket "MANABI Content Workflow Upgrade 5" (master prompt + addendum Choukai, diagram Question Bank First,
mockup `05_Choukai_Learning_Workspace.png`, checklist QA). Mockup hanya acuan visual. Semua angka dari API.

## Masalah sebelumnya

- `/practice/choukai` adalah halaman learner tetapi berisi panel admin "New material" (pilih audio dari Media Library,
  pilih template, "Detect Mondai and questions"). Media Library sekarang read-only dan upload ada di Content Studio,
  jadi panel itu memakai jalur yang sudah tidak berlaku.
- Daftar materi difilter per pemilik (`owner_id == user`), sehingga learner tidak pernah melihat materi admin
  ("No materials yet"), dan materi admin muncul ke learner tanpa melewati Question Bank.

## Alur final

```
Content Studio (admin)  impor audio utuh -> transkripsi AI Worker VPS (antrean lama) -> deteksi Mondai/soal
                        (template struktur) -> rentang klip per soal pada SATU audio asli -> review admin
    | Save (gate: content, processing, review, choukai = struktur lengkap tanpa soal hilang/meragukan)
    v
Question Bank           record kanonik (1 per item Content Studio), folder, revisi, versi
    |-- Transfer to Learning Material  -> Listening Studio (/practice/choukai) menampilkan paket
    |-- Transfer to Media Library      -> agregat analitik (jumlah soal 聴解 per level)
    Edit setelah transfer (teks, kunci, pembahasan, klip) -> versi naik -> kedua tujuan OUTDATED -> re-sync per tujuan
```

Tidak ada worker, antrean, bucket, endpoint upload, atau tabel baru. Tidak ada migrasi.

## Akses

| Endpoint | Siapa | Catatan |
|---|---|---|
| `GET /choukai/catalog?level&q` | semua user login | hanya paket yang struktur lengkap DAN materinya published (transfer Learning Material) |
| `GET /choukai/catalog/{id}` | semua user login | navigasi Mondai + rentang klip, tanpa kunci/transkrip/path storage |
| `GET /choukai/exams/{id}/learning`, `/exam`, `POST /exams/{id}/attempts`, `GET /exams/{id}/attempts` | pemilik (pratinjau admin) atau paket published | |
| `GET /choukai/attempts/{id}` dst. | pemilik sesi | riwayat tetap ada walau paket ditarik |
| `GET /choukai/exams`, `GET /choukai/exams/{id}`, `/templates`, PDF, deteksi, koreksi, kunci, publish, hapus | AdminUser | 403 `admin_required` untuk learner |
| `POST /content-studio/items/{id}/choukai` `{template_id?, title?}` | AdminUser | siapkan struktur untuk audio item (idempotent), transkripsi diantrekan bila belum ada |

`StudioDetail.choukai` memuat ringkasan struktur. Checklist Content Studio menambah `choukai` (blocking, ikut syarat
Save dan publish) dan `choukai_setup` (peringatan bila item berkategori Listening belum punya struktur).

Status `published` pada materi Choukai berarti "soal sudah tersinkron ke tabel questions (Question Bank)", bukan
tayang ke learner. Label UI: "In Question Bank". Tayang ke learner hanya lewat Transfer to Learning Material.

Sidik isi record Question Bank sekarang ikut membaca `choukai_questions` (jumlah, updated_at terakhir, status) untuk
audio item, sehingga edit pembahasan/teks di editor Choukai juga menandai tujuan OUTDATED. Record lama yang audionya
punya struktur Choukai akan mendapat satu revisi `content_changed` saat pertama dibuka setelah deploy.

## UI

- Learning Center → Choukai (`/practice/choukai`): daftar paket published (level, cari, durasi, Mondai, jumlah soal,
  progres ujian), workspace (pemutar audio asli per Mondai/soal, petunjuk 聴解の説明, navigasi Mondai), tombol
  Learning Mode dan Exam Mode (mesin lama). Empty state: "Belum ada materi Choukai yang tersedia." Admin melihat satu
  tautan ke Content Studio, tanpa kontrol ingest.
- Content Studio → Choukai (`/resources/content-studio/choukai`): daftar struktur + status proses, review
  (`/resources/content-studio/choukai/{id}`), editor (`.../studio`), tautan ke item Content Studio.
- Item Content Studio: kartu "Choukai 聴解" (siapkan struktur, status, review, editor, pratinjau Learning Mode).
- Rute lama: `/practice/choukai/{id}` → `/practice/choukai?material={id}`, `/practice/choukai/{id}/studio` → editor admin.

## Test

`backend/tests/test_choukai_listening_studio.py`: Save tidak menayangkan; transfer ke dua tujuan; katalog + workspace
tanpa kebocoran kunci; Learning/Exam Mode + skor; Media Library menghitung 聴解; withdraw menyembunyikan paket tanpa
menghapus attempt; edit setelah transfer → OUTDATED + re-sync per tujuan tanpa duplikat; struktur belum lengkap
memblokir Save; 18 endpoint admin menolak learner dengan 403.

## Rollback

Revert PR. Tidak ada perubahan skema atau data.
