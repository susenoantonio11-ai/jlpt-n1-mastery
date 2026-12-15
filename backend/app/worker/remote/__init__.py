"""Worker transkripsi mode push + callback untuk VPS (lihat ai-worker/README.md).

Komponen: api (FastAPI, menerima job dari MANABI), tasks (Celery + Redis, satu job sekaligus), client
(HTTPS ke MANABI untuk unduh media, progress, hasil). Tidak memakai app.db dan tidak butuh DATABASE_URL.
"""
