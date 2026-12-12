"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import {
  CalendarPlus,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Circle,
  Loader2,
  Play,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import {
  plannerSchema,
  type PlanItem,
  type Planner,
} from "@/lib/analytics-schemas";
import { CATEGORY_LABEL, PLAN_KIND_LABEL } from "@/lib/labels";
import type { Category } from "@/lib/schemas";
import { cn } from "@/lib/utils";

const DAYS = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"];
const CATS: Category[] = ["kanji", "vocabulary", "grammar", "reading"];
const dayFmt = new Intl.DateTimeFormat("id-ID", {
  weekday: "long",
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (s: string, n: number) => {
  const d = new Date(`${s}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return iso(d);
};

export function StudyPlanner() {
  const [p, setP] = useState<Planner | null>(null);
  const [start, setStart] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const load = useCallback((s: string | null) => {
    api(`/planner?days=7${s ? `&start=${s}` : ""}`, plannerSchema)
      .then(setP)
      .catch((e) =>
        toast.error(e instanceof Error ? e.message : "Gagal memuat planner"),
      );
  }, []);

  useEffect(() => {
    load(start);
  }, [start, load]);

  async function toggle(item: PlanItem) {
    try {
      await api(`/planner/items/${item.id}`, null, {
        method: "PATCH",
        body: { completed: !item.manual_done },
      });
      load(start);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal menyimpan");
    }
  }

  async function remove() {
    if (!p?.plan) return;
    try {
      await api(`/planner/plans/${p.plan.id}`, null, { method: "DELETE" });
      setConfirmDelete(false);
      setStart(null);
      load(null);
      toast.success("Rencana dihapus");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal menghapus");
    }
  }

  if (!p) return <Skeleton className="h-96 w-full" />;

  const weekStart =
    start ??
    addDays(p.today, -((new Date(`${p.today}T00:00:00Z`).getUTCDay() + 6) % 7));
  const byDay = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)).map(
    (d) => ({ date: d, items: p.items.filter((x) => x.scheduled_for === d) }),
  );
  const plan = p.plan;

  return (
    <div>
      <PageHeader
        title="Study Planner"
        description="Rencana harian menuju tanggal ujian. Progres dihitung otomatis dari jawabanmu."
        actions={
          <Button
            onClick={() => setCreating(true)}
            variant={plan ? "outline" : "default"}
          >
            <CalendarPlus /> {plan ? "Buat ulang rencana" : "Buat rencana"}
          </Button>
        }
      />

      {p.srs_due > 0 && (
        <Alert className="mb-4">
          <RotateCcw className="size-4" />
          <AlertTitle>{p.srs_due} soal jatuh tempo review</AlertTitle>
          <AlertDescription>
            <Link href="/practice?mode=review" className="underline">
              Mulai sesi review
            </Link>{" "}
            supaya jadwal SM-2 tetap efektif.
          </AlertDescription>
        </Alert>
      )}

      {!plan ? (
        <Card>
          <CardContent className="py-10 text-center">
            <p className="font-medium">Belum ada rencana belajar</p>
            <p className="text-muted-foreground mx-auto mt-1 max-w-md text-sm">
              Masukkan tanggal ujian, hari belajar, dan target soal per hari.
              Kategori yang akurasinya rendah otomatis mendapat porsi lebih
              banyak.
            </p>
            <Button className="mt-4" onClick={() => setCreating(true)}>
              <CalendarPlus /> Buat rencana
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          <Card>
            <CardHeader className="flex flex-row items-start justify-between gap-3">
              <div>
                <CardTitle className="text-base">{plan.title}</CardTitle>
                <CardDescription>
                  {plan.days_to_exam !== null &&
                    `${plan.days_to_exam} hari lagi menuju ujian · `}
                  {typeof plan.weekly_schedule.daily_questions === "number" &&
                    `${plan.weekly_schedule.daily_questions} soal per hari`}
                </CardDescription>
              </div>
              <Button
                size="icon"
                variant="ghost"
                aria-label="Hapus rencana"
                onClick={() => setConfirmDelete(true)}
              >
                <Trash2 />
              </Button>
            </CardHeader>
            <CardContent className="grid gap-4 text-sm sm:grid-cols-2">
              <div>
                <p className="text-muted-foreground text-xs">
                  Kepatuhan jadwal sampai kemarin
                </p>
                <p className="text-lg font-semibold tabular-nums">
                  {plan.past_items
                    ? `${Math.round((plan.past_done / plan.past_items) * 100)}%`
                    : "Belum ada"}{" "}
                  <span className="text-muted-foreground text-sm font-normal">
                    ({plan.past_done}/{plan.past_items} tugas)
                  </span>
                </p>
              </div>
              <div>
                <p className="text-muted-foreground text-xs">Seluruh rencana</p>
                <Progress
                  value={
                    plan.total_items
                      ? (plan.done_items / plan.total_items) * 100
                      : 0
                  }
                  className="mt-2"
                />
                <p className="text-muted-foreground mt-1 text-xs">
                  {plan.done_items} dari {plan.total_items} tugas selesai
                </p>
              </div>
            </CardContent>
          </Card>

          <div className="flex items-center justify-between">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setStart(addDays(weekStart, -7))}
            >
              <ChevronLeft /> Minggu lalu
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setStart(null)}>
              Minggu ini
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setStart(addDays(weekStart, 7))}
            >
              Minggu depan <ChevronRight />
            </Button>
          </div>

          <div
            className="grid gap-3 md:grid-cols-2 xl:grid-cols-4"
            data-testid="planner-week"
          >
            {byDay.map(({ date, items }) => (
              <Card
                key={date}
                className={cn(
                  date === p.today && "border-primary ring-primary ring-1",
                )}
              >
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm">
                    {dayFmt.format(new Date(`${date}T00:00:00Z`))}
                    {date === p.today && (
                      <Badge className="ml-2">Hari ini</Badge>
                    )}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2">
                  {items.length === 0 ? (
                    <p className="text-muted-foreground text-xs">
                      {date < plan.starts_on
                        ? "Sebelum rencana dimulai"
                        : plan.ends_on && date >= plan.ends_on
                          ? "Hari ujian atau sesudahnya"
                          : "Hari libur"}
                    </p>
                  ) : (
                    items.map((it) => (
                      <div
                        key={it.id}
                        className={cn(
                          "rounded-md border p-2 text-sm",
                          it.done && "bg-muted/50",
                        )}
                      >
                        <div className="flex items-start gap-2">
                          <button
                            type="button"
                            onClick={() => void toggle(it)}
                            aria-label={
                              it.manual_done
                                ? `Batalkan centang ${it.title}`
                                : `Tandai selesai ${it.title}`
                            }
                            className="mt-0.5"
                          >
                            {it.done ? (
                              <CheckCircle2 className="size-4 text-emerald-600" />
                            ) : (
                              <Circle className="text-muted-foreground size-4" />
                            )}
                          </button>
                          <div className="min-w-0 flex-1">
                            <p
                              className={cn(
                                "font-medium",
                                it.done && "text-muted-foreground line-through",
                              )}
                            >
                              {it.title}
                            </p>
                            <p className="text-muted-foreground text-xs">
                              {PLAN_KIND_LABEL[it.kind] ?? it.kind}
                              {it.target_count !== null &&
                                ` · ${Math.min(it.progress, it.target_count)}/${it.target_count}`}
                            </p>
                          </div>
                          {!it.done && date <= p.today && (
                            <Button
                              asChild
                              size="icon"
                              variant="ghost"
                              className="size-7"
                              aria-label={`Mulai ${it.title}`}
                            >
                              <Link href={it.href}>
                                <Play />
                              </Link>
                            </Button>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
          <p className="text-muted-foreground text-xs">
            Tugas latihan dianggap selesai saat jumlah jawaban di kategori itu
            pada hari yang sama mencapai target. Review dihitung dari sesi mode
            review, mock dari mock exam yang dikumpulkan. Kamu juga bisa
            mencentang manual.
          </p>
        </div>
      )}

      {creating && (
        <CreatePlanDialog
          today={p.today}
          onClose={() => setCreating(false)}
          onCreated={(np) => {
            setCreating(false);
            setStart(null);
            setP(np);
          }}
        />
      )}

      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Hapus rencana ini?</DialogTitle>
            <DialogDescription>
              Semua tugas di rencana ini ikut terhapus. Riwayat jawaban dan SRS
              tidak terpengaruh.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmDelete(false)}>
              Batal
            </Button>
            <Button variant="destructive" onClick={() => void remove()}>
              Hapus
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function CreatePlanDialog({
  today,
  onClose,
  onCreated,
}: {
  today: string;
  onClose: () => void;
  onCreated: (p: Planner) => void;
}) {
  const [exam, setExam] = useState(addDays(today, 90));
  const [days, setDays] = useState([0, 1, 2, 3, 4, 5]);
  const [daily, setDaily] = useState(20);
  const [focus, setFocus] = useState<Category[]>([]);
  const [mockEvery, setMockEvery] = useState(1);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    try {
      const r = await api("/planner/plans", plannerSchema, {
        method: "POST",
        body: {
          exam_date: exam,
          study_days: days,
          daily_questions: daily,
          focus,
          mock_every_weeks: mockEvery,
        },
      });
      toast.success("Rencana dibuat");
      onCreated(r);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal membuat rencana");
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Buat rencana belajar</DialogTitle>
          <DialogDescription>
            Rencana lama (bila ada) dinonaktifkan. Maksimal 16 minggu ke depan
            dijadwalkan sekaligus.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="exam-date">Tanggal ujian</Label>
            <Input
              id="exam-date"
              type="date"
              min={addDays(today, 1)}
              value={exam}
              onChange={(e) => setExam(e.target.value)}
            />
            <p className="text-muted-foreground text-xs">
              JLPT biasanya diadakan hari Minggu pertama Juli dan Desember. Cek
              jadwal resmi di jlpt.jp.
            </p>
          </div>
          <div className="space-y-2">
            <Label>Hari belajar</Label>
            <div className="flex flex-wrap gap-1">
              {DAYS.map((d, i) => (
                <Button
                  key={d}
                  type="button"
                  size="sm"
                  variant={days.includes(i) ? "default" : "outline"}
                  aria-pressed={days.includes(i)}
                  onClick={() =>
                    setDays(
                      days.includes(i)
                        ? days.filter((x) => x !== i)
                        : [...days, i].sort(),
                    )
                  }
                >
                  {d}
                </Button>
              ))}
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="daily">Soal per hari</Label>
              <Input
                id="daily"
                type="number"
                min={5}
                max={200}
                value={daily}
                onChange={(e) =>
                  setDaily(
                    Math.max(5, Math.min(200, Number(e.target.value) || 5)),
                  )
                }
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="mock-every">Mock exam tiap (minggu)</Label>
              <Input
                id="mock-every"
                type="number"
                min={1}
                max={4}
                value={mockEvery}
                onChange={(e) =>
                  setMockEvery(
                    Math.max(1, Math.min(4, Number(e.target.value) || 1)),
                  )
                }
              />
            </div>
          </div>
          <div className="space-y-2">
            <Label>Fokus kategori (kosong berarti semua)</Label>
            <div className="flex flex-wrap gap-1">
              {CATS.map((c) => (
                <Button
                  key={c}
                  type="button"
                  size="sm"
                  variant={focus.includes(c) ? "default" : "outline"}
                  aria-pressed={focus.includes(c)}
                  onClick={() =>
                    setFocus(
                      focus.includes(c)
                        ? focus.filter((x) => x !== c)
                        : [...focus, c],
                    )
                  }
                >
                  {CATEGORY_LABEL[c].id}
                </Button>
              ))}
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Batal
          </Button>
          <Button
            onClick={() => void submit()}
            disabled={busy || days.length === 0}
          >
            {busy && <Loader2 className="animate-spin" />} Buat rencana
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
