"use client";

import { useState, type FormEvent } from "react";
import { useTheme } from "next-themes";
import { toast } from "sonner";
import { useAuth } from "@/components/auth/auth-provider";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/lib/api";
import { userSettingsSchema, type UserSettings } from "@/lib/schemas";

const TIMEZONES = ["Asia/Jakarta", "Asia/Makassar", "Asia/Jayapura", "Asia/Tokyo", "UTC"];

export function SettingsForm() {
  const { user, reload } = useAuth();
  const { setTheme } = useTheme();
  const s = user?.settings;
  const [form, setForm] = useState<Partial<UserSettings>>({
    daily_question_target: s?.daily_question_target ?? 20,
    timezone: s?.timezone ?? "Asia/Jakarta",
    show_furigana: s?.show_furigana ?? true,
    theme: s?.theme ?? "system",
    target_exam_date: s?.target_exam_date ?? null,
  });
  const [saving, setSaving] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const saved = await api("/users/me/settings", userSettingsSchema, { method: "PATCH", body: form });
      setTheme(saved.theme);
      await reload();
      toast.success("Pengaturan disimpan");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal menyimpan");
    } finally {
      setSaving(false);
    }
  }

  const selectCls =
    "border-input bg-transparent dark:bg-input/30 h-9 w-full rounded-md border px-3 text-sm shadow-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50";

  return (
    <>
      <PageHeader title="Settings" description="Preferensi belajar dan tampilan." />
      <form onSubmit={onSubmit} className="max-w-2xl">
        <Card>
          <CardHeader>
            <CardTitle>Preferensi belajar</CardTitle>
            <CardDescription>Dipakai untuk target harian, perhitungan streak, dan tampilan soal.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-5 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="target">Target soal per hari</Label>
              <Input
                id="target"
                type="number"
                min={1}
                max={500}
                value={form.daily_question_target ?? ""}
                onChange={(e) => setForm({ ...form, daily_question_target: Number(e.target.value) })}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="tz">Zona waktu</Label>
              <select id="tz" className={selectCls} value={form.timezone} onChange={(e) => setForm({ ...form, timezone: e.target.value })}>
                {TIMEZONES.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
              <p className="text-muted-foreground text-xs">Streak dihitung per hari kalender di zona ini.</p>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="theme">Tema</Label>
              <select
                id="theme"
                className={selectCls}
                value={form.theme}
                onChange={(e) => setForm({ ...form, theme: e.target.value as UserSettings["theme"] })}
              >
                <option value="system">Ikuti sistem</option>
                <option value="light">Terang</option>
                <option value="dark">Gelap</option>
              </select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="exam">Tanggal ujian target (opsional)</Label>
              <Input
                id="exam"
                type="date"
                value={form.target_exam_date ?? ""}
                onChange={(e) => setForm({ ...form, target_exam_date: e.target.value || null })}
              />
            </div>
            <label className="flex items-center gap-2 text-sm sm:col-span-2">
              <input
                type="checkbox"
                className="accent-primary size-4"
                checked={!!form.show_furigana}
                onChange={(e) => setForm({ ...form, show_furigana: e.target.checked })}
              />
              Tampilkan furigana secara default
            </label>
          </CardContent>
          <CardFooter className="justify-end">
            <Button type="submit" disabled={saving}>
              {saving && <Spinner />} Simpan
            </Button>
          </CardFooter>
        </Card>
      </form>
    </>
  );
}
