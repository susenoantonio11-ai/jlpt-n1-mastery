"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Loader2, Timer } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api";
import {
  availabilitySchema,
  sessionBriefSchema,
  sessionSchema,
  type Availability,
  type SessionBrief,
} from "@/lib/practice-schemas";
import { cn } from "@/lib/utils";
import { SessionHistory } from "./session-history";

// Sama dengan MOCK_FORMATS di backend (practice_service.py)
const FORMATS = [
  {
    value: "mini",
    label: "Mini",
    minutes: 40,
    counts: { kanji: 4, vocabulary: 8, grammar: 9, reading: 9 },
  },
  {
    value: "half",
    label: "Setengah",
    minutes: 75,
    counts: { kanji: 6, vocabulary: 13, grammar: 15, reading: 16 },
  },
  {
    value: "full",
    label: "Penuh",
    minutes: 110,
    counts: { kanji: 8, vocabulary: 18, grammar: 21, reading: 23 },
  },
] as const;

export function MockExam() {
  const router = useRouter();
  const [format, setFormat] =
    useState<(typeof FORMATS)[number]["value"]>("mini");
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
    api("/practice/sessions?limit=30", sessionBriefSchema.array())
      .then((r) => setHistory(r.filter((s) => s.mode === "mock")))
      .catch(() => setHistory([]));
  }, []);

  async function start() {
    setBusy(true);
    try {
      const s = await api("/practice/mock", sessionSchema, {
        method: "POST",
        body: { format, include_unverified_keys: unverified },
      });
      router.push(`/practice/session/${s.id}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal memulai mock exam");
      setBusy(false);
    }
  }

  const sel = FORMATS.find((f) => f.value === format)!;

  return (
    <div>
      <PageHeader
        title="Mock Examination"
        description="Simulasi bagian 言語知識・読解 JLPT N1 dengan timer dan estimasi skor."
      />

      <Alert className="mb-4">
        <AlertTitle>Batasan simulasi</AlertTitle>
        <AlertDescription>
          Ujian N1 resmi punya tiga bagian skor (言語知識, 読解, 聴解),
          masing-masing 0 sampai 60. Lulus butuh total minimal 100 dari 180 dan
          minimal 19 di tiap bagian (sumber: jlpt.jp). Mock ini belum menguji
          聴解, jadi skornya hanya estimasi kasar dari persentase benar, bukan
          skor resmi yang memakai penyetaraan statistik.
        </AlertDescription>
      </Alert>

      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Pilih format</CardTitle>
          </CardHeader>
          <CardContent className="space-y-5">
            <div
              className="grid gap-2 sm:grid-cols-3"
              role="radiogroup"
              aria-label="Format mock"
            >
              {FORMATS.map((f) => {
                const total = Object.values(f.counts).reduce(
                  (a, b) => a + b,
                  0,
                );
                return (
                  <button
                    key={f.value}
                    type="button"
                    role="radio"
                    aria-checked={format === f.value}
                    onClick={() => setFormat(f.value)}
                    className={cn(
                      "rounded-lg border p-3 text-left transition-colors",
                      format === f.value
                        ? "border-primary bg-primary/5 ring-primary ring-1"
                        : "hover:bg-muted",
                    )}
                  >
                    <p className="font-medium">{f.label}</p>
                    <p className="text-muted-foreground mt-1 text-xs">
                      {total} soal · {f.minutes} menit
                    </p>
                  </button>
                );
              })}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-muted-foreground text-left">
                    <th className="py-1 font-normal">Bagian</th>
                    <th className="py-1 text-right font-normal">Target</th>
                    <th className="py-1 text-right font-normal">Tersedia</th>
                  </tr>
                </thead>
                <tbody>
                  {(
                    Object.entries(sel.counts) as [
                      keyof typeof sel.counts,
                      number,
                    ][]
                  ).map(([c, n]) => {
                    const have = avail?.by_category[c] ?? 0;
                    return (
                      <tr key={c} className="border-t">
                        <td className="py-1.5">
                          {
                            {
                              kanji: "漢字",
                              vocabulary: "語彙",
                              grammar: "文法",
                              reading: "読解",
                            }[c]
                          }
                        </td>
                        <td className="py-1.5 text-right tabular-nums">{n}</td>
                        <td
                          className={cn(
                            "py-1.5 text-right tabular-nums",
                            avail && have < n && "text-amber-600",
                          )}
                        >
                          {avail ? have : "..."}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <p className="text-muted-foreground mt-2 text-xs">
                Bila soal kurang, mock tetap dibuat dengan soal yang ada
                (minimal 10) dan waktunya disesuaikan secara proporsional.
              </p>
            </div>

            <div className="flex items-start gap-3 rounded-lg border p-3">
              <Switch
                id="mock-unverified"
                checked={unverified}
                onCheckedChange={setUnverified}
              />
              <div>
                <Label htmlFor="mock-unverified">
                  Ikutkan soal dengan kunci saran AI
                </Label>
                <p className="text-muted-foreground text-xs">
                  Bisa membuat estimasi skor kurang akurat karena kuncinya belum
                  diverifikasi.
                </p>
              </div>
            </div>

            <div className="flex justify-end">
              <Button
                onClick={start}
                disabled={busy || (avail !== null && avail.total < 10)}
              >
                {busy ? <Loader2 className="animate-spin" /> : <Timer />} Mulai
                mock exam
              </Button>
            </div>
          </CardContent>
        </Card>
        <SessionHistory
          items={history}
          title="Riwayat mock exam"
          empty="Belum pernah mengerjakan mock exam."
        />
      </div>
    </div>
  );
}
