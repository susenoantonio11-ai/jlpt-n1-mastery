import { LegacyQuestionRedirect } from "@/components/questions/legacy-question-redirect";

// Question bank lama sudah dihapus: tautan lama dialihkan ke Question Bank (Resources Studio) atau tampilan soal learner.
export default function Page() {
  return <LegacyQuestionRedirect target="detail" />;
}
