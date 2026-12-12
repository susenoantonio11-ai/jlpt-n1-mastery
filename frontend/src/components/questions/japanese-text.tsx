import { Fragment } from "react";

export type FuriganaToken = { s: string; r?: string | null };

/** Teks Jepang dengan bagian yang diuji digarisbawahi. */
export function StemText({ text, target, className }: { text: string; target?: string | null; className?: string }) {
  const idx = target ? text.indexOf(target) : -1;
  return (
    <p lang="ja" className={className}>
      {idx < 0 ? (
        text
      ) : (
        <>
          {text.slice(0, idx)}
          <u className="decoration-primary decoration-2 underline-offset-4">{target}</u>
          {text.slice(idx + target!.length)}
        </>
      )}
    </p>
  );
}

/** Render token furigana sebagai <ruby>. Token tanpa bacaan dirender polos. */
export function FuriganaText({
  tokens,
  target,
  className,
  inline = false,
}: {
  tokens: FuriganaToken[];
  target?: string | null;
  className?: string;
  inline?: boolean;
}) {
  const Tag = inline ? "span" : "p";
  // Garis bawahi rentang target bila cocok dengan gabungan token
  const full = tokens.map((t) => t.s).join("");
  const start = target ? full.indexOf(target) : -1;
  const end = start >= 0 ? start + target!.length : -1;
  const offsets = tokens.reduce<number[]>((acc, t, i) => [...acc, i === 0 ? 0 : acc[i - 1] + tokens[i - 1].s.length], []);
  return (
    <Tag lang="ja" className={className}>
      {tokens.map((t, i) => {
        const inTarget = start >= 0 && offsets[i] >= start && offsets[i] < end;
        const node = t.r && t.r !== t.s ? (
          <ruby>
            {t.s}
            <rp>(</rp>
            <rt>{t.r}</rt>
            <rp>)</rp>
          </ruby>
        ) : (
          t.s
        );
        return inTarget ? (
          <u key={i} className="decoration-primary decoration-2 underline-offset-4">
            {node}
          </u>
        ) : (
          <Fragment key={i}>{node}</Fragment>
        );
      })}
    </Tag>
  );
}

export function tokensFrom(content: Record<string, unknown> | undefined): FuriganaToken[] | null {
  const t = content?.tokens;
  if (!Array.isArray(t)) return null;
  const out: FuriganaToken[] = [];
  for (const x of t) {
    if (x && typeof x === "object" && typeof (x as FuriganaToken).s === "string") {
      const r = (x as FuriganaToken).r;
      out.push({ s: (x as FuriganaToken).s, r: typeof r === "string" ? r : null });
    }
  }
  return out.length ? out : null;
}

export function tokenArrayFrom(value: unknown): FuriganaToken[] | null {
  return tokensFrom({ tokens: value });
}
