"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  ArrowRight,
  BarChart3,
  BookOpen,
  BookOpenText,
  ChevronDown,
  GraduationCap,
  Headphones,
  Languages,
  Layers,
  Loader2,
  MessageCircle,
  MessagesSquare,
  MoreVertical,
  Plus,
  Search,
  SendHorizontal,
  Trash2,
  Type,
} from "lucide-react";
import { CollectZone } from "@/components/collect/collect-provider";
import { SceneBackdrop } from "@/components/theme/scene-backdrop";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import {
  aiStatusSchema,
  conversationDetailSchema,
  conversationSchema,
  type AIStatus,
  type ChatMessage,
  type Conversation,
} from "@/lib/ai-schemas";
import { questionDetailSchema } from "@/lib/question-schemas";
import { cn } from "@/lib/utils";
import { z } from "zod";
import { BrushStroke, TutorMascot } from "./tutor-mascot";

const LEVELS = [1, 2, 3, 4, 5] as const;
type Topic = "grammar" | "kotoba" | "kanji" | "choukai" | "dokkai";
const TOPICS: { key: Topic; label: string; ja: string; icon: typeof BookOpen }[] = [
  { key: "grammar", label: "Grammar", ja: "文法", icon: Languages },
  { key: "kotoba", label: "Kotoba", ja: "語彙", icon: Layers },
  { key: "kanji", label: "Kanji", ja: "漢字", icon: Type },
  { key: "choukai", label: "Choukai", ja: "聴解", icon: Headphones },
  { key: "dokkai", label: "Dokkai", ja: "読解", icon: BookOpenText },
];

/** Contoh pertanyaan per topik. Hanya teks yang dikirim ke AI Tutor asli, bukan jawaban demo. */
function suggestions(level: number, topic: Topic | null): { icon: typeof BookOpen; text: string }[] {
  const n = `N${level}`;
  switch (topic) {
    case "kotoba":
      return [
        { icon: Layers, text: `Berikan 10 kosakata JLPT ${n} yang sering keluar beserta contoh kalimatnya.` },
        { icon: BookOpen, text: `Apa beda nuansa 納得 dan 承知? Beri contoh kalimat.` },
        { icon: BarChart3, text: `Buatkan 3 contoh soal 文脈規定 JLPT ${n} lengkap dengan pembahasannya.` },
      ];
    case "kanji":
      return [
        { icon: Type, text: `Bagaimana cara mengingat bacaan on dan kun kanji 難?` },
        { icon: BookOpen, text: `Sebutkan kanji JLPT ${n} yang bentuknya mirip dan sering tertukar.` },
        { icon: BarChart3, text: `Buatkan 3 contoh soal 漢字読み JLPT ${n} dengan pembahasannya.` },
      ];
    case "choukai":
      return [
        { icon: Headphones, text: `Apa strategi mengerjakan soal 聴解 課題理解 JLPT ${n}?` },
        { icon: BookOpen, text: `Ungkapan percakapan apa yang sering muncul di 聴解 JLPT ${n}?` },
        { icon: BarChart3, text: `Bagaimana cara melatih 即時応答 supaya lebih cepat menjawab?` },
      ];
    case "dokkai":
      return [
        { icon: BookOpenText, text: `Apa strategi membaca cepat untuk soal 読解 JLPT ${n}?` },
        { icon: BookOpen, text: `Kata penghubung apa yang jadi petunjuk jawaban di 読解?` },
        { icon: BarChart3, text: `Bagaimana membagi waktu untuk 読解 JLPT ${n}?` },
      ];
    default:
      return [
        { icon: BookOpen, text: "Jelaskan perbedaan 〜ものの dan 〜にもかかわらず beserta contoh kalimatnya." },
        { icon: Layers, text: `Berikan strategi mengerjakan soal 文の組み立て untuk JLPT ${n}.` },
        { icon: BarChart3, text: `Buatkan 3 contoh soal 文法 JLPT ${n} lengkap dengan pembahasannya.` },
      ];
  }
}

const CTX_RE = /^\[Konteks: ([^\]]+)\]\n/;
function contextLabel(level: number, topic: Topic | null) {
  const t = TOPICS.find((x) => x.key === topic);
  return `JLPT N${level}${t ? ` · ${t.label} ${t.ja}` : ""}`;
}
function splitContext(content: string): { ctx: string | null; body: string } {
  const m = CTX_RE.exec(content);
  return m ? { ctx: m[1], body: content.slice(m[0].length) } : { ctx: null, body: content };
}

function dayGroup(iso: string): string {
  const d = new Date(iso);
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const diff = (start.getTime() - new Date(d).setHours(0, 0, 0, 0)) / 86_400_000;
  if (diff <= 0) return "Hari Ini";
  if (diff === 1) return "Kemarin";
  if (diff < 7) return "7 Hari Terakhir";
  return "Lebih Lama";
}
const GROUP_ORDER = ["Hari Ini", "Kemarin", "7 Hari Terakhir", "Lebih Lama"];

export function TutorChat() {
  const params = useSearchParams();
  const router = useRouter();
  const questionId = params.get("question");
  const convId = params.get("c");
  const [status, setStatus] = useState<AIStatus | null>(null);
  const [convs, setConvs] = useState<Conversation[] | null>(null);
  const [listError, setListError] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingConv, setLoadingConv] = useState(false);
  const [questionLabel, setQuestionLabel] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [query, setQuery] = useState("");
  const [level, setLevel] = useState<number>(1);
  const [topic, setTopic] = useState<Topic | null>(null);
  const [toDelete, setToDelete] = useState<Conversation | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const loadList = useCallback(async () => {
    setListError(false);
    try {
      const [s, c] = await Promise.all([api("/ai/status", aiStatusSchema), api("/ai/tutor/conversations", z.array(conversationSchema))]);
      setStatus(s);
      setConvs(c);
    } catch (e) {
      setListError(true);
      setConvs((x) => x ?? []);
      toast.error(e instanceof Error ? e.message : "Gagal memuat");
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch awal
    void loadList();
  }, [loadList]);

  useEffect(() => {
    if (!convId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- percakapan baru
      setMessages([]);
      return;
    }
    setLoadingConv(true);
    api(`/ai/tutor/conversations/${convId}`, conversationDetailSchema)
      .then((d) => setMessages(d.messages))
      .catch(() => router.replace("/tutor"))
      .finally(() => setLoadingConv(false));
  }, [convId, router]);

  useEffect(() => {
    if (!questionId || convId) return;
    api(`/questions/${questionId}`, questionDetailSchema)
      .then((q) => setQuestionLabel(`${q.code}: ${q.stem_ja}`))
      .catch(() => setQuestionLabel(null));
  }, [questionId, convId]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, sending]);

  // Konteks terakhir yang sudah dikirim di percakapan ini (dari pesan user)
  const lastCtx = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === "user") {
        const c = splitContext(messages[i].content).ctx;
        if (c) return c;
      }
    }
    return null;
  }, [messages]);

  async function send(text: string) {
    const body = text.trim();
    if (!body || sending) return;
    // Level/topik dikirim sebagai baris konteks di awal pesan, hanya bila berubah. API tidak diubah.
    const ctx = contextLabel(level, topic);
    const content = ctx !== lastCtx ? `[Konteks: ${ctx}]\n${body}` : body;
    setSending(true);
    setInput("");
    setMessages((m) => [...m, { id: `tmp-${Date.now()}`, role: "user", content, created_at: new Date().toISOString() }]);
    try {
      const d = await api("/ai/tutor/messages", conversationDetailSchema, {
        method: "POST",
        body: { content, conversation_id: convId, question_id: convId ? null : questionId },
      });
      setMessages(d.messages);
      if (d.id !== convId) router.replace(`/tutor?c=${d.id}`);
      void loadList();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "AI Tutor gagal menjawab");
      setMessages((m) => m.filter((x) => !x.id.startsWith("tmp-")));
      setInput(body);
    } finally {
      setSending(false);
    }
  }

  async function remove(c: Conversation) {
    try {
      await api(`/ai/tutor/conversations/${c.id}`, null, { method: "DELETE" });
      if (c.id === convId) router.replace("/tutor");
      setToDelete(null);
      await loadList();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal menghapus");
    }
  }

  const grouped = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = (convs ?? []).filter((c) => !q || (c.title ?? "percakapan").toLowerCase().includes(q));
    const map = new Map<string, Conversation[]>();
    for (const c of list) {
      const g = dayGroup(c.updated_at);
      map.set(g, [...(map.get(g) ?? []), c]);
    }
    return GROUP_ORDER.filter((g) => map.has(g)).map((g) => ({ group: g, items: map.get(g)! }));
  }, [convs, query]);

  const configured = !!status?.configured;
  const cards = suggestions(level, topic);

  return (
    <div className="manabi-glass manabi-tutor">
      <SceneBackdrop theme="tutor-momiji" />
      <div className="w-full max-w-[1280px]">
        {/* Judul: maskot + AI Tutor + マナビ　先生 */}
        <header className="mb-4 flex items-center gap-3 sm:gap-4">
          <TutorMascot className="size-20 shrink-0 sm:size-28" />
          <div className="min-w-0">
            <h1 className="font-serif-jp text-4xl leading-none font-bold tracking-tight text-[#202a3d] sm:text-5xl dark:text-white">AI Tutor</h1>
            <div className="relative mt-2 inline-block px-5 py-1">
              <BrushStroke className="absolute inset-0 h-full w-full" />
              <p lang="ja" className="font-serif-jp relative text-xl font-bold tracking-[0.2em] text-white sm:text-2xl">
                マナビ　先生
              </p>
            </div>
            <p className="mt-2 text-sm text-[#2c3547] [text-shadow:0_1px_3px_rgb(255_255_255/0.9)] sm:text-base dark:text-white/90 dark:[text-shadow:none]">
              Tanya grammar, kosakata, atau soal tertentu. Jawaban AI bisa keliru, cek ulang hal penting.
            </p>
          </div>
        </header>

        {status && !configured && (
          <Alert className="bg-card mb-4">
            <AlertTitle>AI belum aktif</AlertTitle>
            <AlertDescription>AI Tutor bisa dipakai setelah API key AI diisi di server.</AlertDescription>
          </Alert>
        )}

        <div className="grid gap-4 lg:h-[calc(100dvh-15.5rem)] lg:min-h-[560px] lg:grid-cols-[300px_minmax(0,1fr)]">
          {/* ---------------- riwayat */}
          <aside className="bg-card order-2 flex min-h-0 flex-col rounded-[20px] border p-4 lg:order-1" aria-labelledby="hist-title">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 id="hist-title" className="flex items-center gap-2 text-lg font-bold">
                <MessagesSquare className="text-primary size-5" aria-hidden /> Riwayat Percakapan
              </h2>
              <Button
                size="icon"
                className="tutor-red size-9 rounded-xl text-white"
                aria-label="Percakapan baru"
                title="Percakapan baru"
                onClick={() => {
                  router.push("/tutor");
                  inputRef.current?.focus();
                }}
              >
                <Plus />
              </Button>
            </div>
            <label className="bg-background/80 mb-3 flex items-center gap-2 rounded-xl border px-3 py-2">
              <Search className="text-muted-foreground size-4" aria-hidden />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Cari percakapan..."
                aria-label="Cari percakapan"
                className="min-w-0 flex-1 bg-transparent text-sm outline-none"
              />
            </label>
            <div className="min-h-0 flex-1 overflow-y-auto pr-1" data-testid="tutor-history">
              {convs === null ? (
                <div className="space-y-2">
                  {[0, 1, 2].map((i) => (
                    <Skeleton key={i} className="h-9 w-full" />
                  ))}
                </div>
              ) : listError ? (
                <p className="text-sm">
                  Gagal memuat riwayat.{" "}
                  <button type="button" className="text-primary underline" onClick={() => void loadList()}>
                    Coba lagi
                  </button>
                </p>
              ) : grouped.length === 0 ? (
                <p className="text-muted-foreground text-sm">{query ? "Tidak ada percakapan yang cocok." : "Belum ada percakapan."}</p>
              ) : (
                grouped.map(({ group, items }) => (
                  <div key={group} className="mb-3">
                    <p className="text-primary mb-1 px-1 text-xs font-bold">{group}</p>
                    <ul className="space-y-0.5">
                      {items.map((c) => (
                        <li
                          key={c.id}
                          className={cn(
                            "group flex items-center gap-1 rounded-xl",
                            c.id === convId ? "bg-accent" : "hover:bg-accent/70",
                          )}
                        >
                          <Link
                            href={`/tutor?c=${c.id}`}
                            className="flex min-w-0 flex-1 items-center gap-2 px-2 py-2 text-sm"
                            aria-current={c.id === convId ? "page" : undefined}
                          >
                            <MessageCircle className="text-muted-foreground size-4 shrink-0" aria-hidden />
                            <span className="min-w-0 flex-1 truncate" lang="ja">
                              {c.title ? splitContext(c.title).body || c.title : "Percakapan"}
                            </span>
                            <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
                              {group === "Hari Ini" || group === "Kemarin"
                                ? new Date(c.updated_at).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })
                                : new Date(c.updated_at).toLocaleDateString("id-ID", { day: "numeric", month: "short" })}
                            </span>
                          </Link>
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <button
                                type="button"
                                className="text-muted-foreground hover:text-foreground mr-1 rounded p-1"
                                aria-label="Opsi percakapan"
                              >
                                <MoreVertical className="size-4" />
                              </button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem variant="destructive" onSelect={() => setToDelete(c)}>
                                <Trash2 /> Hapus
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))
              )}
            </div>
            {configured && (
              <p className="text-muted-foreground border-t pt-2 text-xs">
                Pemakaian AI 24 jam: {status!.used_last_24h}/{status!.daily_limit}
              </p>
            )}
          </aside>

          {/* ---------------- chat */}
          <section className="bg-card order-1 flex min-h-[620px] flex-col rounded-[20px] border p-3 sm:p-4 lg:order-2 lg:min-h-0" aria-label="Percakapan AI Tutor">
            <div className="mb-3 flex flex-wrap gap-2" role="toolbar" aria-label="Level dan topik">
              <label className="tutor-red relative flex items-center gap-2 rounded-2xl py-2 pr-8 pl-3 text-sm font-bold text-white">
                <GraduationCap className="size-5" aria-hidden />
                <select
                  value={level}
                  onChange={(e) => setLevel(Number(e.target.value))}
                  aria-label="Level JLPT"
                  className="cursor-pointer appearance-none bg-transparent font-bold outline-none [&>option]:text-[#202a3d]"
                >
                  {LEVELS.map((l) => (
                    <option key={l} value={l}>
                      JLPT N{l}
                    </option>
                  ))}
                </select>
                <ChevronDown className="pointer-events-none absolute right-2.5 size-4" aria-hidden />
              </label>
              {TOPICS.map((t) => {
                const on = topic === t.key;
                return (
                  <button
                    key={t.key}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setTopic(on ? null : t.key)}
                    className={cn(
                      "flex items-center gap-2 rounded-2xl border px-3 py-1.5 text-left transition-colors",
                      on ? "border-primary text-primary bg-white/95 dark:bg-white/10" : "bg-background/70 hover:bg-background/95",
                    )}
                  >
                    <t.icon className="size-5 shrink-0" aria-hidden />
                    <span className="leading-tight">
                      <span className="block text-sm font-bold">{t.label}</span>
                      <span lang="ja" className={cn("block text-xs", on ? "text-primary" : "text-muted-foreground")}>
                        {t.ja}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>

            {questionLabel && !convId && (
              <p className="bg-background/70 mb-2 rounded-xl border p-2 text-sm" lang="ja">
                Membahas soal {questionLabel}
              </p>
            )}

            <div className="min-h-0 flex-1 overflow-y-auto px-1" aria-live="polite" data-testid="tutor-messages">
              {loadingConv && messages.length === 0 ? (
                <div className="space-y-3 p-2">
                  <Skeleton className="ml-auto h-12 w-2/3" />
                  <Skeleton className="h-24 w-3/4" />
                </div>
              ) : messages.length === 0 && !sending ? (
                <div className="flex flex-col items-center py-4 text-center">
                  <TutorMascot pose="wave" className="size-24 sm:size-28" />
                  <h2 lang="ja" className="font-serif-jp mt-2 text-2xl leading-snug font-bold sm:text-3xl">
                    こんにちは！
                    <br />
                    マナビ 先生 です。
                  </h2>
                  <p className="text-muted-foreground mt-2 max-w-md text-sm">
                    Silakan ajukan pertanyaan tentang bahasa Jepang, JLPT, atau strategi belajar. Saya siap membantu Anda.
                  </p>
                  <div className="mt-5 w-full text-left">
                    <p className="mb-2 flex items-center gap-1.5 text-sm font-bold">
                      <span className="text-primary" aria-hidden>
                        ✿
                      </span>{" "}
                      Contoh Pertanyaan
                    </p>
                    <div className="grid gap-3 sm:grid-cols-3">
                      {cards.map((c) => (
                        <button
                          key={c.text}
                          type="button"
                          onClick={() => void send(c.text)}
                          disabled={!configured || sending}
                          className="bg-background/80 hover:bg-background group flex flex-col gap-2 rounded-2xl border p-3 text-left text-sm shadow-[0_4px_12px_rgb(60_40_45/0.05)] transition-all hover:-translate-y-0.5 disabled:cursor-not-allowed disabled:opacity-60 motion-reduce:hover:translate-y-0"
                        >
                          <c.icon className="text-primary size-6" aria-hidden />
                          <span lang="ja" className="flex-1">
                            {c.text}
                          </span>
                          <span className="bg-accent text-primary ml-auto grid size-6 place-items-center rounded-full" aria-hidden>
                            <ArrowRight className="size-3.5" />
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="mx-auto grid max-w-[850px] gap-3 py-2">
                  {messages.map((m) => {
                    const { ctx, body } = splitContext(m.content);
                    const mine = m.role === "user";
                    return (
                      <div key={m.id} className={cn("flex", mine ? "justify-end" : "justify-start")}>
                        <CollectZone
                          source={{ module: "tutor", label: "AI Tutor" }}
                          className={cn(
                            "max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap",
                            mine
                              ? "rounded-br-sm bg-[#c91f35] text-white"
                              : "bg-background/90 rounded-bl-sm border border-[rgb(220_205_205/0.6)]",
                          )}
                        >
                          <p className={cn("mb-1 text-[11px] font-semibold", mine ? "text-white/80" : "text-primary")}>
                            {mine ? "Kamu" : "AI Tutor マナビ先生"}
                            {ctx && (
                              <span className={cn("ml-2 rounded-full px-2 py-0.5 font-normal", mine ? "bg-white/20" : "bg-accent")}>
                                {ctx}
                              </span>
                            )}
                          </p>
                          {body}
                        </CollectZone>
                      </div>
                    );
                  })}
                  {sending && (
                    <div className="text-muted-foreground flex items-center gap-2 text-sm">
                      <Loader2 className="size-4 animate-spin" /> マナビ先生 sedang menulis...
                    </div>
                  )}
                </div>
              )}
              <div ref={endRef} />
            </div>

            <form
              className="bg-background/90 mt-3 flex items-end gap-2 rounded-2xl border border-[rgb(221_91_105/0.35)] p-2 pl-3 shadow-[0_4px_12px_rgb(60_40_45/0.06)]"
              onSubmit={(e) => {
                e.preventDefault();
                void send(input);
              }}
            >
              <textarea
                ref={inputRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void send(input);
                  }
                }}
                rows={1}
                maxLength={4000}
                placeholder="Tulis pertanyaan... (Enter kirim, Shift+Enter baris baru)"
                aria-label="Pesan untuk AI Tutor"
                disabled={!configured}
                className="max-h-32 min-h-10 min-w-0 flex-1 resize-y bg-transparent py-2 text-sm outline-none disabled:cursor-not-allowed"
              />
              <Button
                type="submit"
                size="icon"
                className="tutor-red size-11 shrink-0 rounded-xl text-white"
                disabled={sending || !input.trim() || !configured}
                aria-label="Kirim"
              >
                {sending ? <Loader2 className="animate-spin" /> : <SendHorizontal />}
              </Button>
            </form>
            <p className="text-muted-foreground pt-1.5 text-center text-[11px]">
              Level dan topik yang dipilih ikut dikirim sebagai konteks. Jawaban AI bisa keliru.
            </p>
          </section>
        </div>
      </div>

      <Dialog open={toDelete !== null} onOpenChange={(o) => !o && setToDelete(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Hapus percakapan?</DialogTitle>
            <DialogDescription>
              &ldquo;{toDelete?.title ? splitContext(toDelete.title).body : "Percakapan"}&rdquo; dan semua pesannya akan dihapus permanen.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setToDelete(null)}>
              Batal
            </Button>
            <Button variant="destructive" onClick={() => toDelete && void remove(toDelete)}>
              <Trash2 /> Hapus
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
