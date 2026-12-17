#!/bin/sh
# Backup MANABI di VPS Awan: database PostgreSQL (metadata) + bucket object storage (semua file user).
# Jalankan dari /opt/manabi. Disarankan lewat cron harian (lihat docs/29-vps-awan-production.md):
#   15 3 * * *  cd /opt/manabi && ./deploy/backup.sh all >> /var/log/manabi-backup.log 2>&1
#
#   ./deploy/backup.sh db                 # pg_dump -Fc ke $BACKUP_DIR/db, hapus yang lebih tua dari KEEP_DAYS
#   ./deploy/backup.sh files              # mirror bucket ke $BACKUP_DIR/files (rclone, inkremental)
#   ./deploy/backup.sh offsite            # salin $BACKUP_DIR ke remote rclone OFFSITE_REMOTE (bila diisi)
#   ./deploy/backup.sh all                # db + files + offsite
#   ./deploy/backup.sh verify FILE.dump   # uji restore ke database sementara lalu dihapus (tidak menyentuh produksi)
#   ./deploy/backup.sh restore FILE.dump  # restore ke database KOSONG bernama $RESTORE_DB (bukan produksi)
#
# Bucket dan dump di disk VPS yang sama BUKAN backup sungguhan bila disk/VPS hilang. Isi OFFSITE_REMOTE
# (mis. remote rclone ke penyimpanan lain) agar ada salinan di luar VPS Awan.
set -eu
cd "$(dirname "$0")/.."
ENV_FILE="${ENV_FILE:-.env.production}"
# shellcheck disable=SC1090
set -a; [ -f "$ENV_FILE" ] && . "./$ENV_FILE"; set +a
BACKUP_DIR="${BACKUP_DIR:-/opt/manabi-backups}"
KEEP_DAYS="${KEEP_DAYS:-14}"
PGUSER="${POSTGRES_USER:-jlpt}"
PGDB="${POSTGRES_DB:-jlpt_n1}"
DC="docker compose -f docker-compose.production.yml --env-file $ENV_FILE"
NET="${COMPOSE_NETWORK:-manabi_default}"
STAMP=$(date -u +%Y%m%d-%H%M)

rclone() {
  docker run --rm --network "$NET" -v "$BACKUP_DIR:/backup" \
    -e RCLONE_CONFIG_SRC_TYPE=s3 -e RCLONE_CONFIG_SRC_PROVIDER=Other \
    -e RCLONE_CONFIG_SRC_ENDPOINT=http://garage:3900 -e RCLONE_CONFIG_SRC_REGION=garage \
    -e RCLONE_CONFIG_SRC_ACCESS_KEY_ID="${S3_ACCESS_KEY_ID:?}" \
    -e RCLONE_CONFIG_SRC_SECRET_ACCESS_KEY="${S3_SECRET_ACCESS_KEY:?}" \
    -e RCLONE_CONFIG=/backup/rclone.conf \
    rclone/rclone:1 "$@"
}

backup_db() {
  mkdir -p "$BACKUP_DIR/db"
  OUT="jlpt-$STAMP.dump"
  # File ditulis di dalam container ke /backups (= $BACKUP_DIR/db di host)
  $DC exec -T db pg_dump -U "$PGUSER" -d "$PGDB" --format=custom --no-owner --no-privileges -f "/backups/$OUT"
  $DC exec -T db pg_restore --list "/backups/$OUT" >/dev/null   # dump bisa dibaca
  echo "DB OK: $BACKUP_DIR/db/$OUT ($(du -h "$BACKUP_DIR/db/$OUT" | cut -f1))"
  find "$BACKUP_DIR/db" -name 'jlpt-*.dump' -mtime +"$KEEP_DAYS" -print -delete
}

backup_files() {
  mkdir -p "$BACKUP_DIR/files"
  rclone sync "src:${S3_BUCKET:-manabi-files}" /backup/files --fast-list --transfers 4 --checksum
  echo "FILES OK: $BACKUP_DIR/files ($(du -sh "$BACKUP_DIR/files" | cut -f1))"
}

backup_offsite() {
  if [ -z "${OFFSITE_REMOTE:-}" ]; then
    echo "PERINGATAN: OFFSITE_REMOTE kosong, backup hanya ada di VPS ini"; return 0
  fi
  rclone sync /backup/db "$OFFSITE_REMOTE/db" --fast-list
  rclone sync /backup/files "$OFFSITE_REMOTE/files" --fast-list --transfers 4
  echo "OFFSITE OK: $OFFSITE_REMOTE"
}

case "${1:-}" in
  db) backup_db ;;
  files) backup_files ;;
  offsite) backup_offsite ;;
  all) backup_db; backup_files; backup_offsite ;;
  verify)
    F=$(basename "${2:?file dump wajib diisi}")
    T="restore_check_$(date +%s)"
    $DC exec -T db createdb -U "$PGUSER" "$T"
    if $DC exec -T db pg_restore -U "$PGUSER" -d "$T" --no-owner --no-privileges --exit-on-error "/backups/$F"; then
      N=$($DC exec -T db psql -U "$PGUSER" -d "$T" -tAc "select count(*) from users")
      echo "VERIFY OK: $F bisa direstore ($N user)"
    else
      echo "VERIFY GAGAL: $F"; $DC exec -T db dropdb -U "$PGUSER" "$T"; exit 1
    fi
    $DC exec -T db dropdb -U "$PGUSER" "$T" ;;
  restore)
    F=$(basename "${2:?file dump wajib diisi}")
    R="${RESTORE_DB:?RESTORE_DB wajib diisi: nama database BARU, bukan database produksi}"
    [ "$R" = "$PGDB" ] && { echo "Menolak restore langsung ke database produksi $PGDB"; exit 1; }
    $DC exec -T db createdb -U "$PGUSER" "$R"
    $DC exec -T db pg_restore -U "$PGUSER" -d "$R" --no-owner --no-privileges --exit-on-error "/backups/$F"
    echo "Restore selesai ke database $R" ;;
  *) echo "Pemakaian: $0 db | files | offsite | all | verify FILE.dump | restore FILE.dump"; exit 1 ;;
esac
