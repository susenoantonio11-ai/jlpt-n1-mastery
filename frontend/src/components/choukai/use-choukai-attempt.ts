"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError } from "@/lib/api";
import { attemptSchema, type Attempt } from "@/lib/choukai-schemas";

export type SaveState = "idle" | "saving" | "saved" | "error";
type Pending = { selected_option?: number | null; is_marked?: boolean };

/**
 * Sesi Choukai yang tersimpan di database. Setiap jawaban, tanda, dan posisi soal dikirim ke server
 * (digabung dalam jeda singkat), jadi sesi bisa dilanjutkan di perangkat lain dan tidak hilang saat halaman
 * ditutup. Batas waktu Exam Mode memakai jam server.
 */
export function useChoukaiAttempt(examId: string, mode: "exam" | "learning", enabled = true) {
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [marked, setMarked] = useState<Set<string>>(new Set());
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [error, setError] = useState<ApiError | null>(null);
  const offsetRef = useRef(0); // jam server - jam perangkat
  const pending = useRef<Map<string, Pending>>(new Map());
  const pendingCurrent = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inflight = useRef<Promise<void> | null>(null);
  const flushRef = useRef<() => Promise<void>>(async () => undefined);
  const attemptRef = useRef<Attempt | null>(null);

  const apply = useCallback((a: Attempt) => {
    attemptRef.current = a;
    setAttempt(a);
    if (a.server_now) offsetRef.current = new Date(a.server_now).getTime() - Date.now();
    const ans: Record<string, number> = {};
    const mk = new Set<string>();
    for (const r of a.responses) {
      if (r.selected_option != null) ans[r.question_id] = r.selected_option;
      if (r.is_marked) mk.add(r.question_id);
    }
    // Perubahan lokal yang belum terkirim tetap menang atas data server
    for (const [qid, p] of pending.current) {
      if (p.selected_option !== undefined) {
        if (p.selected_option == null) delete ans[qid];
        else ans[qid] = p.selected_option;
      }
      if (p.is_marked !== undefined) {
        if (p.is_marked) mk.add(qid);
        else mk.delete(qid);
      }
    }
    setAnswers(ans);
    setMarked(mk);
    setCurrentId((c) => pendingCurrent.current ?? c ?? a.current_question_id);
  }, []);

  const start = useCallback(
    async (restart = false) => {
      pending.current.clear();
      pendingCurrent.current = null;
      try {
        const a = await api(`/choukai/exams/${examId}/attempts`, attemptSchema, {
          method: "POST",
          body: { mode, restart },
        });
        setError(null);
        setCurrentId(a.current_question_id);
        apply(a);
        setSaveState("idle");
        return a;
      } catch (e) {
        setError(e instanceof ApiError ? e : new ApiError(0, "error", String(e)));
        return null;
      }
    },
    [examId, mode, apply],
  );

  // Muat atau lanjutkan sesi saat halaman dibuka
  useEffect(() => {
    if (!enabled) return;
    let off = false;
    api(`/choukai/exams/${examId}/attempts`, attemptSchema, { method: "POST", body: { mode, restart: false } })
      .then((a) => {
        if (off) return;
        setCurrentId(a.current_question_id);
        apply(a);
      })
      .catch((e) => {
        if (!off) setError(e instanceof ApiError ? e : new ApiError(0, "error", String(e)));
      });
    return () => {
      off = true;
    };
  }, [enabled, examId, mode, apply]);

  const flush = useCallback(async (): Promise<void> => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    if (inflight.current) await inflight.current;
    const a = attemptRef.current;
    if (!a || a.status !== "in_progress") return;
    if (pending.current.size === 0 && pendingCurrent.current == null) return;
    const batch = new Map(pending.current);
    const cur = pendingCurrent.current;
    pending.current.clear();
    pendingCurrent.current = null;
    setSaveState("saving");
    const run = (async () => {
      try {
        const next = await api(`/choukai/attempts/${a.id}`, attemptSchema, {
          method: "PATCH",
          body: {
            responses: [...batch].map(([question_id, p]) => ({ question_id, ...p })),
            ...(cur ? { current_question_id: cur } : {}),
          },
        });
        apply(next);
        setSaveState("saved");
      } catch (e) {
        if (e instanceof ApiError && (e.code === "choukai_time_up" || e.code === "choukai_attempt_submitted")) {
          apply(await api(`/choukai/attempts/${a.id}`, attemptSchema));
          setSaveState("saved");
          return;
        }
        // Gagal (mis. jaringan): kembalikan ke antrean, coba lagi sebentar lagi
        for (const [qid, p] of batch) pending.current.set(qid, { ...p, ...pending.current.get(qid) });
        if (cur && !pendingCurrent.current) pendingCurrent.current = cur;
        setSaveState("error");
        timer.current = setTimeout(() => void flushRef.current(), 4000);
      }
    })();
    inflight.current = run;
    await run;
    inflight.current = null;
  }, [apply]);

  useEffect(() => {
    flushRef.current = flush;
  }, [flush]);

  const schedule = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), 350);
  }, [flush]);

  const choose = useCallback(
    (qid: string, opt: number | null) => {
      setAnswers((s) => {
        const n = { ...s };
        if (opt == null) delete n[qid];
        else n[qid] = opt;
        return n;
      });
      pending.current.set(qid, { ...pending.current.get(qid), selected_option: opt });
      schedule();
    },
    [schedule],
  );

  const toggleMark = useCallback(
    (qid: string) => {
      setMarked((s) => {
        const n = new Set(s);
        const on = !n.has(qid);
        if (on) n.add(qid);
        else n.delete(qid);
        pending.current.set(qid, { ...pending.current.get(qid), is_marked: on });
        return n;
      });
      schedule();
    },
    [schedule],
  );

  const moveTo = useCallback(
    (qid: string) => {
      setCurrentId(qid);
      pendingCurrent.current = qid;
      schedule();
    },
    [schedule],
  );

  const submit = useCallback(async () => {
    await flush();
    const a = attemptRef.current;
    if (!a) return null;
    const done = await api(`/choukai/attempts/${a.id}/submit`, attemptSchema, { method: "POST" });
    apply(done);
    return done;
  }, [flush, apply]);

  // Kirim sisa perubahan saat tab disembunyikan atau komponen dilepas
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") void flush();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      void flush();
    };
  }, [flush]);

  const serverNow = useCallback(() => Date.now() + offsetRef.current, []);

  return { attempt, answers, marked, currentId, saveState, error, start, choose, toggleMark, moveTo, submit, flush, serverNow };
}
