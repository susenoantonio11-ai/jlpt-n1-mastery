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
  History,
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
import { LanguageSelect } from "@/components/auth/language-select";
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
import { I18nProvider, INTL_LOCALE, useI18n, type I18nKey } from "@/lib/i18n/auth-i18n";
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

const k = (x: string) => x as I18nKey;
const SUGGESTION_ICONS: Record<Topic | "default", (typeof BookOpen)[]> = {
  default: [BookOpen, Layers, BarChart3],
  grammar: [BookOpen, Layers, BarChart3],
  kotoba: [Layers, BookOpen, BarChart3],
  kanji: [Type, BookOpen, BarChart3],
  choukai: [Headphones, BookOpen, BarChart3],
  dokkai: [BookOpenText, BookOpen, BarChart3],
};

/** Contoh pertanyaan per topik (teks dari kamus i18n). Hanya mengisi composer, bukan jawaban demo. */
function useSuggestions(level: number, topic: Topic | null) {
  const { t } = useI18n();
  const key = topic ?? "grammar";
  return SUGGESTION_ICONS[topic ?? "default"].map((icon, i) => ({
    icon,
    text: t(k(`tutor.s_${key}_${i + 1}`), { n: `N${level}` }),
  }));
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
  if (diff <= 0) return "today";
  if (diff === 1) return "yesterday";
  if (diff < 7) return "week";
  return "older";
}
const GROUP_ORDER = ["today", "yesterday", "week", "older"];

/** Batas percakapan yang isinya ikut dicari (detail diambil dari API yang sudah ada, lalu disimpan di memori). */
const CONTENT_SEARCH_CAP = 30;

/** Render jawaban dengan aman: hanya **tebal** dan `kode`, semua lewat elemen React (tanpa HTML mentah). */
function SafeText({ text }: { text: string }) {
  const parts = text.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/g);
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith("**") && p.endsWith("**") && p.length > 4 ? (
          <strong key={i}>{p.slice(2, -2)}</strong>
        ) : p.startsWith("`") && p.endsWith("`") && p.length > 2 ? (
          <code key={i}>{p.slice(1, -1)}</code>
        ) : (
          p
        ),
      )}
    </>
  );
}

export function TutorChat() {
  return (
    <I18nProvider>
      <TutorChatInner />
    </I18nProvider>
  );
}

function TutorChatInner() {
  const { t, locale } = useI18n();
  const intl = INTL_LOCALE[locale];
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
  const [histOpen, setHistOpen] = useState(false);
  const [contentIdx, setContentIdx] = useState<Record<string, string>>({});
  const [searchingContent, setSearchingContent] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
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
      toast.error(e instanceof Error ? e.message : t("tutor.failLoad"));
    }
  }, [t]);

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

  // Gulir hanya di dalam daftar pesan (bukan jendela), dan hanya bila ada pesan.
  useEffect(() => {
    const box = listRef.current;
    if (!box || (messages.length === 0 && !sending)) return;
    box.scrollTo({ top: box.scrollHeight, behavior: "smooth" });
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
      setContentIdx((x) => ({ ...x, [d.id]: d.messages.map((m) => m.content).join("\n").toLowerCase() }));
      if (d.id !== convId) router.replace(`/tutor?c=${d.id}`);
      void loadList();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("tutor.failAnswer"));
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
      toast.error(e instanceof Error ? e.message : t("tutor.failDelete"));
    }
  }

  // Pencarian isi: detail percakapan diambil lewat GET /ai/tutor/conversations/{id} yang sudah ada,
  // hanya saat ada kata kunci, dibatasi CONTENT_SEARCH_CAP percakapan terbaru, dan disimpan di memori.
  const q = query.trim().toLowerCase();
  useEffect(() => {
    if (q.length < 2 || !convs) return;
    const missing = convs.slice(0, CONTENT_SEARCH_CAP).filter((c) => contentIdx[c.id] === undefined);
    if (missing.length === 0) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      setSearchingContent(true);
      const found: Record<string, string> = {};
      for (let i = 0; i < missing.length; i += 5) {
        const batch = await Promise.all(
          missing.slice(i, i + 5).map((c) =>
            api(`/ai/tutor/conversations/${c.id}`, conversationDetailSchema)
              .then((d) => [c.id, d.messages.map((m) => m.content).join("\n").toLowerCase()] as const)
              .catch(() => [c.id, ""] as const),
          ),
        );
        for (const [id, text] of batch) found[id] = text;
        if (cancelled) return;
      }
      setContentIdx((x) => ({ ...x, ...found }));
      setSearchingContent(false);
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      setSearchingContent(false);
    };
  }, [q, convs, contentIdx]);

  const grouped = useMemo(() => {
    const list = (convs ?? []).filter(
      (c) => !q || (c.title ?? "").toLowerCase().includes(q) || (contentIdx[c.id] ?? "").includes(q),
    );
    const map = new Map<string, Conversation[]>();
    for (const c of list) {
      const g = dayGroup(c.updated_at);
      map.set(g, [...(map.get(g) ?? []), c]);
    }
    return GROUP_ORDER.filter((g) => map.has(g)).map((g) => ({ group: g, items: map.get(g)! }));
  }, [convs, q, contentIdx]);

  const configured = !!status?.configured;
  const cards = useSuggestions(level, topic);
  const convCount = convs?.length ?? 0;

  function fillExample(text: string) {
    setInput(text);
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(text.length, text.length);
    });
  }

  const historyPanel = (
    <aside
      id="tutor-history-panel"
      className={cn(
        "bg-card min-h-0 flex-col rounded-[20px] border p-4",
        histOpen ? "flex max-h-[70vh]" : "hidden",
        "lg:flex lg:max-h-none",
      )}
      aria-labelledby="hist-title"
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 id="hist-title" className="flex min-w-0 items-center gap-2 text-lg font-bold">
          <MessagesSquare className="text-primary size-5 shrink-0" aria-hidden /> <span className="truncate">{t("tutor.historyTitle")}</span>
        </h2>
        <Button
          size="icon"
          className="tutor-red size-9 shrink-0 rounded-full text-white"
          aria-label={t("tutor.newChat")}
          title={t("tutor.newChat")}
          onClick={() => {
            router.push("/tutor");
            setHistOpen(false);
            inputRef.current?.focus();
          }}
        >
          <Plus />
        </Button>
      </div>
      <label className="bg-background/80 mb-1 flex items-center gap-2 rounded-xl border px-3 py-2 focus-within:ring-2 focus-within:ring-[var(--ring)]/40">
        <Search className="text-muted-foreground size-4" aria-hidden />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("tutor.search")}
          aria-label={t("tutor.searchLabel")}
          className="min-w-0 flex-1 bg-transparent text-sm outline-none"
        />
      </label>
      <p className="text-muted-foreground mb-2 min-h-4 px-1 text-[11px]" aria-live="polite">
        {q.length >= 2
          ? searchingContent
            ? t("tutor.searchingContent")
            : convCount > CONTENT_SEARCH_CAP
              ? t("tutor.searchCap", { n: CONTENT_SEARCH_CAP })
              : ""
          : ""}
      </p>
      <div className="min-h-0 flex-1 overflow-y-auto pr-1" data-testid="tutor-history">
        {convs === null ? (
          <div className="space-y-2">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-9 w-full" />
            ))}
          </div>
        ) : listError ? (
          <p className="text-sm">
            {t("tutor.loadFail")}{" "}
            <button type="button" className="text-primary underline" onClick={() => void loadList()}>
              {t("tutor.retry")}
            </button>
          </p>
        ) : grouped.length === 0 ? (
          <p className="text-muted-foreground text-sm">{query ? t("tutor.noMatch") : t("tutor.noConv")}</p>
        ) : (
          grouped.map(({ group, items }) => (
            <div key={group} className="mb-3">
              <p className="text-primary mb-1 px-1 text-xs font-bold">{t(k(`tutor.g_${group}`))}</p>
              <ul className="space-y-0.5">
                {items.map((c) => (
                  <li
                    key={c.id}
                    className={cn("group flex items-center gap-1 rounded-xl", c.id === convId ? "bg-accent" : "hover:bg-accent/70")}
                  >
                    <Link
                      href={`/tutor?c=${c.id}`}
                      onClick={() => setHistOpen(false)}
                      className="flex min-w-0 flex-1 items-center gap-2 rounded-xl px-2 py-2 text-sm focus-visible:ring-2 focus-visible:ring-[var(--ring)]/50 focus-visible:outline-none"
                      aria-current={c.id === convId ? "page" : undefined}
                    >
                      <MessageCircle className="text-muted-foreground size-4 shrink-0" aria-hidden />
                      <span className="min-w-0 flex-1 truncate" lang="ja">
                        {c.title ? splitContext(c.title).body || c.title : t("tutor.untitled")}
                      </span>
                      <time dateTime={c.updated_at} className="text-muted-foreground shrink-0 text-xs tabular-nums">
                        {group === "today" || group === "yesterday"
                          ? new Date(c.updated_at).toLocaleTimeString(intl, { hour: "2-digit", minute: "2-digit" })
                          : new Date(c.updated_at).toLocaleDateString(intl, { day: "numeric", month: "short" })}
                      </time>
                    </Link>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button
                          type="button"
                          className="text-muted-foreground hover:text-foreground mr-1 rounded p-1 focus-visible:ring-2 focus-visible:ring-[var(--ring)]/50 focus-visible:outline-none"
                          aria-label={t("tutor.options")}
                        >
                          <MoreVertical className="size-4" />
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem variant="destructive" onSelect={() => setToDelete(c)}>
                          <Trash2 /> {t("tutor.delete")}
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
      <p className="text-muted-foreground border-t pt-2 text-xs" data-testid="tutor-usage">
        {configured && status ? t("tutor.usage", { used: status.used_last_24h, limit: status.daily_limit }) : t("tutor.usageUnknown")}
      </p>
    </aside>
  );

  return (
    <div className="manabi-glass manabi-tutor manabi-tutor-v2 relative" data-testid="tutor-page">
      <SceneBackdrop theme="tutor-autumn" />
      <div className="mx-auto w-full max-w-[var(--ai-content-max-width)]">
        {/* 40% atas: pemandangan momiji, judul + maskot duduk di dasarnya */}
        <header className="manabi-tutor-hero pb-4">
          <div className="mb-auto flex justify-end pb-4">
            <LanguageSelect />
          </div>
          <div className="ai-hero-glow flex w-fit max-w-full min-w-0 items-center gap-3 sm:gap-4">
            <TutorMascot className="size-20 shrink-0 sm:size-28" />
            <div className="min-w-0">
              <h1 className="font-serif-jp text-4xl leading-none font-bold tracking-tight text-[var(--ai-title)] sm:text-5xl">{t("tutor.title")}</h1>
              <div className="relative mt-2 inline-block px-5 py-1">
                <BrushStroke className="absolute inset-0 h-full w-full" />
                <p lang="ja" className="font-serif-jp relative text-xl font-bold tracking-[0.2em] text-white sm:text-2xl">
                  {t("tutor.titleJa")}
                </p>
              </div>
              <p className="mt-2 max-w-xl text-sm font-medium text-[var(--ai-text)] sm:text-base">{t("tutor.subtitle")}</p>
            </div>
          </div>
        </header>

        {status && !configured && (
          <Alert className="bg-card mb-4">
            <AlertTitle>{t("tutor.aiOffTitle")}</AlertTitle>
            <AlertDescription>{t("tutor.aiOffBody")}</AlertDescription>
          </Alert>
        )}

        {/* Mobile/tablet kecil: riwayat menjadi panel yang dapat dibuka */}
        <div className="mb-3 lg:hidden">
          <Button
            variant="outline"
            className="bg-card rounded-full"
            aria-expanded={histOpen}
            aria-controls="tutor-history-panel"
            onClick={() => setHistOpen((o) => !o)}
          >
            <History aria-hidden /> {histOpen ? t("tutor.hideHistory") : t("tutor.showHistory", { n: convCount })}
          </Button>
        </div>

        {/* 60% bawah: workspace */}
        <div className="ai-workspace grid gap-4 pb-2 lg:pb-0">
          {historyPanel}

          {/* ---------------- chat */}
          <section className="bg-card flex min-h-[600px] flex-col rounded-[20px] border p-3 sm:p-4 lg:min-h-0" aria-label={t("tutor.chatLabel")}>
            <div className="mb-3 flex flex-wrap gap-2" role="toolbar" aria-label={t("tutor.toolbar")}>
              <label className="tutor-red relative flex items-center gap-2 rounded-2xl py-2 pr-8 pl-3 text-sm font-bold text-white focus-within:ring-2 focus-within:ring-white/70">
                <GraduationCap className="size-5" aria-hidden />
                <select
                  value={level}
                  onChange={(e) => setLevel(Number(e.target.value))}
                  aria-label={t("tutor.level")}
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
              {TOPICS.map((tp) => {
                const on = topic === tp.key;
                return (
                  <button
                    key={tp.key}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setTopic(on ? null : tp.key)}
                    className={cn(
                      "flex items-center gap-2 rounded-2xl border px-3 py-1.5 text-left transition-colors focus-visible:ring-2 focus-visible:ring-[var(--ring)]/50 focus-visible:outline-none",
                      on ? "border-primary text-primary bg-white/95 dark:bg-white/10" : "bg-background/70 hover:bg-background/95",
                    )}
                  >
                    <tp.icon className="size-5 shrink-0" aria-hidden />
                    <span className="leading-tight">
                      <span className="block text-sm font-bold">{t(k(`tutor.t_${tp.key}`))}</span>
                      {locale !== "ja" && (
                        <span lang="ja" className={cn("block text-xs", on ? "text-primary" : "text-muted-foreground")}>
                          {tp.ja}
                        </span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>

            {questionLabel && !convId && (
              <p className="bg-background/70 mb-2 rounded-xl border p-2 text-sm" lang="ja">
                {t("tutor.discussQ", { q: questionLabel })}
              </p>
            )}

            <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto px-1" aria-live="polite" data-testid="tutor-messages">
              {loadingConv && messages.length === 0 ? (
                <div className="space-y-3 p-2">
                  <Skeleton className="ml-auto h-12 w-2/3" />
                  <Skeleton className="h-24 w-3/4" />
                </div>
              ) : messages.length === 0 && !sending ? (
                <div className="flex flex-col items-center py-1 text-center">
                  <TutorMascot pose="wave" className="size-20 sm:size-24 lg:size-14" />
                  <h2 lang="ja" className="font-serif-jp mt-1 text-2xl leading-snug font-bold sm:text-3xl lg:text-[26px]">
                    {t("tutor.helloLine1")}
                    <br className="lg:hidden" />
                    <span className="hidden lg:inline"> </span>
                    {t("tutor.helloLine2")}
                  </h2>
                  <p className="text-muted-foreground mt-1 max-w-md text-sm leading-snug">{t("tutor.helloBody")}</p>
                  <div className="mt-3 w-full text-left">
                    <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                      <p className="flex items-center gap-1.5 text-sm font-bold">
                        <span className="text-primary" aria-hidden>
                          ✿
                        </span>{" "}
                        {t("tutor.examples")}
                      </p>
                      <p className="text-muted-foreground text-xs">{t("tutor.exampleHint")}</p>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-3">
                      {cards.map((c) => (
                        <button
                          key={c.text}
                          type="button"
                          data-testid="tutor-example"
                          onClick={() => fillExample(c.text)}
                          disabled={!configured}
                          className="bg-background/80 hover:bg-background group relative flex gap-2.5 rounded-2xl border p-3 pb-7 text-left text-sm leading-snug shadow-[0_4px_12px_rgb(60_40_45/0.05)] transition-all hover:-translate-y-0.5 focus-visible:ring-2 focus-visible:ring-[var(--ring)]/50 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60 motion-reduce:hover:translate-y-0"
                        >
                          <c.icon className="text-primary size-5 shrink-0" aria-hidden />
                          <span lang="ja" className="flex-1">
                            {c.text}
                          </span>
                          <span className="bg-accent text-primary absolute right-2.5 bottom-2 grid size-5 place-items-center rounded-full" aria-hidden>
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
                            "ai-md max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap",
                            mine
                              ? "rounded-br-sm bg-[#c91f35] text-white"
                              : "bg-background/90 rounded-bl-sm border border-[rgb(220_205_205/0.6)]",
                          )}
                        >
                          <p className={cn("mb-1 text-[11px] font-semibold", mine ? "text-white/80" : "text-primary")}>
                            {mine ? t("tutor.you") : t("tutor.tutorName")}
                            {ctx && (
                              <span className={cn("ml-2 rounded-full px-2 py-0.5 font-normal", mine ? "bg-white/20" : "bg-accent")}>
                                {ctx}
                              </span>
                            )}
                          </p>
                          {mine ? body : <SafeText text={body} />}
                        </CollectZone>
                      </div>
                    );
                  })}
                  {sending && (
                    <div className="text-muted-foreground flex items-center gap-2 text-sm">
                      <Loader2 className="size-4 animate-spin" /> {t("tutor.writing")}
                    </div>
                  )}
                </div>
              )}
            </div>

            <form
              className="bg-background/90 mt-2 flex items-end gap-2 rounded-2xl border border-[rgb(221_91_105/0.35)] p-2 pl-3 shadow-[0_4px_12px_rgb(60_40_45/0.06)] focus-within:ring-2 focus-within:ring-[var(--ring)]/30"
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
                placeholder={t("tutor.placeholder")}
                aria-label={t("tutor.inputLabel")}
                aria-describedby="tutor-hint"
                disabled={!configured}
                className="max-h-32 min-h-14 min-w-0 sm:min-h-10 flex-1 resize-y bg-transparent py-2 text-sm outline-none disabled:cursor-not-allowed"
              />
              <Button
                type="submit"
                size="icon"
                className="tutor-red size-11 shrink-0 rounded-xl text-white"
                disabled={sending || !input.trim() || !configured}
                aria-label={t("tutor.send")}
                title={t("tutor.send")}
              >
                {sending ? <Loader2 className="animate-spin" /> : <SendHorizontal />}
              </Button>
            </form>
            <p id="tutor-hint" className="text-muted-foreground pt-1.5 text-center text-[11px]">
              {t("tutor.hint")}
            </p>
          </section>
        </div>
      </div>

      <Dialog open={toDelete !== null} onOpenChange={(o) => !o && setToDelete(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("tutor.delTitle")}</DialogTitle>
            <DialogDescription>
              {t("tutor.delBody", { title: toDelete?.title ? splitContext(toDelete.title).body : t("tutor.untitled") })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setToDelete(null)}>
              {t("tutor.cancel")}
            </Button>
            <Button variant="destructive" onClick={() => toDelete && void remove(toDelete)}>
              <Trash2 /> {t("tutor.delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
