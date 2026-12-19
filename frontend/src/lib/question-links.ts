/**
 * Satu bank soal: Question Bank (Resources Studio, admin) adalah satu-satunya tempat mengelola soal.
 * - Admin membuka/mengedit soal di /resources/question-bank/questions/[id].
 * - Learner membuka soal (review sesi, bookmark, analitik) di /practice/questions/[id], baca-saja.
 * Route lama /questions/* hanya mengalihkan ke dua tempat ini.
 */
export const QUESTION_BANK_HOME = "/resources/question-bank";

export function adminQuestionPath(id: string, suffix: "" | "/edit" = ""): string {
  return `${QUESTION_BANK_HOME}/questions/${id}${suffix}`;
}

export function learnerQuestionPath(id: string): string {
  return `/practice/questions/${id}`;
}

export function questionBankRecordPath(recordId: string): string {
  return `${QUESTION_BANK_HOME}?record=${encodeURIComponent(recordId)}`;
}

/** Konteks admin = halaman di bawah Resources Studio. */
export function isAdminQuestionContext(pathname: string | null | undefined): boolean {
  return !!pathname && pathname.startsWith(`${QUESTION_BANK_HOME}/`);
}
