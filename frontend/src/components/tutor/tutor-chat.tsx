"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Bot, Loader2, MessageSquarePlus, Send, Trash2 } from "lucide-react";
import { CollectZone } from "@/components/collect/collect-provider";
import { PageHeader } from "@/components/layout/page-header";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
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
import { z } from "zod";

const SUGGESTIONS = [
  "Apa beda 〜ものの dan 〜にもかかわらず?",
  "Jelaskan 〜をよそに dengan 3 contoh kalimat.",
  "Bagaimana strategi mengerjakan soal 文の組み立て (menyusun kalimat)?",
];

export function TutorChat() {
  const params = useSearchParams();
  const router = useRouter();
  const questionId = params.get("question");
  const convId = params.get("c");
  const [status, setStatus] = useState<AIStatus | null>(null);
  const [convs, setConvs] = useState<Conversation[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [questionLabel, setQuestionLabel] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  const loadList = useCallback(async () => {
    try {
      const [s, c] = await Promise.all([api("/ai/status", aiStatusSchema), api("/ai/tutor/conversations", z.array(conversationSchema))]);
      setStatus(s);
      setConvs(c);
    } catch (e) {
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
    api(`/ai/tutor/conversations/${convId}`, conversationDetailSchema)
      .then((d) => setMessages(d.messages))
      .catch(() => router.replace("/tutor"));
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

  async function send(text: string) {
    const content = text.trim();
    if (!content || sending) return;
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
      setInput(content);
    } finally {
      setSending(false);
    }
  }

  async function remove(id: string) {
    try {
      await api(`/ai/tutor/conversations/${id}`, null, { method: "DELETE" });
      if (id === convId) router.replace("/tutor");
      await loadList();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Gagal menghapus");
    }
  }

  return (
    <>
      <PageHeader
        title="AI Tutor"
        description="Tanya grammar, kosakata, atau soal tertentu. Jawaban AI bisa keliru, cek ulang hal penting."
        actions={
          <Button variant="outline" onClick={() => router.push("/tutor")}>
            <MessageSquarePlus /> Percakapan baru
          </Button>
        }
      />
      {status && !status.configured && (
        <Alert className="mb-4">
          <AlertTitle>AI belum aktif</AlertTitle>
          <AlertDescription>AI Tutor bisa dipakai setelah API key AI diisi di server.</AlertDescription>
        </Alert>
      )}
      <div className="grid gap-4 lg:grid-cols-[16rem_1fr]">
        <Card className="h-fit">
          <CardContent className="space-y-1 text-sm">
            <p className="text-muted-foreground mb-2 text-xs font-medium uppercase">Riwayat</p>
            {convs.length === 0 && <p className="text-muted-foreground">Belum ada percakapan.</p>}
            {convs.map((c) => (
              <div key={c.id} className={`group flex items-center gap-1 rounded-md ${c.id === convId ? "bg-muted" : "hover:bg-muted/60"}`}>
                <Link href={`/tutor?c=${c.id}`} className="min-w-0 flex-1 truncate px-2 py-1.5">
                  {c.title ?? "Percakapan"}
                </Link>
                <button
                  type="button"
                  className="text-muted-foreground hover:text-destructive p-1 opacity-0 group-hover:opacity-100 focus:opacity-100"
                  onClick={() => void remove(c.id)}
                  aria-label="Hapus percakapan"
                >
                  <Trash2 className="size-4" />
                </button>
              </div>
            ))}
            {status?.configured && (
              <p className="text-muted-foreground pt-3 text-xs">
                Pemakaian AI 24 jam: {status.used_last_24h}/{status.daily_limit}
              </p>
            )}
          </CardContent>
        </Card>
        <Card className="flex min-h-[60vh] flex-col">
          <CardContent className="flex flex-1 flex-col gap-3">
            {questionLabel && !convId && (
              <p className="bg-muted rounded-md p-2 text-sm" lang="ja">
                Membahas soal {questionLabel}
              </p>
            )}
            <div className="flex-1 space-y-3 overflow-y-auto" aria-live="polite">
              {messages.length === 0 && !sending && (
                <div className="text-muted-foreground flex flex-col items-center gap-3 py-10 text-center text-sm">
                  <Bot className="size-10" />
                  <p>Mulai dengan pertanyaan, misalnya:</p>
                  <div className="flex flex-wrap justify-center gap-2">
                    {SUGGESTIONS.map((s) => (
                      <Button key={s} size="sm" variant="outline" onClick={() => void send(s)} disabled={!status?.configured}>
                        {s}
                      </Button>
                    ))}
                  </div>
                </div>
              )}
              {messages.map((m) => (
                <div key={m.id} className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}>
                  <CollectZone
                    source={{ module: "tutor", label: "AI Tutor" }}
                    className={`max-w-[85%] rounded-lg px-3 py-2 text-sm whitespace-pre-wrap ${
                      m.role === "user" ? "bg-primary text-primary-foreground" : "bg-muted"
                    }`}
                  >
                    {m.content}
                  </CollectZone>
                </div>
              ))}
              {sending && (
                <div className="text-muted-foreground flex items-center gap-2 text-sm">
                  <Loader2 className="size-4 animate-spin" /> AI Tutor sedang menulis...
                </div>
              )}
              <div ref={endRef} />
            </div>
            <form
              className="flex items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void send(input);
              }}
            >
              <Textarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void send(input);
                  }
                }}
                rows={2}
                maxLength={4000}
                placeholder="Tulis pertanyaan... (Enter kirim, Shift+Enter baris baru)"
                aria-label="Pesan untuk AI Tutor"
                disabled={!status?.configured}
              />
              <Button type="submit" disabled={sending || !input.trim() || !status?.configured} aria-label="Kirim">
                <Send />
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
