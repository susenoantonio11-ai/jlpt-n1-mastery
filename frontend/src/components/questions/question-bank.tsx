"use client";

import { useSearchParams } from "next/navigation";
import { VkOrnaments } from "@/components/cards/vk-dashboard";
import { SceneBackdrop } from "@/components/theme/scene-backdrop";
import { FolderBrowser } from "./folder-browser";
import { QuestionList } from "./question-list";

// Parameter yang berarti user sedang melihat daftar soal, bukan halaman folder.
// Tautan lama seperti /questions?folder_id=... atau ?category=... tetap membuka daftar soal.
const LIST_KEYS = [
  "view",
  "section",
  "nc",
  "q",
  "page",
  "sort",
  "category",
  "grammar_id",
  "difficulty",
  "source_document_id",
  "folder_id",
  "tag",
  "bookmarked",
  "verification",
  "answer_origin",
  "ownership",
  "unanswered",
];

/** Question Bank: Question Bank → Folder → bagian ujian (Moji-goi, Bunpou, Dokkai, Choukai) → daftar soal. */
export function QuestionBank() {
  const params = useSearchParams();
  const listMode = LIST_KEYS.some((k) => params.has(k));
  return (
    <div className="manabi-glass manabi-omatsuri manabi-kyoto relative">
      <SceneBackdrop theme="fuji-koi" />
      <VkOrnaments />
      {listMode ? <QuestionList /> : <FolderBrowser />}
    </div>
  );
}
