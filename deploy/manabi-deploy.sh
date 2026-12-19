#!/bin/sh
# Deploy otomatis MANABI di VPS Awan dari Git, dengan rollback. Tanpa Coolify, tanpa secret di GitHub:
# VPS sendiri yang menarik commit terbaru (pull-based), jadi tidak perlu membuka SSH untuk GitHub Actions.
#
#   manabi-deploy.sh check      deploy hanya jika ada commit baru di BRANCH yang CI-nya hijau (timer tiap 1 menit)
#   manabi-deploy.sh deploy     deploy commit terbaru BRANCH sekarang (CI tetap harus hijau, FORCE=1 melewati)
#   manabi-deploy.sh rollback   kembali ke image commit sebelumnya (tanpa build)
#   manabi-deploy.sh status     tampilkan commit yang sedang jalan dan sebelumnya
#
# Alur deploy: fetch -> cek CI GitHub -> build image bertag commit -> backup DB -> migrasi Alembic (jika ada
# revisi baru) -> ganti backend, cek health -> ganti frontend, cek health -> ganti worker. Bila health gagal,
# container dikembalikan otomatis ke image sebelumnya. Image lama disimpan (KEEP_IMAGES terakhir).
# Catatan: rollback kode tidak membatalkan migrasi database. Migrasi harus tetap kompatibel ke belakang.
#
# Konfigurasi (env atau /etc/manabi-deploy.conf):
#   SRC=/opt/manabi-next/src  BRANCH=main  SUFFIX=prod  ENV_DIR=/root/.manabi-prod  NETWORK=manabi_app
#   REPO=susenoantonio11-ai/jlpt-n1-mastery  PG_CONTAINER=manabi-postgres  KEEP_IMAGES=5
# File env (chmod 600, tidak pernah dicetak): $ENV_DIR/backend.env, frontend.env, worker.env
set -eu
[ -f /etc/manabi-deploy.conf ] && . /etc/manabi-deploy.conf
SRC="${SRC:-/opt/manabi-next/src}"
BRANCH="${BRANCH:-main}"
SUFFIX="${SUFFIX:-prod}"
ENV_DIR="${ENV_DIR:-/root/.manabi-$SUFFIX}"
NETWORK="${NETWORK:-manabi_app}"
REPO="${REPO:-susenoantonio11-ai/jlpt-n1-mastery}"
PG_CONTAINER="${PG_CONTAINER:-manabi-postgres}"
KEEP_IMAGES="${KEEP_IMAGES:-5}"
# Token GitHub baca-saja untuk API check-run (wajib bila repo private). Satu baris, chmod 600, di luar repo,
# tidak pernah dicetak. Bila file tidak ada, API dipanggil tanpa token (hanya berhasil untuk repo publik).
GH_TOKEN_FILE="${GH_TOKEN_FILE:-/etc/manabi-deploy.github-token}"
STATE="${STATE:-/var/lib/manabi-deploy/$SUFFIX}"
BACKUP_DIR="${BACKUP_DIR:-/opt/manabi-backups/db}"
WORKER_MEM="${WORKER_MEM:-2500m}"
WORKER_CPUS="${WORKER_CPUS:-2}"

BACKEND="manabi-backend-$SUFFIX"
FRONTEND="manabi-frontend-$SUFFIX"
WORKER_API="manabi-worker-api-$SUFFIX"
WORKER="manabi-worker-$SUFFIX"
LOCK="/run/manabi-deploy-$SUFFIX.lock"

log() { echo "$(date -u +%FT%TZ) [$SUFFIX] $*"; }
die() { log "GAGAL: $*"; exit 1; }
mkdir -p "$STATE"

# Satu deploy sekaligus
exec 9>"$LOCK"
flock -n 9 || { log "deploy lain sedang berjalan, lewati"; exit 0; }

current() { cat "$STATE/current" 2>/dev/null || true; }
previous() { cat "$STATE/previous" 2>/dev/null || true; }

ci_green() {
  # Semua check run commit ini selesai dan sukses. Dengan token bila ada (repo private), tanpa token bila publik.
  sha="$1"
  url="https://api.github.com/repos/$REPO/commits/$sha/check-runs?per_page=100"
  if [ -r "$GH_TOKEN_FILE" ]; then
    # Header dibaca curl dari stdin agar token tidak muncul di daftar proses.
    json=$(printf 'Authorization: Bearer %s\n' "$(tr -d '[:space:]' < "$GH_TOKEN_FILE")" |
      curl -fsS -H @- -H "Accept: application/vnd.github+json" "$url") || { log "API check-run gagal (token?)"; return 1; }
  else
    json=$(curl -fsS "$url") || { log "API check-run gagal (repo private tanpa $GH_TOKEN_FILE?)"; return 1; }
  fi
  # Hanya check GitHub Actions (backend, frontend, deploy-config). Check pihak lain (mis. sisa integrasi
  # Vercel yang sudah dijeda) tidak boleh menahan deploy VPS.
  total=$(printf '%s' "$json" | python3 -c '
import json,sys
print(sum(1 for r in json.load(sys.stdin)["check_runs"] if r["app"]["slug"]=="github-actions"))')
  bad=$(printf '%s' "$json" | python3 -c '
import json,sys
runs=[r for r in json.load(sys.stdin)["check_runs"] if r["app"]["slug"]=="github-actions"]
print(sum(1 for r in runs if r["status"]!="completed" or r["conclusion"] not in ("success","skipped","neutral")))')
  [ "$total" -gt 0 ] && [ "$bad" -eq 0 ]
}

wait_healthy() {
  name="$1"; tries="${2:-30}"
  i=0
  while [ "$i" -lt "$tries" ]; do
    st=$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$name" 2>/dev/null || echo missing)
    [ "$st" = healthy ] && return 0
    [ "$st" = exited ] || [ "$st" = missing ] && return 1
    i=$((i + 1)); sleep 4
  done
  return 1
}

run_backend() {
  docker run -d --name "$BACKEND" --restart unless-stopped --network "$NETWORK" \
    --env-file "$ENV_DIR/backend.env" -e RUN_MIGRATIONS=false "manabi-backend:$1" >/dev/null
}
run_frontend() {
  docker run -d --name "$FRONTEND" --restart unless-stopped --network "$NETWORK" --memory 512m \
    --health-cmd "node -e \"fetch('http://127.0.0.1:3000/login').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))\"" \
    --health-interval 10s --health-retries 3 --health-start-period 10s \
    --env-file "$ENV_DIR/frontend.env" -e "API_ORIGIN=http://$BACKEND:8000" "manabi-frontend:$1" >/dev/null
}
run_worker_api() {
  docker run -d --name "$WORKER_API" --restart unless-stopped --network "$NETWORK" --memory 768m \
    --env-file "$ENV_DIR/worker.env" "manabi-ai-worker:$1" \
    uvicorn app.worker.remote.api:app --host 0.0.0.0 --port 8000 >/dev/null
}
run_worker() {
  docker run -d --name "$WORKER" --restart unless-stopped --network "$NETWORK" \
    --memory "$WORKER_MEM" --cpus "$WORKER_CPUS" --stop-timeout 90 \
    -v "manabi_models_$SUFFIX:/models" -v "manabi_worker_tmp_$SUFFIX:/tmp/manabi-worker" \
    --env-file "$ENV_DIR/worker.env" "manabi-ai-worker:$1" \
    celery -A app.worker.remote.tasks:celery_app worker --pool=solo --concurrency=1 -Q transcription \
    --loglevel=INFO --without-gossip --without-mingle >/dev/null
}

# Ganti satu container ke tag baru. Bila tidak sehat, kembalikan ke tag lama.
swap() {
  s_kind="$1" s_name="$2" s_new="$3" s_old="$4" s_check="$5"
  log "ganti $s_name -> $s_new"
  docker rm -f "$s_name" >/dev/null 2>&1 || true
  "run_$s_kind" "$s_new"
  if [ "$s_check" = yes ] && ! wait_healthy "$s_name"; then
    log "$s_name tidak sehat, log terakhir:"; docker logs --tail 30 "$s_name" 2>&1 | sed 's/^/    /'
    if [ -n "$s_old" ]; then
      log "kembalikan $s_name ke $s_old"
      docker rm -f "$s_name" >/dev/null 2>&1 || true
      "run_$s_kind" "$s_old"
      wait_healthy "$s_name" || log "PERINGATAN: $s_name versi lama juga belum sehat"
    fi
    return 1
  fi
}

prune_images() {
  for repo in manabi-backend manabi-frontend manabi-ai-worker; do
    keep="$(current) $(previous)"
    docker images "$repo" --format '{{.Tag}} {{.CreatedAt}}' | grep -E '^[0-9a-f]{12} ' | sort -k2 -r \
      | awk -v n="$KEEP_IMAGES" 'NR>n {print $1}' | while read -r tag; do
        case " $keep " in *" $tag "*) continue ;; esac
        docker rmi "$repo:$tag" >/dev/null 2>&1 || true
      done
  done
}

deploy_to() {
  tag="$1" old="$2"
  # Migrasi hanya jika image baru punya revisi Alembic yang belum ada di database
  if ! docker run --rm --network "$NETWORK" --env-file "$ENV_DIR/backend.env" "manabi-backend:$tag" \
       sh -c 'python -m alembic current 2>/dev/null | grep -q "(head)"'; then
    mkdir -p "$BACKUP_DIR"
    f="$BACKUP_DIR/pre-deploy-$tag-$(date -u +%Y%m%d%H%M).dump"
    log "revisi Alembic baru: backup database ke $f"
    docker exec "$PG_CONTAINER" sh -c 'pg_dump -U "$POSTGRES_USER" -Fc "$POSTGRES_DB"' > "$f" || die "backup database gagal"
    [ -s "$f" ] || die "file backup kosong"
    log "jalankan migrasi"
    docker run --rm --network "$NETWORK" --env-file "$ENV_DIR/backend.env" "manabi-backend:$tag" \
      python -m alembic upgrade head || die "migrasi gagal (database belum berubah atau periksa $f)"
  fi
  swap backend "$BACKEND" "$tag" "$old" yes || die "backend $tag tidak sehat, sudah dikembalikan ke $old"
  if ! swap frontend "$FRONTEND" "$tag" "$old" yes; then
    [ -n "$old" ] && swap backend "$BACKEND" "$old" "" yes || true
    die "frontend $tag tidak sehat, backend dan frontend dikembalikan ke $old"
  fi
  if [ -f "$ENV_DIR/worker.env" ]; then
    swap worker_api "$WORKER_API" "$tag" "$old" no || true
    swap worker "$WORKER" "$tag" "$old" no || true
  fi
  [ -n "$old" ] && [ "$old" != "$tag" ] && echo "$old" > "$STATE/previous"
  echo "$tag" > "$STATE/current"
  log "SELESAI: $SUFFIX sekarang menjalankan $tag"
}

# Setelah deploy sukses, pasang versi terbaru skrip ini dan unit systemd dari repo (berlaku di siklus berikutnya)
self_update() {
  if ! cmp -s "$SRC/deploy/manabi-deploy.sh" /usr/local/bin/manabi-deploy.sh; then
    install -m 755 "$SRC/deploy/manabi-deploy.sh" /usr/local/bin/manabi-deploy.sh.new &&
      mv /usr/local/bin/manabi-deploy.sh.new /usr/local/bin/manabi-deploy.sh && log "skrip deploy diperbarui"
  fi
  changed=0
  for u in manabi-deploy.service manabi-deploy.timer; do
    if ! cmp -s "$SRC/deploy/systemd/$u" "/etc/systemd/system/$u"; then
      cp "$SRC/deploy/systemd/$u" "/etc/systemd/system/$u"; changed=1
    fi
  done
  if [ "$changed" = 1 ]; then
    systemctl daemon-reload && systemctl restart manabi-deploy.timer && log "unit systemd diperbarui"
  fi
}

build() {
  tag="$1"
  log "build image $tag"
  docker build -q -t "manabi-backend:$tag" "$SRC/backend" >/dev/null
  docker build -q --build-arg "API_ORIGIN=http://$BACKEND:8000" -t "manabi-frontend:$tag" "$SRC/frontend" >/dev/null
  if [ -f "$ENV_DIR/worker.env" ]; then
    docker build -q -f "$SRC/backend/Dockerfile.worker" -t "manabi-ai-worker:$tag" "$SRC/backend" >/dev/null
  fi
}

cmd="${1:-status}"
case "$cmd" in
  status)
    echo "sekarang: $(current)  sebelumnya: $(previous)"
    docker ps --filter "name=-$SUFFIX" --format '{{.Names}}  {{.Image}}  {{.Status}}'
    ;;
  check|deploy)
    for f in backend.env frontend.env; do [ -f "$ENV_DIR/$f" ] || die "$ENV_DIR/$f tidak ada"; done
    git -C "$SRC" fetch -q --depth 20 origin "$BRANCH"
    sha=$(git -C "$SRC" rev-parse FETCH_HEAD); tag=$(printf '%s' "$sha" | cut -c1-12)
    if [ "$cmd" = check ] && [ "$tag" = "$(current)" ]; then exit 0; fi
    if [ "${FORCE:-0}" != 1 ] && ! ci_green "$sha"; then
      log "CI untuk $tag belum hijau atau belum selesai, lewati"; exit 0
    fi
    # Checkout terlepas di folder deploy saja (bukan /opt/manabi). Perubahan lokal di folder ini ditolak.
    if [ -n "$(git -C "$SRC" status --porcelain --untracked-files=no)" ]; then
      die "$SRC punya perubahan yang belum di-commit, deploy dibatalkan (commit atau simpan dulu)"
    fi
    git -C "$SRC" checkout -q --detach "$sha"
    build "$tag"
    deploy_to "$tag" "$(current)"
    prune_images
    self_update
    ;;
  rollback)
    prev=$(previous); [ -n "$prev" ] || die "belum ada versi sebelumnya"
    cur=$(current)
    log "rollback $cur -> $prev"
    swap backend "$BACKEND" "$prev" "$cur" yes || die "backend $prev tidak sehat"
    swap frontend "$FRONTEND" "$prev" "$cur" yes || die "frontend $prev tidak sehat"
    if [ -f "$ENV_DIR/worker.env" ] && docker image inspect "manabi-ai-worker:$prev" >/dev/null 2>&1; then
      swap worker_api "$WORKER_API" "$prev" "$cur" no || true
      swap worker "$WORKER" "$prev" "$cur" no || true
    fi
    echo "$cur" > "$STATE/previous"; echo "$prev" > "$STATE/current"
    log "SELESAI: rollback ke $prev"
    ;;
  *) echo "pemakaian: $0 status|check|deploy|rollback" >&2; exit 2 ;;
esac
