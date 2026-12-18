import { SakuraPetals } from "@/components/auth/japan-scene";
import { cn } from "@/lib/utils";
import { Fireworks } from "./fireworks";
import { MomijiCanopy, MomijiLeaves } from "./momiji-leaves";
import { ScrollAway } from "./scroll-away";
import { Snowfall } from "./snowfall";

/**
 * Latar pemandangan MANABI yang bisa dipakai ulang di halaman mana pun.
 *
 * Cara pakai di sebuah halaman:
 *   <div className="manabi-glass">            // kartu jadi kaca + topbar transparan
 *     <SceneBackdrop theme="momiji" />        // atau "sakura"
 *     ...konten...
 *   </div>
 *
 * Menambah tema baru cukup dengan satu entri di THEMES (gambar di public/, posisi, lapisan
 * pastel, dan jenis partikel). Semua lapisan fixed di belakang konten (-z-10), aria-hidden,
 * pointer-events none. Animasi mati saat prefers-reduced-motion.
 */
export type SceneTheme = "sakura" | "momiji" | "winter" | "hanabi" | "shinkansen" | "torii" | "kyoto-festival" | "fuji-koi" | "gion" | "samurai" | "tutor-momiji" | "omatsuri" | "winter-momiji" | "media-fuji" | "hanabi-river" | "nara-spring" | "kanji-shrine" | "oshogatsu" | "four-seasons" | "fuji-temple" | "gion-festival" | "samurai-torii" | "tutor-autumn" | "winter-village" | "hatsumode-night" | "learning-fuji" | "momiji-dashboard";

type ThemeConfig = {
  image: string;
  /** Kelas posisi/ukuran gambar (Tailwind). */
  imageClass: string;
  /** Lapisan pastel di atas gambar agar teks tetap terbaca (terang dan gelap). */
  overlayClass: string;
  base: string;
  particles: "petals" | "leaves" | "snow" | "hanabi";
  /** Jumlah daun momiji tambahan di atas salju (hanya untuk particles "snow"). */
  leaves?: number;
  count: number;
  /** Kelopak sakura tambahan (dipakai tema hanabi). */
  petals?: number;
  /** Gambar ikut ter-scroll ke atas (hanya untuk bagian atas halaman), bukan diam di belakang. */
  scrollAway?: boolean;
  /** Kelas kotak untuk daun momiji diam (MomijiCanopy), biasanya sama dengan kotak gambar. */
  canopyClass?: string;
};

const THEMES: Record<SceneTheme, ThemeConfig> = {
  // Sakura: aset login, dicerminkan supaya Fuji dan pagoda tampil di atas dan area kabut
  // (bekas kartu login) jatuh di kiri yang paling tertutup lapisan pastel.
  sakura: {
    image: "/auth/manabi-japan-background.webp",
    imageClass: "-scale-x-100 bg-[length:auto_150%] bg-[58%_75%]",
    overlayClass:
      "bg-[linear-gradient(90deg,rgb(255_247_250/0.66)_0%,rgb(255_247_250/0.32)_40%,rgb(255_247_250/0.12)_100%),linear-gradient(180deg,rgb(255_247_250/0.06)_0%,rgb(255_247_250/0.18)_35%,rgb(255_247_250/0.5)_100%)] dark:bg-[linear-gradient(90deg,rgb(20_20_31/0.78),rgb(20_20_31/0.62)),linear-gradient(180deg,rgb(20_20_31/0.1),rgb(20_20_31/0.4))]",
    base: "bg-[#f8edf2] dark:bg-[#17161d]",
    particles: "petals",
    count: 18,
  },
  // Momiji: ilustrasi musim gugur dari antonio (strip sidebar yang ikut tergambar sudah dipotong).
  momiji: {
    image: "/themes/momiji-background.webp",
    imageClass: "bg-cover bg-[58%_center] md:bg-center",
    overlayClass:
      "bg-[linear-gradient(90deg,rgb(255_248_245/0.32),rgb(255_248_245/0.1)_52%,rgb(255_248_245/0.18)),linear-gradient(180deg,rgb(255_247_243/0.1),rgb(255_247_243/0.3))] dark:bg-[linear-gradient(90deg,rgb(22_17_20/0.8),rgb(22_17_20/0.64)),linear-gradient(180deg,rgb(22_17_20/0.1),rgb(22_17_20/0.4))]",
    base: "bg-[#f6e8e3] dark:bg-[#1a1416]",
    particles: "leaves",
    count: 26,
  },
  // Musim dingin (Kanji Library): gambar bersih dari antonio. Bagian atas dibiarkan jernih
  // (Fuji, pagoda, jembatan), makin ke bawah makin putih salju #EAF1FA agar panel terbaca.
  winter: {
    image: "/themes/winter-background.webp",
    imageClass: "bg-cover bg-[62%_top] md:bg-[center_top]",
    overlayClass:
      "bg-[linear-gradient(180deg,rgb(234_241_250/0)_0%,rgb(234_241_250/0.12)_30%,rgb(234_241_250/0.42)_60%,rgb(234_241_250/0.62)_100%)] dark:bg-[linear-gradient(90deg,rgb(15_20_32/0.74),rgb(15_20_32/0.6)),linear-gradient(180deg,rgb(15_20_32/0.1),rgb(15_20_32/0.45))]",
    base: "bg-[#eaf1fa] dark:bg-[#131824]",
    particles: "snow",
    count: 84,
  },
  // Hanabi (Grammar Library): festival kembang api malam musim panas, gambar dari antonio.
  // Gambar tidak dianimasikan. Lapisan navy tipis menjaga teks putih di judul tetap terbaca.
  hanabi: {
    image: "/themes/hanabi-background.webp",
    imageClass: "bg-cover bg-[60%_center] md:bg-center",
    overlayClass:
      "bg-[linear-gradient(90deg,rgb(7_19_44/0.14),rgb(8_23_51/0.04)_55%,rgb(8_23_51/0.08)),linear-gradient(180deg,rgb(5_17_43/0.12),rgb(5_17_43/0.26))] dark:bg-[linear-gradient(180deg,rgb(5_12_30/0.42),rgb(5_12_30/0.58))]",
    base: "bg-[#0b1c3d]",
    particles: "hanabi",
    count: 9,
    petals: 16,
  },
  // Shinkansen (Media Library): stasiun sakura sore hari, gambar bersih dari antonio.
  // Atur crop di imageClass: angka pertama = posisi horizontal (0% kiri, 100% kanan).
  // Di HP digeser ke 72% supaya hidung kereta tetap terlihat. Kabut putih tipis di kiri
  // atas hanya untuk keterbacaan judul, bukan lapisan putih tebal.
  shinkansen: {
    image: "/themes/shinkansen-background.webp",
    imageClass: "bg-cover bg-[72%_center] md:bg-center",
    overlayClass:
      "bg-[radial-gradient(ellipse_62%_34%_at_30%_9%,rgb(255_255_255/0.86),rgb(255_255_255/0.5)_45%,rgb(255_255_255/0)_75%),linear-gradient(90deg,rgb(248_250_255/0.18)_0%,rgb(248_250_255/0.04)_55%,rgb(248_250_255/0.02)_100%)] dark:bg-[linear-gradient(90deg,rgb(16_20_32/0.76),rgb(16_20_32/0.6)),linear-gradient(180deg,rgb(16_20_32/0.1),rgb(16_20_32/0.45))]",
    base: "bg-[#dce8f8] dark:bg-[#141a26]",
    particles: "petals",
    count: 22,
  },
  // Torii Kyoto (Document Import): lorong torii musim gugur, gambar bersih dari antonio.
  // Gambar jadi fokus utama, jadi lapisan di atasnya hanya bayangan tipis (bukan putih tebal).
  // Crop: angka pertama imageClass = posisi horizontal. Di HP 64% supaya deretan torii terlihat.
  torii: {
    image: "/themes/torii-background.webp",
    imageClass: "bg-cover bg-[64%_center] md:bg-center",
    overlayClass:
      "bg-[linear-gradient(180deg,rgb(18_25_34/0.14),rgb(18_25_34/0.06)_42%,rgb(18_25_34/0.16))] dark:bg-[linear-gradient(180deg,rgb(14_16_22/0.6),rgb(14_16_22/0.5)_42%,rgb(14_16_22/0.66))]",
    base: "bg-[#8d6047] dark:bg-[#1a1412]",
    particles: "leaves",
    count: 24,
  },
  // Festival Kyoto (Question Bank): jalan festival dengan lentera, pagoda, dan pejalan ber-yukata.
  // Sementara dibuat dari mockup antonio (sidebar dipotong, area UI yang ikut tergambar diubah jadi
  // kabut). Ganti file ini saat versi bersih tersedia, posisi dan lapisan tidak perlu diubah.
  "kyoto-festival": {
    image: "/themes/kyoto-festival-background.webp",
    imageClass: "bg-cover bg-[86%_center] md:bg-center",
    overlayClass:
      "bg-[linear-gradient(90deg,rgb(255_246_240/0.34),rgb(255_246_240/0.12)_60%,rgb(255_246_240/0)),linear-gradient(180deg,rgb(255_246_240/0.04),rgb(255_246_240/0.22))] dark:bg-[linear-gradient(90deg,rgb(24_17_19/0.8),rgb(24_17_19/0.64)),linear-gradient(180deg,rgb(24_17_19/0.1),rgb(24_17_19/0.42))]",
    base: "bg-[#f5e3dc] dark:bg-[#1a1315]",
    particles: "leaves",
    count: 22,
  },
  // Fuji & kolam koi musim gugur (Question Bank): sementara dibuat dari mockup antonio (area kartu judul,
  // tombol, dan profil yang ikut tergambar diubah jadi kabut ivory). Ganti file ini saat versi bersih tersedia.
  // Gradasi sama dengan omatsuri (Kosakata & Kanji): gambar di atas lalu memudar ke ivory #FFF7F0.
  // Animasi hanya daun momiji (sesuai permintaan antonio, tanpa ikan atau riak air).
  "fuji-koi": {
    image: "/themes/fuji-koi-background.webp",
    imageClass: "bg-[length:auto_320px] bg-[60%_top] sm:bg-[length:auto_380px] lg:bg-[length:100%_auto] lg:bg-[center_top]",
    overlayClass:
      "bg-[linear-gradient(180deg,rgb(255_247_240/0)_0px,rgb(255_247_240/0.06)_150px,rgb(255_247_240/0.62)_250px,rgb(255_247_240/0.95)_300px,#fff7f0_320px)] sm:bg-[linear-gradient(180deg,rgb(255_247_240/0)_0px,rgb(255_247_240/0.06)_180px,rgb(255_247_240/0.62)_300px,rgb(255_247_240/0.95)_360px,#fff7f0_380px)] lg:bg-[linear-gradient(180deg,rgb(255_247_240/0)_0vw,rgb(255_247_240/0.04)_12vw,rgb(255_247_240/0.55)_16vw,rgb(255_247_240/0.9)_19vw,#fff7f0_21vw)] dark:bg-[linear-gradient(180deg,rgb(24_15_18/0.55),rgb(24_15_18/0.8)_40%,#181012_62%)]",
    base: "bg-[#fff7f0] dark:bg-[#181012]",
    particles: "leaves",
    count: 18,
  },
  // Gion Matsuri (Practice Center): "practice-center-gion-background" dari antonio, gambar bersih
  // (momiji, furin, pagoda, hoko float, pengunjung ber-kimono). Gradasi dan warna dasar disamakan dengan
  // tema omatsuri (Kosakata & Kanji): gambar di bagian atas lalu memudar ke ivory #FFF7F0.
  // Desktop digeser naik 9vw supaya float dan pagoda tampil utuh di atas panel, tidak tertutup.
  gion: {
    image: "/themes/practice-center-gion-background.webp",
    imageClass:
      "bg-[length:auto_440px] bg-[74%_top] sm:bg-[length:auto_560px] sm:bg-[72%_top] lg:bg-[length:100%_auto] lg:bg-[center_-9vw]",
    overlayClass:
      "bg-[linear-gradient(180deg,rgb(255_247_240/0)_0px,rgb(255_247_240/0.06)_170px,rgb(255_247_240/0.62)_320px,rgb(255_247_240/0.95)_410px,#fff7f0_440px)] sm:bg-[linear-gradient(180deg,rgb(255_247_240/0)_0px,rgb(255_247_240/0.06)_230px,rgb(255_247_240/0.62)_410px,rgb(255_247_240/0.95)_520px,#fff7f0_560px)] lg:bg-[linear-gradient(180deg,rgb(255_247_240/0)_0vw,rgb(255_247_240/0.04)_24vw,rgb(255_247_240/0.55)_31vw,rgb(255_247_240/0.9)_38vw,#fff7f0_44vw)] dark:bg-[linear-gradient(180deg,rgb(24_15_18/0.55),rgb(24_15_18/0.8)_40%,#181012_62%)]",
    base: "bg-[#fff7f0] dark:bg-[#181012]",
    particles: "leaves",
    count: 14,
  },
  // Samurai di danau torii musim gugur (Mock Examination): "Samurai at the Autumn Torii Lake" dari
  // antonio, gambar bersih. Sesuai mockup, pemandangan hanya di sekitar 30% atas (pagoda, Fuji, torii,
  // samurai), lalu memudar ke ivory #FFF7F0 seperti Kosakata & Kanji agar panel ujian tenang.
  samurai: {
    image: "/themes/samurai-background.webp",
    imageClass:
      "bg-[length:auto_440px] bg-[72%_top] sm:bg-[length:auto_560px] lg:bg-[length:100%_auto] lg:bg-[center_-150px]",
    // Gradasi dan warna dasar sama dengan tema omatsuri (Kosakata & Kanji): memudar ke ivory #FFF7F0.
    overlayClass:
      "bg-[linear-gradient(180deg,rgb(255_247_240/0)_0px,rgb(255_247_240/0.06)_170px,rgb(255_247_240/0.62)_320px,rgb(255_247_240/0.95)_410px,#fff7f0_440px)] sm:bg-[linear-gradient(180deg,rgb(255_247_240/0)_0px,rgb(255_247_240/0.06)_230px,rgb(255_247_240/0.62)_410px,rgb(255_247_240/0.95)_520px,#fff7f0_560px)] lg:bg-[linear-gradient(180deg,rgb(255_247_240/0)_0%,rgb(255_247_240/0.04)_24%,rgb(255_247_240/0.55)_42%,rgb(255_247_240/0.9)_54%,#fff7f0_64%)] dark:bg-[linear-gradient(180deg,rgb(24_15_18/0.55),rgb(24_15_18/0.8)_40%,#181012_62%)]",
    base: "bg-[#fff7f0] dark:bg-[#181012]",
    particles: "leaves",
    count: 14,
  },

  // Momiji danau (AI Tutor): lanskap musim gugur dari antonio (Fuji, kastel, pagoda, torii, danau,
  // jembatan merah). Kiri sudah berkabut, kanan tajam. Kabut ivory tipis di kiri saja agar teks terbaca.
  "tutor-momiji": {
    image: "/themes/tutor-momiji-background.webp",
    imageClass: "bg-cover bg-[70%_center] lg:bg-center",
    overlayClass:
      "bg-[linear-gradient(90deg,rgb(255_239_238/0.5)_0%,rgb(255_239_238/0.24)_38%,rgb(255_239_238/0.04)_100%)] dark:bg-[linear-gradient(90deg,rgb(20_16_24/0.86),rgb(20_16_24/0.5),rgb(20_16_24/0.2))]",
    base: "bg-[#f8eef0] dark:bg-[#17141b]",
    particles: "leaves",
    count: 20,
  },
  // Omatsuri Odori (Kosakata & Kanji): festival bon odori malam musim gugur dari antonio. Sesuai
  // mockup, gambar hanya mengisi bagian atas halaman (judul di atas kabut kiri bawaan gambar), lalu
  // memudar ke ivory supaya statistik, kartu, dan daftar di bawahnya tetap terbaca.
  omatsuri: {
    image: "/themes/omatsuri-background.webp",
    imageClass: "bg-[length:auto_440px] bg-[66%_top] sm:bg-[length:auto_560px] lg:bg-[length:100%_auto] lg:bg-[center_top]",
    overlayClass:
      "bg-[linear-gradient(180deg,rgb(255_247_240/0)_0px,rgb(255_247_240/0.06)_150px,rgb(255_247_240/0.62)_300px,rgb(255_247_240/0.95)_400px,#fff7f0_440px)] sm:bg-[linear-gradient(180deg,rgb(255_247_240/0)_0px,rgb(255_247_240/0.06)_200px,rgb(255_247_240/0.62)_390px,rgb(255_247_240/0.95)_510px,#fff7f0_560px)] lg:bg-[linear-gradient(180deg,rgb(255_247_240/0)_0%,rgb(255_247_240/0.04)_22%,rgb(255_247_240/0.55)_40%,rgb(255_247_240/0.9)_52%,#fff7f0_64%)] dark:bg-[linear-gradient(180deg,rgb(24_15_18/0.55),rgb(24_15_18/0.8)_40%,#181012_62%)]",
    base: "bg-[#fff7f0] dark:bg-[#181012]",
    particles: "leaves",
    count: 14,
  },
  // Desa salju momiji (Document Import): "Snowy Momiji Village with Torii Gate" dari antonio, gambar
  // bersih. Kiri dan tengah sudah berkabut bawaan gambar, desa, jembatan, dan torii di kanan tetap tajam.
  // Lapisan ivory tipis di kiri saja supaya teks terbaca. Salju turun ditambah sedikit daun momiji.
  "winter-momiji": {
    image: "/themes/winter-momiji-background.webp",
    imageClass: "bg-cover bg-[72%_center] lg:bg-center",
    overlayClass:
      "bg-[linear-gradient(180deg,rgb(255_246_240/0.5),rgb(255_246_240/0.3)_45%,rgb(255_246_240/0.42))] md:bg-[radial-gradient(ellipse_48%_36%_at_30%_14%,rgb(255_246_240/0.55),transparent_75%),linear-gradient(90deg,rgb(255_246_240/0.42)_0%,rgb(255_246_240/0.22)_45%,rgb(255_246_240/0.04)_78%,rgb(255_246_240/0)_100%)] dark:bg-[linear-gradient(90deg,rgb(24_17_20/0.86),rgb(24_17_20/0.62)),linear-gradient(180deg,rgb(24_17_20/0.1),rgb(24_17_20/0.42))]",
    base: "bg-[#fff7f0] dark:bg-[#181012]",
    particles: "snow",
    count: 46,
    leaves: 8,
  },
  // Fuji momiji (Media Library): "Autumn Serenity Over Mount Fuji" dari antonio, gambar bersih.
  // Permintaan antonio: background penuh dan diam, 40% atas pemandangan tajam, 60% bawah bagian
  // berkabut alami dari gambar. Warna lain tetap mengikuti Kosakata & Kanji. Kabut ivory tipis di
  // kiri atas hanya untuk keterbacaan judul, lalu memudar halus mulai 40% tinggi layar.
  "media-fuji": {
    image: "/themes/media-fuji-momiji-background.webp",
    imageClass: "bg-cover bg-[64%_top] lg:bg-[center_top]",
    overlayClass:
      "bg-[radial-gradient(ellipse_46%_26%_at_24%_27%,rgb(255_247_240/0.88),rgb(255_247_240/0.55)_50%,rgb(255_247_240/0)_80%),linear-gradient(180deg,rgb(255_247_240/0)_0%,rgb(255_247_240/0.04)_38%,rgb(255_247_240/0.3)_52%,rgb(255_247_240/0.45)_100%)] dark:bg-[linear-gradient(180deg,rgb(24_15_18/0.5),rgb(24_15_18/0.72)_40%,rgb(24_15_18/0.86)_100%)]",
    base: "bg-[#fff7f0] dark:bg-[#181012]",
    particles: "leaves",
    count: 16,
  },
  // Hanabi tepi sungai (Grammar Library): "omatsuri-hanabi-background" dari antonio, gambar bersih.
  // Permintaan antonio: background penuh dan diam, 40% atas pemandangan festival tajam (kembang api,
  // lentera, jembatan, pengunjung ber-yukata, pagoda), 60% bawah bagian blur alami untuk konten.
  // Warna lain mengikuti Kosakata & Kanji. Bagian blur dilembutkan tipis ke ivory supaya nyaman dibaca.
  "hanabi-river": {
    image: "/themes/grammar-hanabi-river-background.webp",
    imageClass: "bg-cover bg-[30%_top] lg:bg-[center_top]",
    overlayClass:
      "bg-[linear-gradient(180deg,rgb(255_247_240/0)_0%,rgb(255_247_240/0.02)_36%,rgb(255_247_240/0.32)_50%,rgb(255_247_240/0.5)_100%)] dark:bg-[linear-gradient(180deg,rgb(24_15_18/0.3),rgb(24_15_18/0.62)_40%,rgb(24_15_18/0.84)_100%)]",
    base: "bg-[#2a2440] dark:bg-[#181012]",
    particles: "hanabi",
    count: 6,
    petals: 10,
  },
  // Taman Nara musim semi (Master Kotoba): rusa, pagoda lima tingkat, kuil, sakura dan momiji.
  // FALLBACK: disusun dari mockup antonio (sidebar dipotong, kotak UI ditambal), ganti jika ada gambar bersih.
  // Aturan antonio: 40% atas pemandangan tajam tanpa panel, 60% bawah blur bertahap sebagai dasar konten.
  "nara-spring": {
    image: "/themes/nara-spring-background.webp",
    imageClass: "bg-cover bg-[64%_top] lg:bg-[center_top]",
    overlayClass:
      "bg-[linear-gradient(180deg,rgb(255_247_240/0)_0%,rgb(255_247_240/0.02)_34%,rgb(255_247_240/0.38)_48%,rgb(255_247_240/0.62)_100%)] dark:bg-[linear-gradient(180deg,rgb(24_15_18/0.3),rgb(24_15_18/0.62)_40%,rgb(24_15_18/0.84)_100%)]",
    base: "bg-[#fff7f0] dark:bg-[#181012]",
    particles: "petals",
    count: 18,
  },
  // Kuil Shinto musim gugur (Kanji Library): "kanji-shrine-background" dari antonio, gambar bersih.
  // Aturan antonio: 40% atas tajam (pendeta Shinto menulis kanji harus tetap terlihat), 60% bawah blur
  // bawaan gambar sebagai dasar konten. Di desktop gambar mulai setelah sidebar (var(--sb-width)) dengan lebar
  // penuh, jadi pendeta, torii, Fuji, dan pagoda tampil utuh. Di HP digeser ke kiri (16%) agar pendeta terlihat.
  // Ujung bawah gambar dimask supaya menyatu dengan ivory #FFF7F0 seperti Kosakata & Kanji.
  "kanji-shrine": {
    image: "/themes/kanji-shrine-background.webp",
    imageClass:
      "bottom-auto h-[400px] bg-cover bg-[16%_top] [mask-image:linear-gradient(180deg,#000_72%,transparent)] sm:h-[500px] lg:left-[var(--sb-width)] lg:h-auto lg:aspect-[1672/941] lg:bg-[left_top] lg:[mask-image:linear-gradient(180deg,#000_70%,transparent)]",
    overlayClass:
      "bg-[linear-gradient(180deg,rgb(255_247_240/0)_0%,rgb(255_247_240/0)_30%,rgb(255_247_240/0.3)_48%,rgb(255_247_240/0.5)_100%)] dark:bg-[linear-gradient(180deg,rgb(24_15_18/0.3),rgb(24_15_18/0.62)_40%,rgb(24_15_18/0.84)_100%)]",
    base: "bg-[#fff7f0] dark:bg-[#181012]",
    particles: "leaves",
    count: 14,
  },
  // Oshogatsu (Study Planner): "oshogatsu-study-planner-background" dari antonio (ema 謹賀新年,
  // jam tengah malam, Fuji, torii, pagoda, kembang api). Aturan antonio: 40% atas pemandangan tajam tanpa panel,
  // 60% bawah bagian blur bawaan gambar sebagai dasar konten. Warna lain ikut Kosakata & Kanji.
  // Versi sementara: langit digelapkan jadi malam, kontras dan saturasi diturunkan (lentera tetap hangat),
  // partikel diganti daun momiji. Pohon di gambar masih bunga, ganti file ini saat gambar momiji baru tersedia.
  // Seperti kanji-shrine, di desktop gambar mulai setelah sidebar (var(--sb-width)) dengan lebar penuh supaya ema dan
  // kaligrafinya tidak tertutup sidebar. Bagian tajam gambar (55% tinggi gambar) jatuh di sekitar 40% layar.
  // Judul halaman diletakkan tepat di bawahnya, di area blur.
  oshogatsu: {
    image: "/themes/oshogatsu-background.webp",
    imageClass:
      "bottom-auto h-[380px] bg-cover bg-[18%_top] [mask-image:linear-gradient(180deg,#000_70%,transparent)] sm:h-[500px] lg:left-[var(--sb-width)] lg:h-auto lg:aspect-[1672/941] lg:bg-[left_top] lg:[mask-image:linear-gradient(180deg,#000_72%,transparent)]",
    overlayClass:
      "bg-[linear-gradient(180deg,rgb(255_247_240/0)_0%,rgb(255_247_240/0)_32%,rgb(255_247_240/0.3)_48%,rgb(255_247_240/0.55)_100%)] dark:bg-[linear-gradient(180deg,rgb(24_15_18/0.3),rgb(24_15_18/0.62)_40%,rgb(24_15_18/0.84)_100%)]",
    base: "bg-[#fff7f0] dark:bg-[#181012]",
    particles: "leaves",
    count: 18,
  },
  // Empat musim Jepang (Dashboard): panorama bersih dari antonio (sakura, hydrangea, Fuji, jembatan merah,
  // momiji, pagoda bersalju). Hanya lapisan latar: ~35% atas panorama, ~65% bawah ivory.
  // Ukuran, posisi dan fade diatur lewat token --scene-* di .manabi-four-seasons-scene (globals.css).
  "four-seasons": {
    image: "/themes/four-seasons-background.webp",
    imageClass: "manabi-four-seasons-scene",
    overlayClass: "manabi-four-seasons-fade",
    base: "bg-[#fff8f1] dark:bg-[#181012]",
    particles: "petals",
    count: 0,
    scrollAway: true,
  },
  // Dashboard Momiji (desain yang disetujui Des 2026): panorama empat musim yang sama (Fuji, danau, jembatan merah,
  // pagoda, rumah bersalju) sebagai pita di atas area konten, ditambah rumpun daun momiji diam di tepi atas dan kanan.
  // Kanvas di bawahnya putih bersih. Ukuran, crop dan fade diatur token --home-scene-* di .manabi-home-scene (globals.css).
  "momiji-dashboard": {
    image: "/themes/four-seasons-background.webp",
    imageClass: "manabi-home-scene",
    overlayClass: "manabi-home-scene manabi-home-fade",
    canopyClass: "manabi-home-scene manabi-home-canopy",
    base: "bg-white dark:bg-[#151113]",
    particles: "leaves",
    count: 8,
    scrollAway: true,
  },
  // Analytics: "Autumn Fuji Temple" bersih dari antonio. Gambar dirancang selebar layar: ~40% atas
  // pemandangan (Fuji, pagoda, kuil, jembatan, lampion), bawahnya kabut krem dengan seigaiha dan momiji.
  // Posisi dan proporsi diatur lewat token --an-scene-* di .manabi-analytics-scene (globals.css).
  "fuji-temple": {
    image: "/themes/fuji-temple-background.webp",
    imageClass: "manabi-analytics-scene",
    overlayClass: "manabi-analytics-fade",
    base: "bg-[#fde7e0] dark:bg-[#1a1214]",
    particles: "leaves",
    count: 12,
    scrollAway: true,
  },
  // Learning Center (desain MANABI Design System): gambar "Autumn Fuji Temple" yang sama dengan Analytics, tapi
  // hanya sebagai pita pemandangan di kanan atas yang memudar ke krem (mask) supaya judul, tab dan panel tetap
  // terbaca. Ukuran dan fade diatur di .manabi-lc-scene (globals.css).
  "learning-fuji": {
    image: "/themes/fuji-temple-background.webp",
    imageClass: "manabi-lc-scene",
    overlayClass: "manabi-lc-fade",
    base: "bg-[#fcf4ef] dark:bg-[#1a1214]",
    particles: "leaves",
    count: 8,
    scrollAway: true,
  },
  // Practice Center: "Dreamy Japanese Riverside Festival Panorama" bersih dari antonio (momiji, furin,
  // sungai, jembatan, pagoda, kereta festival, pengunjung berkimono). ~40% atas pemandangan, bawahnya
  // kabut krem dengan seigaiha. Posisi diatur lewat token --pc-scene-* di .manabi-practice-scene (globals.css).
  "gion-festival": {
    image: "/themes/gion-festival-background.webp",
    imageClass: "manabi-practice-scene",
    overlayClass: "manabi-practice-fade",
    base: "bg-[#fbe6de] dark:bg-[#1a1214]",
    particles: "leaves",
    count: 10,
    scrollAway: true,
  },
  // Mock Examination: "manabi-mock-exam-background" bersih dari antonio (momiji, pagoda, Fuji, torii di
  // danau berkabut, samurai di kanan). ~45% atas pemandangan, bawahnya kabut peach dengan seigaiha.
  // Posisi diatur lewat token --mx-scene-* di .manabi-mock-scene (globals.css).
  "samurai-torii": {
    image: "/themes/samurai-torii-background.webp",
    imageClass: "manabi-mock-scene",
    overlayClass: "manabi-mock-fade",
    base: "bg-[#fbe5dc] dark:bg-[#1a1214]",
    particles: "leaves",
    count: 10,
    scrollAway: true,
  },
  // AI Tutor (Momiji musim gugur, gambar bersih dari antonio): pemandangan di ~45% atas gambar, kabut
  // dan seigaiha di bawahnya. Gambar menutupi area konten (di kanan sidebar), hero 40% duduk di atasnya.
  "tutor-autumn": {
    image: "/themes/tutor-autumn-background.webp",
    imageClass: "manabi-tutor-scene",
    overlayClass: "manabi-tutor-fade",
    base: "bg-[#fbe1d8] dark:bg-[#19121a]",
    particles: "leaves",
    count: 12,
    scrollAway: true,
  },
  // Document Import (desa salju momiji, gambar bersih "Snowy Japanese Village at Dawn" dari antonio):
  // pemandangan di ~45% atas gambar, kabut ivory-peach dan seigaiha di bawahnya. Salju halus + daun.
  "winter-village": {
    image: "/themes/winter-village-background.webp",
    imageClass: "manabi-import-scene",
    overlayClass: "manabi-import-fade",
    base: "bg-[#fbe6de] dark:bg-[#19131a]",
    particles: "snow",
    count: 36,
    leaves: 8,
    scrollAway: true,
  },
  // Study Planner (Hatsumode malam, gambar bersih "Midnight Shrine Celebration Under Maple Leaves" dari antonio).
  // Jam digital 00:00 di gambar asli sudah diganti jam analog dengan jarum tepat di angka 12 (permintaan antonio).
  // Pemandangan malam di ~48% atas gambar, kabut ivory-peach dan seigaiha di bawahnya.
  "hatsumode-night": {
    image: "/themes/hatsumode-night-background.webp",
    imageClass: "manabi-hatsumode-scene",
    overlayClass: "manabi-hatsumode-fade",
    base: "bg-[#fbe4da] dark:bg-[#180f14]",
    particles: "leaves",
    count: 12,
    scrollAway: true,
  },
};

export function SceneBackdrop({ theme }: { theme: SceneTheme }) {
  const t = THEMES[theme];
  return (
    <div aria-hidden data-scene={theme} className={cn("pointer-events-none fixed inset-0 -z-10 overflow-hidden", t.base)}>
      {t.scrollAway ? (
        <ScrollAway>
          <div className={cn("absolute inset-0 bg-no-repeat", t.imageClass)} style={{ backgroundImage: `url(${t.image})` }} />
          <div className={cn("absolute inset-0", t.overlayClass)} />
          {t.canopyClass && <MomijiCanopy className={t.canopyClass} />}
        </ScrollAway>
      ) : (
        <>
          <div className={cn("absolute inset-0 bg-no-repeat", t.imageClass)} style={{ backgroundImage: `url(${t.image})` }} />
          <div className={cn("absolute inset-0", t.overlayClass)} />
        </>
      )}
      <div className={cn("absolute inset-0", t.particles === "hanabi" ? "opacity-90 dark:opacity-70" : "opacity-85 dark:opacity-35")}>
        {t.particles === "hanabi" ? (
          <>
            <Fireworks count={t.count} />
            <SakuraPetals className="z-0" count={t.petals ?? 0} />
          </>
        ) : t.particles === "petals" ? (
          <SakuraPetals className="z-0" count={t.count} />
        ) : t.particles === "leaves" ? (
          <MomijiLeaves count={t.count} />
        ) : (
          <>
            <Snowfall count={t.count} />
            {t.leaves ? <MomijiLeaves count={t.leaves} /> : null}
          </>
        )}
      </div>
    </div>
  );
}
