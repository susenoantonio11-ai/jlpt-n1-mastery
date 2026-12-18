"use client";

/**
 * MANABI Design System (md-*): komponen dasar yang dipakai ulang oleh halaman dengan desain baru.
 * Gaya ada di globals.css bagian "MANABI Design System"; semua warna lewat token --md-* di .md-scope.
 * Pertama kali dipakai oleh Learning Center terpadu, lalu diterapkan bertahap ke modul lain.
 */
import Link from "next/link";
import { Check, ChevronRight, House, Minus, Plus, type LucideIcon } from "lucide-react";
import { useId, type ReactNode } from "react";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

/* ------------------------------------------------------------------ layout */

export function Breadcrumb({ items, homeLabel }: { items: { label: string; href?: string }[]; homeLabel: string }) {
  return (
    <nav aria-label="Breadcrumb" className="md-breadcrumb">
      <Link href="/dashboard" aria-label={homeLabel}>
        <House className="size-4" aria-hidden />
      </Link>
      {items.map((it, i) => (
        <span key={it.label} className="contents">
          <ChevronRight className="size-3.5 opacity-60" aria-hidden />
          {it.href && i < items.length - 1 ? (
            <Link href={it.href}>{it.label}</Link>
          ) : (
            <span aria-current={i === items.length - 1 ? "page" : undefined}>{it.label}</span>
          )}
        </span>
      ))}
    </nav>
  );
}

export function PageHero({
  icon: Icon,
  title,
  titleJa,
  subtitle,
  children,
}: {
  icon: LucideIcon;
  title: string;
  titleJa?: string;
  subtitle?: string;
  children?: ReactNode;
}) {
  return (
    <header className="md-hero">
      <span className="md-hero-icon" aria-hidden>
        <Icon className="size-8" strokeWidth={1.7} />
      </span>
      <div className="min-w-0">
        <h1 className="md-hero-title">{title}</h1>
        {titleJa && (
          <p lang="ja" className="md-hero-ja">
            {titleJa}
          </p>
        )}
        {subtitle && <p className="md-hero-sub">{subtitle}</p>}
        {children}
      </div>
    </header>
  );
}

export type PageTab = { href: string; label: string; icon: LucideIcon; active?: boolean; testId?: string };

export function PageTabs({ items, label }: { items: PageTab[]; label: string }) {
  return (
    <nav aria-label={label} className="md-tabs">
      {items.map(({ href, label: l, icon: Icon, active, testId }) => (
        <Link key={href} href={href} className="md-tab" aria-current={active ? "page" : undefined} data-testid={testId}>
          <Icon className="size-[18px]" aria-hidden />
          {l}
        </Link>
      ))}
    </nav>
  );
}

export function SectionTitle({ id, icon: Icon, title, ja, className }: { id?: string; icon: LucideIcon; title: string; ja?: string; className?: string }) {
  return (
    <h2 id={id} className={cn("md-section-title", className)}>
      <Icon className="size-6" aria-hidden />
      {title}
      {ja && (
        <span lang="ja" className="md-section-ja">
          {ja}
        </span>
      )}
    </h2>
  );
}

export function Panel({
  icon: Icon,
  title,
  description,
  titleId,
  display,
  action,
  children,
  className,
  ...rest
}: {
  icon?: LucideIcon;
  title?: string;
  description?: ReactNode;
  titleId?: string;
  display?: boolean;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
} & Omit<React.HTMLAttributes<HTMLElement>, "title">) {
  return (
    <section aria-labelledby={title ? titleId : undefined} className={cn("md-panel p-5 sm:p-6", className)} {...rest}>
      {(title || action) && (
        <div className="md-panel-head mb-4">
          <div className="min-w-0 flex-[1_1_16rem]">
            {title && (
              <h2 id={titleId} className={cn("md-panel-title", display && "is-display")}>
                {Icon && <Icon className={display ? "size-6" : "size-5"} aria-hidden />}
                {title}
              </h2>
            )}
            {description && <p className="md-panel-desc">{description}</p>}
          </div>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

/* ------------------------------------------------------------------ choices */

export function ModeCard({
  icon: Icon,
  title,
  description,
  checked,
  onSelect,
  testId,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  checked: boolean;
  onSelect: () => void;
  testId?: string;
}) {
  return (
    <button type="button" role="radio" aria-checked={checked} onClick={onSelect} className="md-mode" data-testid={testId}>
      <span className="md-mode-title">
        <Icon className="size-6" strokeWidth={1.8} aria-hidden />
        {title}
      </span>
      <span className="md-mode-desc">{description}</span>
      <Icon className="md-mode-art size-20" strokeWidth={1.2} aria-hidden />
      {checked && (
        <span className="md-mode-check" aria-hidden>
          <Check className="size-3.5" strokeWidth={3} />
        </span>
      )}
    </button>
  );
}

/** Pilihan tunggal berbentuk pil (mis. level JLPT N5 sampai N1). */
export function SegmentedControl<T extends string | number>({
  options,
  value,
  onChange,
  label,
  testIdPrefix,
}: {
  options: { value: T; label: string; hint?: string }[];
  value: T | null;
  onChange: (v: T) => void;
  label: string;
  testIdPrefix?: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="md-seg">
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={on}
            title={o.hint}
            onClick={() => onChange(o.value)}
            className="md-seg-btn"
            data-testid={testIdPrefix ? `${testIdPrefix}${o.label}` : undefined}
          >
            {o.label}
            {on && <Check className="size-4" strokeWidth={3} aria-hidden />}
          </button>
        );
      })}
    </div>
  );
}

/** Kotak centang besar dua baris (label Jepang + terjemahan), untuk pilihan ganda seperti kategori. */
export function CheckTile({
  checked,
  onToggle,
  ja,
  label,
  meta,
  testId,
}: {
  checked: boolean;
  onToggle: () => void;
  ja: string;
  label: string;
  meta?: string;
  testId?: string;
}) {
  return (
    <button type="button" aria-pressed={checked} onClick={onToggle} className="md-check" data-testid={testId}>
      <span className="md-check-box" aria-hidden>
        {checked && <Check className="size-3.5" strokeWidth={3} />}
      </span>
      <span className="min-w-0">
        <span lang="ja" className="md-check-ja">
          {ja}
        </span>
        <span className="md-check-en">{label}</span>
      </span>
      {meta && <span className="md-check-count">{meta}</span>}
    </button>
  );
}

export function FilterChip({
  pressed,
  onClick,
  children,
  count,
  lang,
  testId,
}: {
  pressed: boolean;
  onClick: () => void;
  children: ReactNode;
  count?: number | string;
  lang?: string;
  testId?: string;
}) {
  return (
    <button type="button" aria-pressed={pressed} onClick={onClick} className="md-chip" data-testid={testId}>
      <span lang={lang}>{children}</span>
      {count !== undefined && <span className="md-chip-count">({count})</span>}
    </button>
  );
}

export function NumberStepper({
  value,
  min,
  max,
  onChange,
  label,
  decLabel,
  incLabel,
  describedBy,
}: {
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
  label: string;
  decLabel: string;
  incLabel: string;
  describedBy?: string;
}) {
  const clamp = (v: number) => Math.max(min, Math.min(max, Math.round(v) || min));
  return (
    <div className="md-stepper">
      <button type="button" aria-label={decLabel} disabled={value <= min} onClick={() => onChange(clamp(value - 1))}>
        <Minus className="size-4" aria-hidden />
      </button>
      <input
        type="number"
        inputMode="numeric"
        aria-label={label}
        aria-describedby={describedBy}
        min={min}
        max={max}
        value={value}
        onChange={(e) => onChange(clamp(Number(e.target.value)))}
      />
      <button type="button" aria-label={incLabel} disabled={value >= max} onClick={() => onChange(clamp(value + 1))}>
        <Plus className="size-4" aria-hidden />
      </button>
    </div>
  );
}

export function ToggleOption({
  icon: Icon,
  title,
  badge,
  description,
  checked,
  onChange,
  testId,
}: {
  icon: LucideIcon;
  title: string;
  badge?: string;
  description: ReactNode;
  checked: boolean;
  onChange: (v: boolean) => void;
  testId?: string;
}) {
  const id = useId();
  return (
    <div className="md-option" data-testid={testId}>
      <Switch id={id} checked={checked} onCheckedChange={onChange} aria-describedby={`${id}-d`} className="md-switch mt-1" />
      <span className="md-option-icon" aria-hidden>
        <Icon className="size-5" />
      </span>
      <div className="min-w-0">
        <label htmlFor={id} className="md-option-title cursor-pointer">
          {title}
          {badge && <span className="md-badge is-accent">{badge}</span>}
        </label>
        <p id={`${id}-d`} className="md-option-desc">
          {description}
        </p>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ states */

export function EmptyState({ icon: Icon, title, children, role }: { icon: LucideIcon; title: string; children?: ReactNode; role?: "alert" | "status" }) {
  return (
    <div className="md-empty" role={role}>
      <span className="md-empty-icon" aria-hidden>
        <Icon className="size-5" />
      </span>
      <p className="md-empty-title">{title}</p>
      {children && <div className="max-w-md">{children}</div>}
    </div>
  );
}

export function SkeletonBlock({ className }: { className?: string }) {
  return <div className={cn("md-skeleton", className)} aria-hidden />;
}

function Meter({ value }: { value: number }) {
  return (
    <div className="md-meter" aria-hidden>
      <span style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </div>
  );
}

export function StatTile({
  icon: Icon,
  label,
  value,
  percent,
  meter,
  footer,
  hint,
  className,
}: {
  icon: LucideIcon;
  label: string;
  value: string | null;
  percent?: number | null;
  /** Bar progres tanpa angka persen tambahan (mis. bila nilai utamanya sudah persen). */
  meter?: number | null;
  footer?: ReactNode;
  hint?: string;
  className?: string;
}) {
  return (
    <article className={cn("md-stat", className)} title={hint}>
      <span className="md-stat-icon" aria-hidden>
        <Icon className="size-5" strokeWidth={1.8} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="md-stat-label truncate">{label}</p>
        {value === null ? (
          <SkeletonBlock className="mt-1 h-7 w-16" />
        ) : (
          <p className="md-stat-value flex items-baseline justify-between gap-2">
            {value}
            {percent != null && <span className="text-sm font-semibold text-[var(--md-muted)]">{percent}%</span>}
          </p>
        )}
        {percent != null && <Meter value={percent} />}
        {footer && <div className="md-stat-foot mt-1 truncate text-xs">{footer}</div>}
        {percent == null && meter != null && <Meter value={meter} />}
      </div>
    </article>
  );
}

/* ------------------------------------------------------------------ navigation cards */

/**
 * Kartu tautan: ikon di kiri, judul + deskripsi, chevron di kanan, dan isi tambahan opsional di bawah
 * (mis. ringkasan skor atau empty state). Dipakai untuk Start Learning dan kartu skor di Dashboard.
 */
export function LinkCard({
  href,
  icon: Icon,
  title,
  description,
  children,
  featured,
  testId,
  className,
}: {
  href: string;
  icon: LucideIcon;
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  /** Sorotan lembut (mis. mode yang direkomendasikan). */
  featured?: boolean;
  testId?: string;
  className?: string;
}) {
  return (
    <Link href={href} className={cn("md-linkcard", featured && "is-featured", className)} data-testid={testId}>
      <span className="md-linkcard-head">
        <Icon className="md-linkcard-icon" strokeWidth={1.7} aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="md-linkcard-title">{title}</span>
          {description && <span className="md-linkcard-desc">{description}</span>}
        </span>
        <ChevronRight className="md-linkcard-chevron" aria-hidden />
      </span>
      {children}
    </Link>
  );
}

/** Kotak catatan kecil berwarna lembut di dalam kartu (empty state ringkas atau ringkasan satu baris). */
export function InlineNote({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    <span className="md-inline-note">
      <Icon className="size-5 shrink-0" strokeWidth={1.7} aria-hidden />
      <span className="min-w-0">{children}</span>
    </span>
  );
}
