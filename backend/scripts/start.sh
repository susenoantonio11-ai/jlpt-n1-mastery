#!/bin/sh
# Start command production. Tidak ada secret di image: semuanya dibaca dari environment saat runtime.
set -e

# Migrasi dijalankan sebelum server start agar skema selalu sinkron. Alembic memegang lock pada tabel
# alembic_version, jadi aman untuk satu instance. Set RUN_MIGRATIONS=false bila migrasi dijalankan terpisah.
if [ "${RUN_MIGRATIONS:-true}" = "true" ]; then
  alembic upgrade head
fi

# FORWARDED_ALLOW_IPS: siapa yang dipercaya mengisi X-Forwarded-For. "*" hanya aman bila
# PROXY_SHARED_SECRET aktif (backend menolak request yang tidak lewat proxy frontend).
exec uvicorn app.main:app --host 0.0.0.0 --port "${PORT:-8000}" \
  --workers "${WEB_CONCURRENCY:-1}" \
  --proxy-headers --forwarded-allow-ips="${FORWARDED_ALLOW_IPS:-127.0.0.1}" \
  --no-server-header --timeout-graceful-shutdown 20
