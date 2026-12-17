#!/bin/sh
# Inisialisasi Garage SATU KALI setelah container garage pertama kali menyala:
#   ./deploy/garage-init.sh [kapasitas, default 60G]
# Membuat layout node, bucket file user (S3_BUCKET), dan access key untuk backend. Access key + secret
# ditampilkan SEKALI oleh perintah `key create`: salin ke .env.production (S3_ACCESS_KEY_ID dan
# S3_SECRET_ACCESS_KEY) langsung di VPS. Jangan tempel ke chat. Aman dijalankan ulang (langkah yang sudah
# ada dilewati).
set -eu
CAPACITY="${1:-60G}"
BUCKET="${S3_BUCKET:-manabi-files}"
KEY_NAME="${S3_KEY_NAME:-manabi-backend}"
G="docker compose -f docker-compose.production.yml --env-file .env.production exec -T garage /garage"

NODE=$($G node id -q | cut -d@ -f1)
if ! $G layout show | grep -q "$(printf '%s' "$NODE" | cut -c1-16)"; then
  $G layout assign -z awan -c "$CAPACITY" "$NODE"
  VER=$($G layout show | sed -n 's/.*apply --version \([0-9]*\).*/\1/p' | head -1)
  $G layout apply --version "${VER:-1}"
fi
$G bucket info "$BUCKET" >/dev/null 2>&1 || $G bucket create "$BUCKET"
if ! $G key info "$KEY_NAME" >/dev/null 2>&1; then
  echo "== Access key baru (salin ke .env.production, tampil sekali) =="
  $G key create "$KEY_NAME"
fi
$G bucket allow --read --write --owner "$BUCKET" --key "$KEY_NAME"
echo "Selesai. Setelah .env.production berisi key, jalankan:"
echo "  docker compose -f docker-compose.production.yml --env-file .env.production run --rm backend python -m scripts.s3_setup"
