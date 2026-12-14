# Security checklist

- [ ] SSH key auth dan non-root admin; root login/password SSH dinonaktifkan setelah akses admin teruji.
- [ ] UFW: SSH dari IP admin bila memungkinkan; HTTPS 443; tidak ada Redis publik.
- [ ] Docker API bind ke 127.0.0.1 di host; reverse proxy TLS di depan.
- [ ] Worker API memakai bearer token acak kuat.
- [ ] Callback memakai token/signature yang terpisah.
- [ ] Media URL HTTPS, signed, berumur pendek.
- [ ] `MEDIA_ALLOWED_HOSTS` dibatasi ke hostname storage yang benar.
- [ ] URL resolver menolak localhost/private/link-local/metadata IP.
- [ ] Batas ukuran media dan timeout download.
- [ ] ffprobe memvalidasi media; jangan percaya ekstensi.
- [ ] Temp file acak, tidak memakai nama file user sebagai path.
- [ ] Temp file dibersihkan pada sukses/gagal.
- [ ] Tidak ada secret di Git, logs, atau prompt.
- [ ] Redis hanya di internal Docker network.
- [ ] Backup database dan media di lokasi terpisah.
- [ ] Rate limiting, monitoring CPU/RAM/disk, log rotation.
