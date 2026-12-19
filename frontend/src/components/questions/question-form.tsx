"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, CheckCircle2, Circle, Plus, Trash2, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { FolderSelect } from "@/components/media/folder-select";
import { MediaPicker } from "@/components/media/media-picker";
import { api, ApiError } from "@/lib/api";
import { CATEGORY_LABEL } from "@/lib/labels";
import {
  facetsSchema,
  QUESTION_TYPES,
  questionDetailSchema,
  type GeneratedField,
  type GrammarBrief,
  type QuestionDetail,
  type QuestionInput,
} from "@/lib/question-schemas";
import { CATEGORIES, type Category } from "@/lib/schemas";
import { useI18n, type I18nKey } from "@/lib/i18n/auth-i18n";
import { adminQuestionPath, QUESTION_BANK_HOME } from "@/lib/question-links";
import { useEnumLabels } from "@/lib/i18n/enum-labels";

const DEFAULT_PROMPTS: Partial<Record<string, string>> = {
  kanji_reading: "＿＿＿の言葉の読み方として最もよいものを、1・2・3・4から一つ選びなさい。",
  context: "（　　）に入れるのに最もよいものを、1・2・3・4から一つ選びなさい。",
  paraphrase: "＿＿＿の言葉に意味が最も近いものを、1・2・3・4から一つ選びなさい。",
  fill_blank: "次の文の（　　）に入れるのに最もよいものを、1・2・3・4から一つ選びなさい。",
};

export type FormState = {
  category: Category;
  question_type: string;
  prompt_ja: string;
  stem_ja: string;
  target_text: string;
  passage_ja: string;
  options: string[];
  correct_position: number | null;
  difficulty: number;
  reading: string;
  translation_id: string;
  explanation: string;
  grammar_ids: string[];
  tags: string[];
  change_note: string;
  audio: { id: string; title: string } | null;
  image: { id: string; title: string } | null;
  folder_id: string;
  /** Nilai yang diterapkan dari AI Assistant, untuk mencatat asal konten secara jujur saat disimpan. */
  generated: Partial<Record<GeneratedField, { value: string; origin: "ai_generated" | "analyzer" }>>;
};

function fromDetail(q?: QuestionDetail): FormState {
  return {
    category: q?.category ?? "grammar",
    question_type: q?.question_type ?? "",
    prompt_ja: q?.prompt_ja ?? "",
    stem_ja: q?.stem_ja ?? "",
    target_text: q?.target_text ?? "",
    passage_ja: q?.passage_ja ?? "",
    options: q?.options.map((o) => o.text_ja) ?? ["", "", "", ""],
    correct_position: q?.options.find((o) => o.is_correct)?.position ?? null,
    difficulty: q?.difficulty ?? 3,
    reading: q?.reading ?? "",
    translation_id: q?.translation_id ?? "",
    explanation: q?.explanation ?? "",
    grammar_ids: q?.grammar.map((g) => g.id) ?? [],
    tags: q?.tags ?? [],
    change_note: "",
    audio: q?.audio ? { id: q.audio.id, title: q.audio.title } : null,
    image: q?.image ? { id: q.image.id, title: q.image.title } : null,
    folder_id: q?.folder?.id ?? "",
    generated: {},
  };
}

export function toInput(f: FormState): QuestionInput {
  const n = (s: string) => (s.trim() ? s.trim() : null);
  return {
    category: f.category,
    question_type: n(f.question_type),
    prompt_ja: n(f.prompt_ja),
    stem_ja: f.stem_ja.trim(),
    target_text: n(f.target_text),
    passage_ja: n(f.passage_ja),
    options: f.options.map((t) => ({ text_ja: t.trim() })),
    correct_position: f.correct_position,
    difficulty: f.difficulty,
    reading: n(f.reading),
    translation_id: n(f.translation_id),
    explanation: n(f.explanation),
    grammar_ids: f.grammar_ids,
    tags: f.tags,
    change_note: n(f.change_note),
    audio_asset_id: f.audio?.id ?? null,
    image_asset_id: f.image?.id ?? null,
    folder_id: f.folder_id || null,
    // Hanya dianggap AI bila teksnya masih sama persis dengan saran (belum diedit user)
    generated_fields: Object.fromEntries(
      (Object.entries(f.generated) as [GeneratedField, { value: string; origin: "ai_generated" | "analyzer" }][])
        .filter(([k, g]) => f[k].trim() && f[k].trim() === g.value.trim())
        .map(([k, g]) => [k, g.origin]),
    ),
  };
}

export function validateForm(f: FormState): Record<string, string> {
  const e: Record<string, string> = {};
  if (!f.stem_ja.trim()) e.stem_ja = "qf.err.stem";
  const opts = f.options.map((o) => o.trim());
  if (opts.length < 2) e.options = "qf.err.min2";
  else if (opts.some((o) => !o)) e.options = "qf.err.empty";
  else if (new Set(opts).size !== opts.length) e.options = "qf.err.dup";
  return e;
}

export function QuestionForm({ initial, aiSlot }: { initial?: QuestionDetail; aiSlot?: (f: FormState, set: (patch: Partial<FormState>) => void) => ReactNode }) {
  const { t: tx, locale } = useI18n();
  const L = useEnumLabels();
  const router = useRouter();
  const editing = !!initial;
  const [f, setF] = useState<FormState>(() => fromDetail(initial));
  const [grammar, setGrammar] = useState<GrammarBrief[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [tagDraft, setTagDraft] = useState("");
  const set = (patch: Partial<FormState>) => setF((s) => ({ ...s, ...patch }));

  useEffect(() => {
    api("/questions/facets", facetsSchema)
      .then((x) => setGrammar(x.grammar))
      .catch(() => setGrammar([]));
  }, []);

  function setOption(i: number, v: string) {
    set({ options: f.options.map((o, j) => (j === i ? v : o)) });
  }
  function removeOption(i: number) {
    if (f.options.length <= 2) return;
    const cp = f.correct_position;
    set({
      options: f.options.filter((_, j) => j !== i),
      correct_position: cp === null ? null : cp === i + 1 ? null : cp > i + 1 ? cp - 1 : cp,
    });
  }
  function moveOption(i: number, d: -1 | 1) {
    const j = i + d;
    if (j < 0 || j >= f.options.length) return;
    const opts = [...f.options];
    [opts[i], opts[j]] = [opts[j], opts[i]];
    const cp = f.correct_position;
    set({ options: opts, correct_position: cp === i + 1 ? j + 1 : cp === j + 1 ? i + 1 : cp });
  }
  function addTag(raw: string) {
    const parts = raw.split(/[,\n]/).map((t) => t.trim().replace(/^#/, "")).filter(Boolean);
    const next = [...f.tags];
    for (const p of parts) if (!next.some((t) => t.toLowerCase() === p.toLowerCase())) next.push(p.slice(0, 48));
    set({ tags: next.slice(0, 20) });
    setTagDraft("");
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const errs = validateForm(f);
    setErrors(errs);
    if (Object.keys(errs).length) {
      toast.error(tx("qf.periksa_lagi_isian_yang_ditandai"));
      return;
    }
    if (tagDraft.trim()) addTag(tagDraft);
    setSaving(true);
    try {
      const body = toInput({ ...f, tags: tagDraft.trim() ? [...f.tags, tagDraft.trim()] : f.tags });
      const saved = await api(editing ? `/questions/${initial!.id}` : "/questions", questionDetailSchema, {
        method: editing ? "PUT" : "POST",
        body,
      });
      toast.success(editing ? tx("qf.perubahan_disimpan") : tx("qf.soal_code_dibuat", { code: saved.code }));
      router.push(adminQuestionPath(saved.id));
    } catch (err) {
      if (err instanceof ApiError && err.fields?.length) {
        setErrors(Object.fromEntries(err.fields.map((x) => [x.field.split(".")[0] || "form", x.message])));
      }
      toast.error(err instanceof Error ? err.message : tx("qf.gagal_menyimpan"));
    } finally {
      setSaving(false);
    }
  }

  const types = QUESTION_TYPES.filter((t) => !t.category || t.category === f.category);

  return (
    <form onSubmit={onSubmit} className="grid gap-4 lg:grid-cols-[1fr_320px]" noValidate>
      <div className="space-y-4">
        <Card>
          <CardHeader>
            <CardTitle>{tx("qf.soal")}</CardTitle>
            <CardDescription>{tx("qf.konten_asli_soal_dalam_bahasa")}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label={tx("qf.kategori")} htmlFor="category">
                <NativeSelect id="category" value={f.category} onChange={(e) => set({ category: e.target.value as Category, question_type: "" })}>
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {CATEGORY_LABEL[c].ja}{locale !== "ja" ? ` ${L.category(c)}` : ""}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <Field label={tx("qf.jenis_soal")} htmlFor="qtype">
                <NativeSelect
                  id="qtype"
                  value={f.question_type}
                  onChange={(e) => {
                    const v = e.target.value;
                    set({ question_type: v, prompt_ja: f.prompt_ja || DEFAULT_PROMPTS[v] || "" });
                  }}
                >
                  <option value="">{tx("qf.tidak_ditentukan")}</option>
                  {types.map((t) => (
                    <option key={t.value} value={t.value}>
                      {L.questionType(t.value)}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <Field label={tx("qf.kesulitan")} htmlFor="difficulty">
                <NativeSelect id="difficulty" value={f.difficulty} onChange={(e) => set({ difficulty: Number(e.target.value) })}>
                  {[1, 2, 3, 4, 5].map((d) => (
                    <option key={d} value={d}>
                      {d}. {L.difficulty(d)}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
            </div>
            <Field label={tx("qf.folder_opsional_sama_dengan_folder")} htmlFor="folder">
              <FolderSelect id="folder" value={f.folder_id} onChange={(v) => set({ folder_id: v })} />
            </Field>
            <Field label={tx("qf.instruksi_soal_opsional")} htmlFor="prompt">
              <Textarea id="prompt" lang="ja" rows={2} value={f.prompt_ja} onChange={(e) => set({ prompt_ja: e.target.value })} placeholder="例：次の文の（　　）に入れるのに最もよいものを選びなさい。" />
            </Field>
            {f.category === "listening" && (
              <Field label={tx("qf.audio_soal_wajib_agar_bisa")} htmlFor="audio">
                <MediaPicker kind="audio" value={f.audio ? { ...f.audio, kind: "audio" } : null} onChange={(v) => set({ audio: v ? { id: v.id, title: v.title } : null })} />
              </Field>
            )}
            {(f.category === "listening" || f.image) && (
              <Field label={tx("qf.gambar_soal_opsional")} htmlFor="image">
                <MediaPicker kind="image" value={f.image ? { ...f.image, kind: "image" } : null} onChange={(v) => set({ image: v ? { id: v.id, title: v.title } : null })} />
              </Field>
            )}
            {(f.category === "reading" || f.category === "listening" || f.passage_ja) && (
              <Field label={f.category === "listening" ? tx("qf.transkrip_audio_opsional") : tx("qf.teks_bacaan_opsional")} htmlFor="passage">
                {initial?.shared_passage ? (
                  <>
                    {/* Bacaan bersama: dibaca saja di sini, diedit sekali dari kartu bacaan supaya berlaku ke semua soal */}
                    <Textarea id="passage" lang="ja" rows={6} value={f.passage_ja} readOnly className="bg-muted/50" />
                    <p className="text-muted-foreground text-xs" data-testid="shared-passage-note">{tx("scr.pg.formNote")}</p>
                  </>
                ) : (
                  <Textarea id="passage" lang="ja" rows={6} value={f.passage_ja} onChange={(e) => set({ passage_ja: e.target.value })} />
                )}
              </Field>
            )}
            <Field label={tx("qf.teks_soal")} htmlFor="stem" error={errors.stem_ja && tx(errors.stem_ja as I18nKey)} required>
              <Textarea id="stem" lang="ja" rows={3} className="text-lg" value={f.stem_ja} onChange={(e) => set({ stem_ja: e.target.value })} aria-invalid={!!errors.stem_ja} placeholder="彼は周囲の反対を押し切って、自分の信念を貫いた。" />
            </Field>
            <Field label={tx("qf.bagian_yang_diuji_bergaris_bawah")} htmlFor="target">
              <Input id="target" lang="ja" value={f.target_text} maxLength={64} onChange={(e) => set({ target_text: e.target.value })} placeholder="貫いた" />
            </Field>

            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">{tx("qf.pilihan_jawaban")}</legend>
              <p className="text-muted-foreground text-xs">{tx("qf.klik_lingkaran_untuk_menandai_jawaban")}</p>
              {f.options.map((o, i) => {
                const correct = f.correct_position === i + 1;
                return (
                  <div key={i} className="flex items-center gap-2">
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      aria-label={correct ? tx("qf.pilihan_i_1_jawaban_benar", { n: i + 1 }) : tx("qf.tandai_pilihan_i_1_sebagai", { n: i + 1 })}
                      aria-pressed={correct}
                      onClick={() => set({ correct_position: correct ? null : i + 1 })}
                    >
                      {correct ? <CheckCircle2 className="text-emerald-600" /> : <Circle />}
                    </Button>
                    <span className="text-muted-foreground w-4 text-sm">{i + 1}</span>
                    <Input lang="ja" value={o} onChange={(e) => setOption(i, e.target.value)} aria-label={tx("qf.pilihan_i_1", { n: i + 1 })} maxLength={500} className={correct ? "border-emerald-500" : ""} />
                    <Button type="button" size="icon-sm" variant="ghost" aria-label={tx("qf.naikkan")} disabled={i === 0} onClick={() => moveOption(i, -1)}>
                      <ArrowUp />
                    </Button>
                    <Button type="button" size="icon-sm" variant="ghost" aria-label={tx("qf.turunkan")} disabled={i === f.options.length - 1} onClick={() => moveOption(i, 1)}>
                      <ArrowDown />
                    </Button>
                    <Button type="button" size="icon-sm" variant="ghost" aria-label={tx("qf.hapus_pilihan")} disabled={f.options.length <= 2} onClick={() => removeOption(i)}>
                      <Trash2 />
                    </Button>
                  </div>
                );
              })}
              {errors.options && <p className="text-destructive text-sm">{tx(errors.options as I18nKey)}</p>}
              {f.options.length < 6 && (
                <Button type="button" size="sm" variant="outline" onClick={() => set({ options: [...f.options, ""] })}>
                  <Plus /> {tx("qf.tambah_pilihan")}
                </Button>
              )}
              {f.correct_position === null && (
                <p className="text-sm text-amber-700 dark:text-amber-400">{tx("qf.belum_ada_kunci_jawaban_soal")}</p>
              )}
            </fieldset>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{tx("qf.bantuan_belajar")}</CardTitle>
            <CardDescription>{tx("qf.bacaan_hiragana_terjemahan_dan_penjelasa")}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {aiSlot?.(f, set)}
            <Field label={tx("qf.bacaan_hiragana_furigana")} htmlFor="reading">
              <Textarea id="reading" lang="ja" rows={2} value={f.reading} onChange={(e) => set({ reading: e.target.value })} placeholder="かれはしゅういのはんたいをおしきって、じぶんのしんねんをつらぬいた。" />
            </Field>
            <Field label={tx("qf.terjemahan_indonesia")} htmlFor="translation">
              <Textarea id="translation" rows={2} value={f.translation_id} onChange={(e) => set({ translation_id: e.target.value })} placeholder={tx("qf.dia_tetap_teguh_pada_keyakinannya")} />
            </Field>
            <Field label={tx("qf.penjelasan_jawaban")} htmlFor="explanation">
              <Textarea id="explanation" rows={5} value={f.explanation} onChange={(e) => set({ explanation: e.target.value })} placeholder={tx("qf.kenapa_jawaban_ini_benar_dan")} />
            </Field>
          </CardContent>
        </Card>
      </div>

      <div className="space-y-4">
        <Card>
          <CardHeader>
            <CardTitle>{tx("qf.klasifikasi")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <Field label={tx("qf.pola_grammar")} htmlFor="grammar-add">
              <NativeSelect
                id="grammar-add"
                value=""
                onChange={(e) => {
                  const v = e.target.value;
                  if (v && !f.grammar_ids.includes(v)) set({ grammar_ids: [...f.grammar_ids, v] });
                }}
              >
                <option value="">{tx("qf.tambah_pola_grammar")}</option>
                {grammar
                  .filter((g) => !f.grammar_ids.includes(g.id))
                  .map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.pattern} · {g.meaning_id.slice(0, 30)}
                    </option>
                  ))}
              </NativeSelect>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {f.grammar_ids.map((id) => {
                  const g = grammar.find((x) => x.id === id);
                  return (
                    <Badge key={id} variant="secondary" className="gap-1" lang="ja">
                      {g?.pattern ?? "…"}
                      <button type="button" aria-label={tx("qf.hapus_grammar")} onClick={() => set({ grammar_ids: f.grammar_ids.filter((x) => x !== id) })}>
                        <X className="size-3" />
                      </button>
                    </Badge>
                  );
                })}
              </div>
            </Field>
            <Field label={tx("qf.tag")} htmlFor="tags">
              <Input
                id="tags"
                value={tagDraft}
                onChange={(e) => setTagDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === ",") {
                    e.preventDefault();
                    addTag(tagDraft);
                  }
                }}
                onBlur={() => tagDraft.trim() && addTag(tagDraft)}
                placeholder={tx("qf.ketik_lalu_enter_mis_bab")}
              />
              <div className="mt-2 flex flex-wrap gap-1.5">
                {f.tags.map((t) => (
                  <Badge key={t} variant="outline" className="gap-1">
                    #{t}
                    <button type="button" aria-label={tx("qf.hapus_tag_t", { t })} onClick={() => set({ tags: f.tags.filter((x) => x !== t) })}>
                      <X className="size-3" />
                    </button>
                  </Badge>
                ))}
              </div>
            </Field>
            {editing && (
              <Field label={tx("qf.catatan_perubahan_opsional")} htmlFor="change">
                <Input id="change" value={f.change_note} maxLength={255} onChange={(e) => set({ change_note: e.target.value })} placeholder={tx("qf.mis_perbaiki_typo_pilihan_3")} />
              </Field>
            )}
          </CardContent>
        </Card>
        <div className="flex gap-2 lg:sticky lg:top-20">
          <Button type="submit" disabled={saving} className="flex-1">
            {saving && <Spinner />} {editing ? tx("qf.simpan_perubahan") : tx("qf.simpan_soal")}
          </Button>
          <Button type="button" variant="outline" asChild>
            <Link href={editing ? adminQuestionPath(initial!.id) : QUESTION_BANK_HOME}>{tx("qf.batal")}</Link>
          </Button>
        </div>
      </div>
    </form>
  );
}

function Field({ label, htmlFor, error, required, children }: { label: string; htmlFor: string; error?: string; required?: boolean; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={htmlFor}>
        {label}
        {required && <span className="text-destructive">*</span>}
      </Label>
      {children}
      {error && <p className="text-destructive text-sm">{error}</p>}
    </div>
  );
}
