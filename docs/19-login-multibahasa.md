# Login MANABI 70/30 multibahasa

## Ringkasan
- Halaman `/login` dan `/register` memakai layout `frontend/src/app/(auth)/layout.tsx`:
  panorama kiri dan panel ivory kanan, penuh setinggi layar.
  - Desktop (>= 1200px): 70/30.
  - Tablet (768-1199px): 55/45.
  - HP: panorama jadi header sekitar 34vh dan panel di bawahnya.
- Background: `frontend/public/auth/manabi-login-momiji.webp`. Ini panorama dari pemilik proyek, dengan dua perubahan:
  - Teks slogan yang tercetak di gambar dihapus (inpaint), karena slogan sekarang dirender sebagai teks asli.
  - Potongan tepi panel di kanan dipangkas.
- Koi dan momiji sudah dilukis di gambar. Karena itu animasi koi CSS tidak dipakai lagi di halaman ini. Yang tersisa hanya daun momiji jatuh yang ringan (10 di desktop, 5 di HP). Animasinya mati saat `prefers-reduced-motion`.
- Panel kanan disamakan dengan mockup antonio (Autumn Maple Manabi Login Scene). Ornamennya dipotong langsung dari mockup, lalu teks dan form di dalamnya dihapus. Hasilnya tiga file:
  - `public/auth/login-panel-top.webp`: tepi emas, ranting momiji, dan seigaiha.
  - `public/auth/login-panel-mid.webp`: latar polos dan tepi emas. Bagian ini direntang mengikuti tinggi layar.
  - `public/auth/login-panel-bot.webp`: ombak merah, Fuji, pagoda, dan sakura.
- Di HP dipakai versi tanpa lengkungan (`login-panel-*-mobile.webp`).
- Lebar ornamen diatur oleh `--login-deco-w` (34.5vw, dibatasi 470 sampai 660px). Kolom panel lebarnya 0.84 kali nilai itu.
- Di layar pendek (tinggi 880px ke bawah), form diperkecil proporsional dengan `zoom` agar tidak menabrak ornamen bawah.
- Judul selalu ログイン / 新規登録 seperti di mockup. Untuk pembaca layar, judul dalam bahasa aktif ikut dibacakan.
- Logo: `frontend/public/brand/manabi-mark.png`.

## Token desain
Semua token ada di `frontend/src/app/globals.css`, blok "Login MANABI 70/30", di selector `.login-shell`. Token yang tersedia:

| Kelompok | Token |
| --- | --- |
| Lebar dan tinggi panorama | `--login-pano-width`, `--login-panel-min`, `--login-pano-height-mobile` |
| Crop gambar | `--login-pano-position`, `--login-pano-position-mobile` |
| Warna | `--login-bg`, `--login-bg-2`, `--login-text`, `--login-text-muted`, `--login-accent`, `--login-gold`, `--login-input-*`, `--login-button` |
| Bentuk dan ukuran | `--login-radius-input`, `--login-form-max`, `--login-panel-pad-x`, `--login-logo-size(-sm)` |
| Slogan dan animasi | `--login-slogan-left`, `--login-slogan-bottom`, `--login-leaf-opacity` |

Semua class diawali `login-`, jadi halaman lain tidak terpengaruh.

## Bahasa (i18n)
- Sumber teks UI satu-satunya adalah file locale lokal: `frontend/src/locales/id.json`, `en.json`, dan `ja.json`. Ketiganya punya key yang sama.
- Provider dan hook ada di `frontend/src/lib/i18n/auth-i18n.tsx` (`AuthI18nProvider`, `useAuthI18n`). Pemilih bahasa ada di `frontend/src/components/auth/language-select.tsx`. Pemilih ini memakai `<select>` native, jadi bisa dipakai dengan keyboard dan dibacakan screen reader.
- Cara kerjanya:
  - Default untuk pengunjung baru adalah Bahasa Indonesia.
  - Pilihan bahasa disimpan di `localStorage` dengan key `manabi.locale`, lalu dipulihkan saat halaman dibuka lagi.
  - Ganti bahasa berlaku instan tanpa reload. `<html lang>` ikut diperbarui, lalu dikembalikan ke `id` saat keluar dari halaman auth.
- Teks yang ikut diterjemahkan: judul, label, placeholder, tombol, link, validasi, status loading, pesan error, info lupa kata sandi, disclaimer, dan judul tab.
- Error dari backend dipetakan menurut kodenya: `invalid_credentials`, `email_taken`, `rate_limited`, dan `network_error`.
- Yang tidak diterjemahkan: MANABI, tagline 学び続ける、成長する, slogan 継続は力なり (ditampilkan tiga bahasa sekaligus), email, dan password.
- Batasan:
  - Profil pengguna belum punya kolom preferensi bahasa, dan halaman setelah login masih berbahasa Indonesia.
  - Kalau nanti dibutuhkan, preferensi bahasa perlu kolom baru di tabel users (migration) dan i18n untuk seluruh aplikasi.

## Translator (LibreTranslate)
- Saat ini tidak ada panggilan ke translator mana pun. Login sama sekali tidak bergantung pada translator, dan email/password tidak pernah dikirim ke layanan luar. Tes e2e `e2e/login.mjs` memeriksa bahwa semua request hanya ke host aplikasi.
- Kalau nanti dibutuhkan, misalnya untuk membuat draft terjemahan saat menambah key baru:
  1. Self-host LibreTranslate (https://docs.libretranslate.com/guides/installation/) di server sendiri. Endpoint publik libretranslate.com butuh API key berbayar untuk pemakaian produksi.
  2. Isi `TRANSLATE_API_URL` (dan `TRANSLATE_API_KEY` bila perlu) di env proyek Vercel API saja, jangan di frontend.
  3. Panggil lewat endpoint backend. Beri cache dan timeout, lalu fallback ke file locale.
  4. Hasil terjemahan harus ditinjau manusia sebelum masuk ke file locale.

## Pengujian
```bash
cd e2e && node login.mjs
```
Hasil: 43/43 lulus. Tes ini mencakup:
- Panel sekitar 30%, panel penuh, ornamen dari mockup, disclaimer tidak menabrak ornamen, dan tanpa scroll horizontal di 1440, 1280, tablet, dan HP.
- Validasi, toggle password, info lupa kata sandi, error kredensial, login demo, dan "Ingat saya".
- Ganti bahasa ke ja dan en: heading, `<html lang>`, validasi dan error ikut bahasa, tersimpan setelah reload, halaman register ikut bahasa, dan tidak ada request ke translator.
