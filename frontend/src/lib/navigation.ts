import {
  BarChart3,
  BookA,
  BookOpen,
  BookOpenText,
  Bot,
  CalendarCheck,
  ClipboardList,
  Database,
  FileUp,
  FolderOpen,
  GraduationCap,
  Layers,
  LayoutDashboard,
  LibraryBig,
  Route,
  Settings,
  SquareLibrary,
  Timer,
  type LucideIcon,
} from "lucide-react";

/**
 * Struktur sidebar MANABI (redesign Des 2026). Label diambil dari locale `nav.item.<id>` dan
 * `nav.group.<id>`, jadi ikut language switcher. Href selalu route yang benar-benar ada.
 *
 * `match` berisi prefix route lain yang ikut membuat menu itu aktif, misalnya Learning Center juga
 * aktif di /cards (Kosakata & Kanji) karena fitur itu sekarang diakses dari dalam Learning Center.
 */
export type NavLink = {
  id: string;
  href: string;
  icon: LucideIcon;
  match?: string[];
  /** Hanya tampil untuk role admin dari sesi backend. Hanya UX: backend tetap menolak API admin (403). */
  adminOnly?: boolean;
};

export type NavGroup = {
  id: string;
  icon: LucideIcon;
  defaultOpen: boolean;
  items: NavLink[];
};

export type NavEntry = ({ kind: "link" } & NavLink) | ({ kind: "group" } & NavGroup);

export const NAV: NavEntry[] = [
  { kind: "link", id: "dashboard", href: "/dashboard", icon: LayoutDashboard },
  {
    kind: "group",
    id: "studioClass",
    icon: GraduationCap,
    defaultOpen: true,
    items: [
      // Practice Center di-rename menjadi Learning Center. Choukai Studio (/practice/choukai) dan
      // Kosakata & Kanji (/cards) diakses dari dalamnya.
      { id: "learning", href: "/practice", icon: BookOpen, match: ["/cards"] },
      // Learning Materials: materi yang ditransfer dari Question Bank, pilih level + kategori, Start Learning
      { id: "learningMaterials", href: "/practice/materials", icon: Layers },
      { id: "exam", href: "/exam", icon: ClipboardList },
      { id: "mockExam", href: "/mock-exam", icon: Timer },
    ],
  },
  { kind: "link", id: "sensei", href: "/tutor", icon: Bot },
  {
    kind: "group",
    id: "library",
    icon: LibraryBig,
    defaultOpen: true,
    items: [
      { id: "grammar", href: "/grammar", icon: BookOpenText },
      { id: "vocabulary", href: "/library/vocabulary", icon: BookA },
      { id: "kanji", href: "/library/kanji", icon: SquareLibrary },
    ],
  },
  {
    kind: "group",
    id: "resources",
    icon: FolderOpen,
    defaultOpen: false,
    items: [
      // Content Studio (admin) -> Save -> Question Bank (admin, sumber kanonik) -> transfer terpisah ke
      // Learning Materials (Learning Center) dan Media Library (dashboard analitik baca-saja, semua user).
      // Route lama /import, /grammar/import, /media/chokai tetap ada (admin) dan menyorot Content Studio.
      // /questions (daftar soal + bookmark learner) tetap ada tanpa menu agar fitur bookmark tidak hilang.
      {
        id: "contentStudio",
        href: "/resources/content-studio",
        icon: FileUp,
        adminOnly: true,
        match: ["/import", "/grammar/import", "/media/chokai"],
      },
      { id: "questionBank", href: "/resources/question-bank", icon: Database, adminOnly: true },
      { id: "media", href: "/media", icon: BarChart3, match: ["/resources/media-library"] },
    ],
  },
  {
    kind: "group",
    id: "journey",
    icon: Route,
    defaultOpen: true,
    items: [
      { id: "analytics", href: "/analytics", icon: BarChart3 },
      { id: "planner", href: "/planner", icon: CalendarCheck },
    ],
  },
];

export const NAV_SETTINGS: NavLink = { id: "settings", href: "/settings", icon: Settings };

const under = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`);

/** Aktif bila path sama atau berada di bawah href (nested route), atau di bawah salah satu `match`. */
export function isNavActive(path: string, link: NavLink): boolean {
  // /media/chokai milik Content Studio, jadi Media Library tidak ikut aktif di sana
  if (link.id === "media" && under(path, "/media/chokai")) return false;
  // Learning Materials (/practice/materials) punya menu sendiri, jadi Learning Center tidak ikut aktif di sana
  if (link.id === "learning" && under(path, "/practice/materials")) return false;
  return [link.href, ...(link.match ?? [])].some((p) => under(path, p));
}

/** Menu sesuai role sesi. Grup yang kosong setelah difilter disembunyikan. */
export function navFor(role: string | undefined): NavEntry[] {
  const isAdmin = role === "admin";
  return NAV.flatMap((e): NavEntry[] => {
    if (e.kind === "link") return e.adminOnly && !isAdmin ? [] : [e];
    const items = e.items.filter((l) => !l.adminOnly || isAdmin);
    return items.length ? [{ ...e, items }] : [];
  });
}
