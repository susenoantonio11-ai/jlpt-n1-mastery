# Pembagian tugas Claude Code

## Fase 0 — Audit saja (belum boleh coding)
Deliverable: `MANABI_INTEGRATION_AUDIT.md`.
Claude membaca repo dan melaporkan stack, auth, DB, queue, storage, endpoint, risiko, file yang disentuh. Minta persetujuan sebelum modifikasi.

## Fase 1 — Desain integrasi
Deliverable:
- architecture diagram;
- API contract final;
- DB schema/migration plan;
- security threat checklist;
- UI states.
Jangan mengubah fitur lama.

## Fase 2 — Awan worker
Deliverable:
- container worker/API;
- queue internal;
- FFmpeg;
- Faster-Whisper;
- topic segmentation;
- callback;
- tests;
- deployment docs.

## Fase 3 — Hostinger backend
Deliverable:
- job service;
- dispatch to Awan;
- authenticated callback;
- idempotent persistence;
- status endpoint;
- authorization tests.

## Fase 4 — Frontend MANABI
Deliverable:
- tombol transcribe;
- pilihan auto/Indonesia/Jepang;
- status queued/processing/completed/failed;
- transcript viewer dengan timestamp;
- navigasi topic;
- retry sesuai izin.

## Fase 5 — QA / performance
Deliverable:
- test 5/30/60/120 menit;
- Indonesian and Japanese evaluation;
- RAM/CPU/disk report;
- failure/retry tests;
- deployment and rollback guide.

## Aturan
Jangan minta Claude menebak stack. Jangan berikan secrets. Jalankan test setelah setiap fase. Review diff sebelum merge.
