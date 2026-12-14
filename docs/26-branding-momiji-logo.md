# Branding MANABI: logo momiji 学び dan favicon baru

## Logo
- Simbol: kotak merah membulat (rx 23, gradasi #E31C1C ke #9C0303) dengan daun momiji putih 7 kelopak dan 学び di tengah.
- Vektor `public/brand/manabi-mark.svg` di-trace (potrace) dari artwork "Red Maple Leaf Learning Icon" yang disetujui antonio. Tulisan 学び ikut menjadi outline, jadi tajam di semua ukuran dan tidak bergantung font perangkat. Bukan gambar raster.
- Logo horizontal `public/brand/manabi-logo-horizontal.svg` (simbol kiri, garis pemisah, MANABI serif, tagline 学び続ける、成長する). Teksnya outline dari Noto Serif JP Bold (lisensi SIL OFL, boleh dipakai untuk logo).
- Satu komponen: `src/components/brand/manabi-logo.tsx` (`ManabiLogo` size sm/md/lg, `ManabiMark`). Token ukuran `--mnb-*` di `.manabi-logo` (globals.css), responsif dan punya warna dark mode.

## Pemakaian
- Sidebar (semua halaman aplikasi lewat AppShell): profil pengguna di paling atas (nama dan email asli dari sesi, membuka menu akun), logo horizontal tepat di bawahnya. Menu, ikon, active merah, dan ornamen momiji line-art di bawah tidak berubah.
- Login dan register: logo horizontal ukuran lg menggantikan emblem vertikal lama.
- Topbar: avatar menu akun hanya tampil di layar kecil (di desktop sudah ada di sidebar).

## Favicon dan metadata
- `/favicon.ico` (16/32/48, file `src/app/favicon.ico`, wajib di root).
- `public/brand/`: favicon.svg, favicon-96x96.png, apple-touch-icon.png (180, full bleed), icon-192.png, icon-512.png, icon-maskable-512.png, og-image.jpg (1200x630).
- `layout.tsx`: metadata icons, apple, openGraph/twitter images, viewport themeColor #C9232B, JSON-LD image. `manifest.ts` memakai ikon brand + maskable.
- Setelah deploy: Google Search Console > URL Inspection untuk https://manabi.nexstudio.id/ lalu Request indexing. Pembaruan favicon di hasil Google tidak instan.

## Dihapus
- public/brand/manabi-emblem.webp, public/brand/manabi-mark.png, public/icons/*, src/app/icon.png, src/app/apple-icon.png, src/app/opengraph-image.jpg, komponen SVG logo Fuji lama.

## Tidak berubah
- Data, API, database, auth, navigasi, business logic.

## Tes
- `e2e/branding.mjs` 45/45, `e2e/login.mjs` 43/43, `e2e/dashboard.mjs` 22/22. tsc dan eslint bersih.
