# Document Import: redesign desa salju (40% hero / 60% workspace)

Halaman `/import` mengikuti mockup antonio "MANABI Document Import in Winter Wonderland" dengan gambar bersih
"Snowy Japanese Village at Dawn" (versi tanpa orang berkimono, sesuai permintaan antonio). Frontend saja: tidak ada
perubahan database, API, autentikasi, atau routing.

## Yang dipakai ulang
- Semua alur dan API yang sudah ada: `/imports/config`, `/imports/documents`, `/imports/summary`, `/media/folders`,
  `/grammar/imports/jobs`, upload Blob/langsung, dialog Proses, pindah folder, hapus, unduh.
- Statistik dan riwayat tetap dari `/imports/summary` dan `/imports/documents` (tidak ada angka contoh dari mockup).
- Tab `?tab=history|results|settings`, preferensi ekstraksi di localStorage.

## Yang berubah
- Tema baru `winter-village` (`public/themes/winter-village-background.webp`, 160 KB) dengan salju halus dan 8 daun
  momiji. Gambar menutupi area konten di kanan sidebar. Tema lama `winter-momiji` tidak dipakai lagi tapi tetap ada.
- Token CSS di `.manabi-import` (globals.css). Satu titik konfigurasi `--di-hero-ratio: 0.4`, workspace otomatis sisanya.
  Token lain: posisi gambar desktop/mobile, warna judul/teks/aksen, cahaya lembut di belakang judul.
- Hero 40%: ikon, judul, subjudul Jepang, deskripsi, pemilih bahasa. Tab dan panel mulai di garis 40%.
- Tiga bahasa (id/en/ja) lewat kamus `imp` untuk hero, tab, panel upload, sumber, fitur ekstraksi, statistik,
  riwayat, hasil ekstraksi, pengaturan, dan dialog hapus.
- Perbaikan kecil: kotak unggah di mode gelap sebelumnya abu-abu terang (gradasi terang menimpa warna gelap).

## Belum diterjemahkan
- Dialog "Proses dokumen" (teks hak pakai dan persetujuan AI), pesan toast, dan label status proses dari
  `JOB_STATUS_LABEL` masih bahasa Indonesia. Halaman review hasil (`/import/jobs/[id]`) tidak diubah.

## Test
- `e2e/document-import.mjs` lulus: tema, tab mulai di 33-50% tinggi layar, statistik sama dengan `/imports/summary`,
  validasi file, riwayat, hasil, pengaturan, HP 390 tanpa scroll horizontal, pemilih bahasa id/en/ja.
- `tsc --noEmit` dan eslint bersih.
