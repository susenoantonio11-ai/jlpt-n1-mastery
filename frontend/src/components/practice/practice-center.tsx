"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Loader2, Play } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api";
import { CATEGORY_LABEL } from "@/lib/labels";
import {
  availabilitySchema,
  PRACTICE_MODES,
  sessionBriefSchema,
  sessionSchema,
  type Availability,
  type SessionBrief,
} from "@/lib/practice-schemas";
import type { Category } from "@/lib/schemas";
import { cn } from "@/lib/utils";
import { SessionHistory } from "./session-history";

const CATS: Category[] = [
  "kanji",
  "vocabulary",
  "grammar",
  "reading",
  "listening",
];
type Mode = (typeof PRACTICE_MODES)[number]["value"];

export function PracticeCenter() {
  const router = useRouter();
  const params = useSearchParams();
  // Tautan dari Study Planner / Analytics: ?mode=review&category=grammar&count=15
  const qMode = params.get("mode");
  const qCat = params.get("category");
  const [mode, setMode] = useState<Mode>(
    PRACTICE_MODES.some((m) => m.value === qMode)
      ? (qMode as Mode)
      : "learning",
  );
  const [cats, setCats] = useState<Category[]>(
    CATS.includes(qCat as Category) ? [qCat as Category] : [],
  );
  const [diff, setDiff] = useState<number[]>([]);
  const [count, setCount] = useState(
    Math.max(1, Math.min(100, Number(params.get("count")) || 10)),
  );
  const [timer, setTimer] = useState<number | "">("");
  const [unverified, setUnverified] = useState(false);
  const [avail, setAvail] = useState<Availability | null>(null);
  const [history, setHistory] = useState<SessionBrief[] | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api(
      `/practice/availability?include_unverified_keys=${unverified}`,
      availabilitySchema,
    )
      .then(setAvail)
      .catch(() => setAvail(null));
  }, [unverified]);

  useEffect(() => {
    api("/practice/sessions?limit=20", sessionBriefSchema.array())
      .then((r) => setHistory(r.filter((s) => s.mode !== "mock")))
      .catch(() => setHistory([]));
  }, []);

  const toggle = <T,>(list: T[], v: T) =>
    list.includes(v) ? list.filter((x) => x !== v) : [...list, v];

  const pool = (() => {
    if (!avail) return null;
    if (mode === "review") return avail.due + avail.wrong;
    if (mode === "bookmark") return avail.bookmarked;
    if (!cats.length) return avail.total;
    return cats.reduce((n, c) => n + (avail.by_category[c] ?? 0), 0);
  })();

  async function start() {
    setBusy(true);
    try {
      const s = await api("/practice/sessions", sessionSchema, {
        method: "POST",
        body: {
          mode,
          count,
          time_limit_minutes: mode === "exam" && timer ? Number(timer) : null,
          filters: {
            categories: cats,
            difficulty: diff,
            include_unverified_keys: unverified,
          },
        },
      });
      router.push(`/practice/session/${s.id}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal memulai sesi");
      setBusy(false);
    }
  }

  return (
    <div>
      <PageHeader
        title="Practice Center"
        description="Latihan dari bank soalmu sendiri. Hanya soal yang punya kunci jawaban yang bisa dinilai."
      />

      {avail && avail.total === 0 && (
        <Alert className="mb-4">
          <AlertTitle>Belum ada soal yang bisa dinilai</AlertTitle>
          <AlertDescription>
            Tambahkan soal di Question Bank atau impor dokumen. Soal tanpa kunci
            dari sumber hanya ikut bila kamu menyalakan opsi kunci saran AI di
            bawah.
          </AlertDescription>
        </Alert>
      )}

      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Mode latihan</CardTitle>
          </CardHeader>
          <CardContent className="space-y-5">
            <div
              className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3"
              role="radiogroup"
              aria-label="Mode latihan"
            >
              {PRACTICE_MODES.map((m) => (
                <button
                  key={m.value}
                  type="button"
                  role="radio"
                  aria-checked={mode === m.value}
                  onClick={() => setMode(m.value)}
                  className={cn(
                    "rounded-lg border p-3 text-left transition-colors",
                    mode === m.value
                      ? "border-primary bg-primary/5 ring-primary ring-1"
                      : "hover:bg-muted",
                  )}
                >
                  <p className="font-medium">{m.label}</p>
                  <p className="text-muted-foreground mt-1 text-xs">{m.desc}</p>
                </button>
              ))}
            </div>

            {mode !== "review" && mode !== "bookmark" && (
              <div className="space-y-2">
                <Label>Kategori (kosong berarti semua)</Label>
                <div className="flex flex-wrap gap-2">
                  {CATS.map((c) => (
                    <Button
                      key={c}
                      type="button"
                      size="sm"
                      variant={cats.includes(c) ? "default" : "outline"}
                      aria-pressed={cats.includes(c)}
                      onClick={() => setCats(toggle(cats, c))}
                    >
                      {CATEGORY_LABEL[c].id}{" "}
                      <span className="opacity-70">{CATEGORY_LABEL[c].ja}</span>
                      {avail && (
                        <span className="ml-1 text-xs opacity-70">
                          ({avail.by_category[c] ?? 0})
                        </span>
                      )}
                    </Button>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-2">
              <Label>Tingkat kesulitan (kosong berarti semua)</Label>
              <div className="flex flex-wrap gap-2">
                {[1, 2, 3, 4, 5].map((d) => (
                  <Button
                    key={d}
                    type="button"
                    size="sm"
                    variant={diff.includes(d) ? "default" : "outline"}
                    aria-pressed={diff.includes(d)}
                    onClick={() => setDiff(toggle(diff, d))}
                  >
                    {d}
                  </Button>
                ))}
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="count">Jumlah soal</Label>
                <Input
                  id="count"
                  type="number"
                  min={1}
                  max={100}
                  value={count}
                  onChange={(e) =>
                    setCount(
                      Math.max(1, Math.min(100, Number(e.target.value) || 1)),
                    )
                  }
                />
              </div>
              {mode === "exam" && (
                <div className="space-y-2">
                  <Label htmlFor="timer">Batas waktu (menit, opsional)</Label>
                  <Input
                    id="timer"
                    type="number"
                    min={1}
                    max={240}
                    value={timer}
                    placeholder="Tanpa batas"
                    onChange={(e) =>
                      setTimer(
                        e.target.value
                          ? Math.max(1, Math.min(240, Number(e.target.value)))
                          : "",
                      )
                    }
                  />
                </div>
              )}
            </div>

            <div className="flex items-start gap-3 rounded-lg border p-3">
              <Switch
                id="unverified"
                checked={unverified}
                onCheckedChange={setUnverified}
              />
              <div>
                <Label htmlFor="unverified">
                  Ikutkan soal dengan kunci saran AI
                </Label>
                <p className="text-muted-foreground text-xs">
                  Kunci jenis ini belum diverifikasi dan bisa salah. Hasil
                  penilaiannya ditandai &quot;AI Suggested Answer (Requires
                  Verification)&quot;.
                  {avail
                    ? ` Saat ini ada ${avail.unverified_keys} soal seperti ini.`
                    : ""}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-muted-foreground text-sm">
                {pool === null
                  ? "Menghitung soal tersedia..."
                  : `${pool} soal cocok dengan pilihanmu${pool < count ? `, sesi akan berisi ${pool} soal` : ""}.`}
              </p>
              <Button onClick={start} disabled={busy || pool === 0}>
                {busy ? <Loader2 className="animate-spin" /> : <Play />} Mulai
                latihan
              </Button>
            </div>
          </CardContent>
        </Card>

        <div className="space-y-4">
          {avail && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Ringkasan bank soal</CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-2 gap-3 text-sm">
                <Stat label="Bisa dinilai" value={avail.total} />
                <Stat label="Jatuh tempo SRS" value={avail.due} />
                <Stat label="Terakhir salah" value={avail.wrong} />
                <Stat label="Bookmark" value={avail.bookmarked} />
              </CardContent>
            </Card>
          )}
          <SessionHistory
            items={history}
            title="Riwayat latihan"
            empty="Belum ada sesi latihan."
          />
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-md border p-2">
      <p className="text-muted-foreground text-xs">{label}</p>
      <p className="text-lg font-semibold tabular-nums">{value}</p>
    </div>
  );
}
