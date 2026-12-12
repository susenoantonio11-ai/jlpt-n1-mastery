#!/bin/sh
# Backup dan restore database PostgreSQL.
#   Backup : DATABASE_URL=postgresql://... ./deploy/backup.sh backup
#   Restore: DATABASE_URL=postgresql://... ./deploy/backup.sh restore backups/jlpt-20261212.dump
# Untuk stack VPS (docker-compose.production.yml):
#   docker compose -f docker-compose.production.yml exec db pg_dump -U jlpt -d jlpt_n1 -Fc -f /backups/jlpt-$(date +%Y%m%d).dump
# Butuh pg_dump/pg_restore versi yang sama atau lebih baru dari server (Neon: 18). Restore ke database KOSONG atau branch Neon baru,
# jangan langsung menimpa database production.
set -eu
URL=$(printf '%s' "${DATABASE_URL:?DATABASE_URL wajib diisi}" | sed 's|^postgresql+psycopg://|postgresql://|')
case "${1:-}" in
  backup)
    mkdir -p backups
    OUT="backups/jlpt-$(date -u +%Y%m%d-%H%M).dump"
    pg_dump --format=custom --no-owner --no-privileges "$URL" -f "$OUT"
    echo "Backup tersimpan: $OUT" ;;
  restore)
    FILE="${2:?file dump wajib diisi}"
    pg_restore --no-owner --no-privileges --exit-on-error -d "$URL" "$FILE"
    echo "Restore selesai dari $FILE" ;;
  *) echo "Pemakaian: $0 backup | restore <file.dump>"; exit 1 ;;
esac
