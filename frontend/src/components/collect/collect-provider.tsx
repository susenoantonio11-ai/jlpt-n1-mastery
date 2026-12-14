"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { BookOpenText, Languages, Sparkles, Star } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import {
  COLLECT_SAVED_EVENT,
  identifySchema,
  quickSaveOutSchema,
  type CollectKind,
  type CollectSource,
  type Identify,
} from "@/lib/collect-schemas";
import { cn } from "@/lib/utils";
import { CollectDialog } from "./collect-dialog";
import { useI18n } from "@/lib/i18n/auth-i18n";

/** Teks yang diseleksi user beserta kalimat aslinya dan sumbernya. */
export type Captured = {
  text: string;
  sentence: string | null;
  source: CollectSource;
  rect: { top: number; bottom: number; left: number; right: number };
};

type OpenArgs = { captured: Captured; kind: CollectKind; mode: "save" | "explain"; identify: Identify | null };
type Ctx = { open: (a: OpenArgs) => void };
const CollectCtx = createContext<Ctx | null>(null);

export function useCollect() {
  return useContext(CollectCtx);
}

const JP = /[぀-ヿ㐀-鿿豈-﫿々〆ｦ-ﾟ]/;
const TERMINATORS = "。！？!?\n";

/** Isi teks tanpa furigana (<rt>/<rp>) dan tanpa elemen yang ditandai data-collect-ignore. */
function plainText(node: Node): string {
  const holder = document.createElement("div");
  holder.appendChild(node);
  holder.querySelectorAll("rt, rp, [data-collect-ignore]").forEach((el) => el.remove());
  return holder.textContent ?? "";
}

/** Potong satu kalimat di sekitar posisi seleksi. */
export function sentenceAround(full: string, start: number, end: number): string | null {
  let s = start;
  while (s > 0 && !TERMINATORS.includes(full[s - 1])) s -= 1;
  let e = end;
  while (e < full.length && !TERMINATORS.includes(full[e])) e += 1;
  if (e < full.length && full[e] !== "\n") e += 1;
  let out = full.slice(s, e).trim();
  if (out.length > 300) {
    const mid = Math.max(0, start - s - 140);
    out = out.slice(mid, mid + 300).trim();
  }
  return out || null;
}

function sourceOf(zone: HTMLElement): CollectSource {
  const d = zone.dataset;
  return {
    module: (d.collectModule as CollectSource["module"]) || "other",
    questionId: d.collectQuestion || null,
    documentId: d.collectDocument || null,
    label: d.collectLabel || null,
  };
}

const BLOCK = "p, li, blockquote, td, th, h1, h2, h3, h4, dd, [data-collect-block]";

function readSelection(): Captured | null {
  const active = document.activeElement;
  if (active instanceof HTMLTextAreaElement || (active instanceof HTMLInputElement && active.type === "text")) {
    const zone = active.closest<HTMLElement>("[data-collect-zone]");
    const { selectionStart: s, selectionEnd: e, value } = active;
    if (!zone || s === null || e === null || s === e) return null;
    const text = value.slice(s, e).trim();
    if (!text || text.length > 64 || !JP.test(text)) return null;
    const r = active.getBoundingClientRect();
    return { text, sentence: sentenceAround(value, s, e), source: sourceOf(zone), rect: { top: r.top, bottom: r.top + 40, left: r.left, right: r.right } };
  }
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  const anc = range.commonAncestorContainer;
  const el = anc instanceof Element ? anc : anc.parentElement;
  const zone = el?.closest<HTMLElement>("[data-collect-zone]");
  if (!zone) return null;
  const text = plainText(range.cloneContents()).trim();
  if (!text || text.length > 64 || !JP.test(text)) return null;
  const startEl = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement;
  let block = startEl?.closest<HTMLElement>(BLOCK) ?? zone;
  if (!zone.contains(block)) block = zone;
  const pre = document.createRange();
  pre.selectNodeContents(block);
  pre.setEnd(range.startContainer, range.startOffset);
  const before = plainText(pre.cloneContents());
  const full = plainText(block.cloneNode(true));
  const lead = plainText(range.cloneContents()).length - plainText(range.cloneContents()).trimStart().length;
  const start = before.length + lead;
  const r = range.getBoundingClientRect();
  return {
    text,
    sentence: sentenceAround(full, start, start + text.length),
    source: sourceOf(zone),
    rect: { top: r.top, bottom: r.bottom, left: r.left, right: r.right },
  };
}

/** Penyedia fitur koleksi: dengarkan seleksi teks Jepang di dalam CollectZone dan tampilkan toolbar kecil. */
export function CollectProvider({ children }: { children: ReactNode }) {
  const { t: tx } = useI18n();
  const [cap, setCap] = useState<Captured | null>(null);
  const [identRaw, setIdent] = useState<{ for: string; data: Identify } | null>(null);
  const [dialog, setDialog] = useState<OpenArgs | null>(null);
  const [coarse, setCoarse] = useState(false);
  const pressing = useRef(false);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reqId = useRef(0);

  useEffect(() => {
    const mq = window.matchMedia("(pointer: coarse)");
    const set = () => setCoarse(mq.matches);
    set();
    mq.addEventListener("change", set);
    return () => mq.removeEventListener("change", set);
  }, []);

  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | null = null;
    const onChange = () => {
      if (t) clearTimeout(t);
      // jeda supaya tidak berkedip saat handle seleksi digeser (terutama di HP)
      t = setTimeout(() => {
        const c = readSelection();
        if (c) {
          if (hideTimer.current) clearTimeout(hideTimer.current);
          setCap((old) => (old && old.text === c.text && old.sentence === c.sentence ? { ...old, rect: c.rect } : c));
        } else if (!pressing.current) {
          if (hideTimer.current) clearTimeout(hideTimer.current);
          hideTimer.current = setTimeout(() => setCap(null), 150);
        }
      }, 180);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setCap(null);
    };
    const onScroll = () => {
      const c = readSelection();
      setCap((old) => (old && c && c.text === old.text ? { ...old, rect: c.rect } : old));
    };
    document.addEventListener("selectionchange", onChange);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("selectionchange", onChange);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
      if (t) clearTimeout(t);
    };
  }, []);

  // identifikasi (tanpa AI) setiap kali teks seleksi berubah
  const capText = cap?.text;
  const capSentence = cap?.sentence;
  useEffect(() => {
    if (!capText) return;
    const id = ++reqId.current;
    api("/collect/identify", identifySchema, { method: "POST", body: { text: capText, context: capSentence ?? undefined } })
      .then((r) => id === reqId.current && setIdent({ for: capText, data: r }))
      .catch(() => id === reqId.current && setIdent(null));
  }, [capText, capSentence]);
  // hasil identifikasi hanya dipakai bila memang untuk teks yang sedang diseleksi
  const ident = identRaw && cap && identRaw.for === cap.text ? identRaw.data : null;

  const open = useCallback((a: OpenArgs) => {
    setDialog(a);
    setCap(null);
  }, []);

  function act(kind: CollectKind, mode: "save" | "explain") {
    if (!cap) return;
    open({ captured: cap, kind, mode, identify: ident && ident.text ? ident : null });
    window.getSelection()?.removeAllRanges();
  }

  /** Simpan cepat ke Favorit tanpa membuka dialog: 保存済み bila baru, 言葉あり bila sudah ada. */
  async function quickSave() {
    if (!cap) return;
    const c = cap;
    const kind = ident?.recommended === "kanji" ? "kanji" : ident?.recommended === "vocabulary" ? "vocabulary" : undefined;
    setCap(null);
    window.getSelection()?.removeAllRanges();
    try {
      const out = await api("/collect/quick", quickSaveOutSchema, {
        method: "POST",
        body: {
          text: (ident?.text || c.text).slice(0, 64),
          kind,
          context: {
            selected_text: c.text.slice(0, 64),
            sentence: c.sentence,
            source_module: c.source.module,
            source_label: c.source.label ?? null,
            question_id: c.source.questionId ?? null,
            document_id: c.source.documentId ?? null,
          },
        },
      });
      const open = { label: tx("col.buka"), onClick: () => (window.location.href = out.library_url) };
      if (out.status === "saved") {
        window.dispatchEvent(
          new CustomEvent(COLLECT_SAVED_EVENT, {
            detail: { card: out.card, created: true, action: "create", context_added: true, library_url: out.library_url },
          }),
        );
        toast.success(out.notice, { description: tx("col.term_tersimpan_di_favorit", { term: out.card.term }), action: open });
      } else {
        toast.info(out.notice, { description: tx("col.term_sudah_ada_di_koleksimu", { term: out.card.term }), action: open });
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tx("col.gagal_menyimpan"));
    }
  }

  const hasKanji = ident ? ident.kanji.length > 0 : cap ? /[㐀-鿿豈-﫿]/.test(cap.text) : false;
  const rec = ident?.recommended ?? null;

  let style: React.CSSProperties | undefined;
  if (cap && typeof window !== "undefined") {
    const width = 380;
    const left = Math.min(Math.max(8, (cap.rect.left + cap.rect.right) / 2 - width / 2), window.innerWidth - width - 8);
    // HP: di bawah seleksi supaya tidak bertabrakan dengan menu salin bawaan. Desktop: di atas bila muat.
    const below = coarse || cap.rect.top < 64;
    const top = below ? Math.min(cap.rect.bottom + 10, window.innerHeight - 56) : cap.rect.top - 48;
    style = { left, top, maxWidth: width };
  }

  return (
    <CollectCtx.Provider value={{ open }}>
      {children}
      {cap && !dialog && (
        <div
          role="toolbar"
          aria-label={tx("col.koleksi_teks_text", { text: cap.text })}
          data-testid="collect-toolbar"
          data-text={cap.text}
          data-ready={ident ? "true" : undefined}
          className="bg-popover text-popover-foreground fixed z-50 flex items-center gap-0.5 rounded-lg border p-1 shadow-lg"
          style={style}
          onPointerDown={(e) => {
            pressing.current = true;
            e.preventDefault();
          }}
          onPointerUp={() => setTimeout(() => (pressing.current = false), 400)}
        >
          <ToolbarButton
            testid="collect-vocab"
            active={rec === "vocabulary"}
            onClick={() => act("vocabulary", "save")}
            label={tx("col.kosakata")}
            title={rec === "vocabulary" ? tx("col.disarankan_reason_id", { reason_id: ident?.reason_id ?? "" }) : tx("col.simpan_ke_master_kotoba")}
          >
            <Languages />
          </ToolbarButton>
          <ToolbarButton
            testid="collect-kanji"
            active={rec === "kanji"}
            disabled={!hasKanji}
            onClick={() => act("kanji", "save")}
            label={tx("col.kanji")}
            title={hasKanji ? tx("col.simpan_ke_kanji_library") : tx("col.seleksi_tidak_berisi_kanji")}
          >
            <BookOpenText />
          </ToolbarButton>
          <ToolbarButton
            testid="collect-favorite"
            onClick={() => void quickSave()}
            label={tx("col.favorit")}
            title={tx("col.simpan_cepat_ke_favorit_tanpa")}
          >
            <Star />
          </ToolbarButton>
          <ToolbarButton testid="collect-explain" onClick={() => act(rec ?? "vocabulary", "explain")} label={tx("col.jelaskan")} title={tx("col.jelaskan_dengan_ai")}>
            <Sparkles />
          </ToolbarButton>
        </div>
      )}
      {dialog && <CollectDialog {...dialog} onClose={() => setDialog(null)} />}
    </CollectCtx.Provider>
  );
}

function ToolbarButton({
  children,
  label,
  title,
  onClick,
  active,
  disabled,
  testid,
}: {
  children: ReactNode;
  label: string;
  title: string;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  testid: string;
}) {
  return (
    <button
      type="button"
      data-testid={testid}
      data-recommended={active ? "true" : undefined}
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "flex min-h-9 items-center gap-1 rounded-md px-2.5 text-xs font-medium whitespace-nowrap transition-colors disabled:opacity-40 [&_svg]:size-3.5",
        "focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none",
        active ? "bg-primary text-primary-foreground" : "hover:bg-accent",
      )}
    >
      {children}
      {label}
    </button>
  );
}

/** Area yang teks Jepangnya bisa diseleksi lalu dikoleksi. Tidak mengubah tampilan anaknya. */
export function CollectZone({
  source,
  children,
  className,
  as: Tag = "div",
}: {
  source: CollectSource;
  children: ReactNode;
  className?: string;
  as?: "div" | "section" | "article";
}) {
  return (
    <Tag
      data-collect-zone=""
      data-collect-module={source.module}
      data-collect-question={source.questionId ?? undefined}
      data-collect-document={source.documentId ?? undefined}
      data-collect-label={source.label ?? undefined}
      className={className}
    >
      {children}
    </Tag>
  );
}
