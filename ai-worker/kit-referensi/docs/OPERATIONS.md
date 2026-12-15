# Operasional

## Status job yang disarankan
`queued` → `processing` → `completed` atau `failed`.

Substage internal dapat berupa `downloading`, `extracting_audio`, `transcribing`, `segmenting`, `callback`.

## Kebijakan file sementara
- Gunakan direktori sementara per job.
- Hapus audio/video temp pada sukses maupun gagal.
- Jangan menghapus video asli dari Media Library Hostinger.
- Terapkan cleanup berkala untuk folder temp yang tertinggal akibat crash.
- Jangan menyimpan transkrip permanen di Awan.

## Monitoring
Pantau:
- CPU, RAM, disk, load average;
- panjang antrean;
- waktu tunggu dan waktu proses;
- jumlah job sukses/gagal;
- callback failures;
- ruang temp.

## Capacity
Awali `CELERY_CONCURRENCY=1`. Benchmark model small/int8. Model medium hanya setelah RAM dan waktu diuji. Jangan menganggap 4 vCPU berarti 4 transkripsi bersamaan.
