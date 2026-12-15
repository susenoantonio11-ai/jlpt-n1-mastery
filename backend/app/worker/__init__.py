"""Worker transkripsi MANABI (faster-whisper + Sentence Transformers), berjalan di luar Vercel.

Jalankan: `python -m app.worker` dari folder backend dengan dependensi requirements-worker.txt.
Modul ini tidak pernah diimpor oleh API (app.main), sehingga dependensi berat tidak ikut ke Vercel.
"""
