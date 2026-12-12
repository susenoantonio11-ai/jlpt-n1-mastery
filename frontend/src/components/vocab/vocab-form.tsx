"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { api, ApiError } from "@/lib/api";
import { POS_OPTIONS } from "@/lib/collect-schemas";
import { detailSchema, emitVocabChanged, LEVELS, setLabel, setListSchema, type VocabDetail, type VocabSet } from "@/lib/vocab-schemas";

type Form = {
  term: string;
  reading: string;
  romaji: string;
  meaning_id: string;
  meaning_en: string;
  category: string;
  jlpt_level: string;
  set_id: string;
  ex_ja: string;
  ex_reading: string;
  ex_id: string;
  ex_en: string;
};

const EMPTY: Form = { term: "", reading: "", romaji: "", meaning_id: "", meaning_en: "", category: "", jlpt_level: "", set_id: "", ex_ja: "", ex_reading: "", ex_id: "", ex_en: "" };

function fromDetail(d: VocabDetail): Form {
  const ex = d.example;
  return {
    term: d.term,
    reading: d.reading,
    romaji: d.romaji ?? "",
    meaning_id: d.meaning_id ?? "",
    meaning_en: d.meanings_en.join("; "),
    category: d.category ?? "",
    jlpt_level: d.jlpt_level ? String(d.jlpt_level) : "",
    set_id: d.set_id ?? "",
    ex_ja: ex && ex.source !== "tatoeba" ? ex.ja : "",
    ex_reading: ex && ex.source !== "tatoeba" ? (ex.reading ?? "") : "",
    ex_id: ex && ex.source !== "tatoeba" ? (ex.id ?? "") : "",
    ex_en: ex && ex.source !== "tatoeba" ? (ex.en ?? "") : "",
  };
}

export function VocabFormDialog({
  open,
  editing,
  defaultLevel,
  onClose,
  onSaved,
}: {
  open: boolean;
  editing: VocabDetail | null;
  defaultLevel?: number;
  onClose: () => void;
  onSaved: (d: VocabDetail) => void;
}) {
  const [f, setF] = useState<Form>(EMPTY);
  const [sets, setSets] = useState<VocabSet[]>([]);
  const [saving, setSaving] = useState(false);
  const fromDb = !!editing?.vocabulary_id;

  useEffect(() => {
    if (!open) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reset/muat ulang saat input berubah
    setF(editing ? fromDetail(editing) : { ...EMPTY, jlpt_level: defaultLevel ? String(defaultLevel) : "" });
  }, [open, editing, defaultLevel]);

  useEffect(() => {
    if (!open || !f.jlpt_level) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reset/muat ulang saat input berubah
      setSets([]);
      return;
    }
    api(`/vocab/sets?level=${f.jlpt_level}&personal=true`, setListSchema)
      .then((r) => setSets(r.items))
      .catch(() => setSets([]));
  }, [open, f.jlpt_level]);

  const set = (k: keyof Form) => (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value }));

  async function save() {
    if (!f.term.trim()) {
      toast.error("Kosakata (kanji/kana) wajib diisi.");
      return;
    }
    setSaving(true);
    const example = f.ex_ja.trim() ? { ja: f.ex_ja, reading: f.ex_reading, id: f.ex_id, en: f.ex_en } : undefined;
    try {
      let out: VocabDetail;
      if (editing?.card_id) {
        const body: Record<string, unknown> = {
          reading: f.reading,
          romaji: f.romaji,
          meaning_id: f.meaning_id,
          category: f.category,
          jlpt_level: f.jlpt_level ? Number(f.jlpt_level) : 0,
          example: example ?? { ja: "" },
        };
        if (!fromDb) body.meaning_en = f.meaning_en;
        if (f.set_id && f.set_id !== editing.set_id) body.set_id = f.set_id;
        out = await api(`/vocab/my/${editing.card_id}`, detailSchema, { method: "PATCH", body });
      } else {
        out = await api("/vocab/my", detailSchema, {
          method: "POST",
          body: {
            term: f.term,
            reading: f.reading,
            romaji: f.romaji,
            meaning_id: f.meaning_id,
            meaning_en: f.meaning_en,
            category: f.category,
            jlpt_level: f.jlpt_level ? Number(f.jlpt_level) : null,
            set_id: f.set_id || null,
            example,
          },
        });
      }
      toast.success(editing ? "Perubahan disimpan" : "Kosakata ditambahkan ke My Vocabulary");
      emitVocabChanged();
      onSaved(out);
    } catch (e) {
      if (e instanceof ApiError && e.code === "duplicate") toast.error("Kosakata ini sudah ada di koleksi kamu.");
      else toast.error(e instanceof Error ? e.message : "Gagal menyimpan");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl" data-testid="vocab-form">
        <DialogHeader>
          <DialogTitle>{editing ? `Edit ${editing.term}` : "Tambah kosakata"}</DialogTitle>
          <DialogDescription>
            {fromDb
              ? "Kata ini ada di database JLPT. Arti Inggris dan contoh dari kamus tetap, yang kamu isi di sini menjadi versi pribadimu."
              : "Kosongkan bacaan untuk diisi otomatis dari analisis morfologi. Level yang kamu pilih ditandai sebagai pilihan sendiri."}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="vf-term">Kanji / kosakata *</Label>
            <Input id="vf-term" lang="ja" value={f.term} onChange={set("term")} disabled={!!editing} placeholder="躊躇" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="vf-reading">Hiragana</Label>
            <Input id="vf-reading" lang="ja" value={f.reading} onChange={set("reading")} placeholder="ちゅうちょ" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="vf-romaji">Romaji (opsional)</Label>
            <Input id="vf-romaji" value={f.romaji} onChange={set("romaji")} placeholder="chuucho" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="vf-cat">Kategori</Label>
            <NativeSelect id="vf-cat" value={f.category} onChange={set("category")} className="w-full">
              <option value="">Pilih kategori</option>
              {POS_OPTIONS.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="space-y-1">
            <Label htmlFor="vf-mid">Arti Indonesia</Label>
            <Input id="vf-mid" value={f.meaning_id} onChange={set("meaning_id")} placeholder="keraguan, ragu-ragu" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="vf-men">Meaning (English)</Label>
            <Input id="vf-men" value={f.meaning_en} onChange={set("meaning_en")} disabled={fromDb} placeholder="hesitation" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="vf-level">Level JLPT</Label>
            <NativeSelect id="vf-level" value={f.jlpt_level} onChange={(e) => setF((p) => ({ ...p, jlpt_level: e.target.value, set_id: "" }))} className="w-full">
              <option value="">Tanpa level</option>
              {LEVELS.map((n) => (
                <option key={n} value={n}>
                  N{n}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="space-y-1">
            <Label htmlFor="vf-set">Set pribadi</Label>
            <NativeSelect id="vf-set" value={f.set_id} onChange={set("set_id")} className="w-full" disabled={!f.jlpt_level}>
              <option value="">Otomatis (set yang masih kosong)</option>
              {sets.map((s) => (
                <option key={s.id} value={s.id}>
                  {setLabel(s)} ({s.word_count}/100)
                </option>
              ))}
            </NativeSelect>
          </div>
        </div>
        <fieldset className="space-y-2 rounded-lg border p-3">
          <legend className="px-1 text-sm font-medium">Contoh kalimat pribadi (opsional)</legend>
          <Textarea lang="ja" rows={2} value={f.ex_ja} onChange={set("ex_ja")} placeholder="彼は返事をするのを躊躇した。" aria-label="Contoh kalimat Jepang" />
          <Input lang="ja" value={f.ex_reading} onChange={set("ex_reading")} placeholder="Hiragana kalimat (kosongkan untuk otomatis)" aria-label="Hiragana contoh" />
          <Input value={f.ex_id} onChange={set("ex_id")} placeholder="Terjemahan Indonesia" aria-label="Terjemahan Indonesia contoh" />
          <Input value={f.ex_en} onChange={set("ex_en")} placeholder="English translation" aria-label="Terjemahan Inggris contoh" />
        </fieldset>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Batal
          </Button>
          <Button onClick={save} disabled={saving} data-testid="save-word">
            {saving ? "Menyimpan…" : "Simpan"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
