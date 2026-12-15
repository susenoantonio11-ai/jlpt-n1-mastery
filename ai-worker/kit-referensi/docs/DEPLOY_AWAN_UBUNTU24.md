# Deploy Awan VPS — Ubuntu 24.04

Jalankan bertahap melalui Console/SSH. Periksa setiap hasil. Jangan menempelkan secret ke chat.

## 0. Prasyarat
- VPS Ubuntu 24.04 aktif.
- Akses root/sudo.
- Domain/subdomain worker dengan DNS A record ke IP Awan (disarankan), misalnya `ai-worker.example.com`.
- URL callback Hostinger HTTPS.
- IP publik Hostinger diketahui untuk firewall allowlist bila stabil.
- Secret acak minimal 32 byte untuk `WORKER_API_TOKEN` dan `MANABI_CALLBACK_TOKEN`.

## 1. Update dan paket dasar

```bash
sudo apt update && sudo apt upgrade -y
sudo apt install -y ca-certificates curl gnupg git nano htop ufw fail2ban
```

## 2. Firewall dasar

Sebelum mengaktifkan UFW, pastikan port SSH yang benar diizinkan. Default SSH biasanya 22, tetapi cek dashboard/provider dahulu.

```bash
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw status verbose
```

Jangan aktifkan UFW sebelum memastikan rule SSH benar dan akses console provider tersedia sebagai recovery. Setelah yakin:

```bash
sudo ufw enable
```

API production sebaiknya melalui reverse proxy HTTPS port 443. Jangan membuka Redis port 6379.

## 3. Instal Docker Engine

Ikuti dokumentasi resmi Docker untuk Ubuntu 24.04 jika instruksi repo berubah:
https://docs.docker.com/engine/install/ubuntu/

Ringkasan metode apt repository resmi:

```bash
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc

echo \
  "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu \
  $(. /etc/os-release && echo "${UBUNTU_CODENAME:-$VERSION_CODENAME}") stable" | \
  sudo tee /etc/apt/sources.list.d/docker.list > /dev/null

sudo apt update
sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable --now docker
sudo docker run hello-world
```

## 4. Deploy project

Upload folder `worker/` dan `deploy/` ke server, misalnya `/opt/manabi-ai-worker`. Jangan upload `.env` melalui Git.

```bash
sudo mkdir -p /opt/manabi-ai-worker
sudo chown "$USER":"$USER" /opt/manabi-ai-worker
```

Salin file proyek ke folder itu, lalu:

```bash
cd /opt/manabi-ai-worker
cp .env.example .env
nano .env
```

Isi semua secret dan konfigurasi aktual. `MANABI_CALLBACK_URL` harus endpoint callback HTTPS Hostinger. `MEDIA_ALLOWED_HOSTS` isi hostname storage MANABI yang sah, tanpa skema.

Buat secret dengan:
```bash
openssl rand -hex 32
```

## 5. Build dan start

```bash
docker compose -f deploy/docker-compose.yml --env-file .env build
docker compose -f deploy/docker-compose.yml --env-file .env up -d
docker compose -f deploy/docker-compose.yml ps
docker compose -f deploy/docker-compose.yml logs -f api worker
```

Periksa health:
```bash
curl -fsS http://127.0.0.1:8000/health
```

Port API jangan dipublikasikan ke internet sebelum reverse proxy HTTPS dan firewall selesai. Compose contoh bind API ke localhost.

## 6. TLS reverse proxy
Konfigurasikan Nginx/Caddy untuk domain worker dan sertifikat TLS. Contoh Nginx ada di `deploy/nginx-worker.conf`. Sesuaikan domain, sertifikat, dan limit request. API worker harus HTTPS dari luar.

## 7. Update
- Backup `.env` secara aman.
- `git pull`/upload versi baru.
- `docker compose ... build`
- `docker compose ... up -d`
- verifikasi health dan log.

## 8. Rollback
Simpan image/tag versi sebelumnya. Jika deployment gagal, kembali ke tag sebelumnya dan restart. Jangan menghapus volume Redis saat rollback kecuali antrean memang boleh dibuang.

## 9. Catatan
Kit ini contoh deployment. Sebelum produksi, uji domain, TLS, firewall, host allowlist, ukuran file, timeout, callback, dan kapasitas disk.
