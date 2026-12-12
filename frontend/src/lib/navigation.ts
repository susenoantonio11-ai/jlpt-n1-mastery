import {
  BarChart3,
  BookOpenText,
  Bot,
  CalendarCheck,
  FileUp,
  FolderOpen,
  BookA,
  SquareLibrary,
  Languages,
  LayoutDashboard,
  Library,
  NotebookPen,
  Settings,
  Timer,
  type LucideIcon,
} from "lucide-react";

export type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  phase: number; // phase roadmap saat modul ini diimplementasikan
  ready?: boolean; // true bila modul sudah berfungsi (label phase disembunyikan)
  group: "belajar" | "konten" | "evaluasi" | "akun";
};

export const NAV_ITEMS: NavItem[] = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard, phase: 1, group: "belajar" },
  { href: "/practice", label: "Practice Center", icon: NotebookPen, phase: 5, group: "belajar", ready: true },
  { href: "/mock-exam", label: "Mock Examination", icon: Timer, phase: 5, group: "belajar", ready: true },
  { href: "/tutor", label: "AI Tutor", icon: Bot, phase: 4, group: "belajar", ready: true },
  { href: "/questions", label: "Question Bank", icon: Library, phase: 2, group: "konten", ready: true },
  { href: "/import", label: "Document Import", icon: FileUp, phase: 3, group: "konten", ready: true },
  { href: "/cards", label: "Kosakata & Kanji", icon: Languages, phase: 7, group: "belajar", ready: true },
  { href: "/media", label: "Media Library", icon: FolderOpen, phase: 7, group: "konten", ready: true },
  { href: "/grammar", label: "Grammar Library", icon: BookOpenText, phase: 4, group: "konten", ready: true },
  { href: "/library/kanji", label: "Kanji Library", icon: SquareLibrary, phase: 8, group: "konten", ready: true },
  { href: "/library/vocabulary", label: "Kosakata Library", icon: BookA, phase: 8, group: "konten", ready: true },
  { href: "/analytics", label: "Analytics", icon: BarChart3, phase: 6, group: "evaluasi", ready: true },
  { href: "/planner", label: "Study Planner", icon: CalendarCheck, phase: 6, group: "evaluasi", ready: true },
  { href: "/settings", label: "Settings", icon: Settings, phase: 1, group: "akun" },
];

export const NAV_GROUP_LABEL: Record<NavItem["group"], string> = {
  belajar: "Belajar",
  konten: "Konten",
  evaluasi: "Evaluasi",
  akun: "Akun",
};
