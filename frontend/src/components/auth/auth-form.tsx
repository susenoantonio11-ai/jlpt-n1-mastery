"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import { AlertCircle, Eye, EyeOff, Info, Lock, LogIn, Mail, UserRound } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { api, ApiError } from "@/lib/api";
import { useAuthI18n, type AuthKey } from "@/lib/i18n/auth-i18n";
import { makeLoginFormSchema, makeRegisterFormSchema, userSchema, type AuthFormMessages } from "@/lib/schemas";
import { cn } from "@/lib/utils";

type Mode = "login" | "register";
type FieldErrors = Partial<Record<"email" | "password" | "display_name", string>>;

// Kode error backend yang punya terjemahan sendiri. Kode lain jatuh ke pesan umum.
const KNOWN_ERRORS = ["invalid_credentials", "email_taken", "rate_limited", "network_error"] as const;
const VALIDATION_KEYS: (keyof AuthFormMessages)[] = [
  "emailInvalid",
  "passwordRequired",
  "nameRequired",
  "nameTooLong",
  "passwordMin",
  "passwordMax",
  "passwordLetter",
  "passwordDigit",
];

function safeNext(raw: string | null): string {
  // Cegah open redirect: hanya path internal
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return "/dashboard";
  return raw;
}

// Input di panel ivory: warna, border, dan fokus diatur token --login-* (globals.css, .login-shell).
// Font 16px di mobile agar iOS tidak auto-zoom saat fokus, 14px mulai sm.
const fieldInput =
  "login-input pl-[50px] text-base md:text-[16px] focus-visible:ring-[3px]";

export function AuthForm({ mode }: { mode: Mode }) {
  const router = useRouter();
  const params = useSearchParams();
  const [pending, setPending] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [showPassword, setShowPassword] = useState(false);
  const [showResetInfo, setShowResetInfo] = useState(false);
  const resetInfoId = useId();
  const { t, locale } = useAuthI18n();
  const isLogin = mode === "login";

  // Judul tab ikut bahasa aktif
  useEffect(() => {
    document.title = `${t(isLogin ? "meta.login" : "meta.register")} · MANABI 学び`;
  }, [t, isLogin]);

  // Pesan lama ditulis dalam bahasa sebelumnya: bersihkan saat bahasa diganti
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reset pesan saat bahasa berubah
    setFieldErrors({});
    setFormError(null);
  }, [locale]);

  function messages(): AuthFormMessages {
    return Object.fromEntries(VALIDATION_KEYS.map((k) => [k, t(`validation.${k}` as AuthKey)])) as AuthFormMessages;
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    setFormError(null);
    const data = Object.fromEntries(new FormData(e.currentTarget));
    const schema = isLogin ? makeLoginFormSchema(messages()) : makeRegisterFormSchema(messages());
    const parsed = schema.safeParse(data);
    if (!parsed.success) {
      const errs: FieldErrors = {};
      for (const issue of parsed.error.issues) errs[issue.path[0] as keyof FieldErrors] ??= issue.message;
      setFieldErrors(errs);
      // Fokus ke field pertama yang salah agar pengguna keyboard/pembaca layar langsung tahu
      const first = parsed.error.issues[0]?.path[0];
      if (typeof first === "string") document.getElementById(first)?.focus();
      return;
    }
    setFieldErrors({});
    setPending(true);
    try {
      // remember=false → cookie sesi hilang saat browser ditutup (diatur backend)
      const body = mode === "login" ? { ...parsed.data, remember: data.remember === "on" } : parsed.data;
      await api(`/auth/${mode}`, userSchema, { method: "POST", body });
      router.replace(safeNext(params.get("next")));
      router.refresh();
    } catch (err) {
      if (err instanceof ApiError && err.fields?.length) {
        // Server tetap sumber kebenaran. Pesannya berbahasa Indonesia, jadi untuk bahasa lain
        // dipetakan ke teks lokal per field.
        const m = messages();
        const local: Record<string, string> = {
          email: m.emailInvalid,
          password: isLogin ? m.passwordRequired : t("fields.passwordHint"),
          display_name: m.nameRequired,
        };
        const errs: FieldErrors = {};
        for (const f of err.fields) errs[f.field as keyof FieldErrors] ??= locale === "id" ? f.message : (local[f.field] ?? f.message);
        setFieldErrors(errs);
      }
      const code = err instanceof ApiError ? err.code : "";
      setFormError(
        (KNOWN_ERRORS as readonly string[]).includes(code)
          ? t(`errors.${code}` as AuthKey)
          : locale === "id" && err instanceof Error && err.message
            ? err.message
            : t("errors.generic"),
      );
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col">
      <header className="mb-4 flex flex-col items-center text-center md:mb-6">
        {/* Lambang MANABI (学び + buku), ukuran dan susunan mengikuti mockup login 70/30 */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/brand/manabi-mark.png"
          alt={t("brand.emblemAlt")}
          data-testid="auth-emblem"
          className="size-[var(--login-logo-size-sm)] object-contain md:size-[var(--login-logo-size)]"
        />
        <p className="auth-serif -mt-0.5 text-[34px] leading-[1.1] font-bold tracking-[2.5px] text-[var(--login-accent)] md:text-[44px]">
          MANABI
        </p>
        <p
          lang="ja"
          data-testid="auth-tagline"
          className="auth-serif mt-1 flex items-center justify-center gap-2.5 text-[15px] leading-tight font-bold tracking-[1px] text-[var(--login-accent-soft)] before:h-px before:w-9 before:bg-[var(--login-accent)]/80 after:h-px after:w-9 after:bg-[var(--login-accent)]/80 md:text-[17px] md:before:w-11 md:after:w-11"
        >
          学び続ける、成長する
        </p>
        {/* Judul bergaya Jepang seperti mockup. Untuk pembaca layar, judul dalam bahasa aktif ikut dibacakan. */}
        <h1 data-testid="auth-title" className="mt-4 font-bold text-[var(--login-text)]" style={{ lineHeight: 1.15 }}>
          <span lang="ja" className="auth-serif text-[32px] tracking-[2px] md:text-[36px]">
            {t(isLogin ? "login.titleJa" : "register.titleJa")}
          </span>
          {locale !== "ja" && <span className="sr-only"> · {t(isLogin ? "login.title" : "register.title")}</span>}
        </h1>
        <p data-testid="auth-welcome" className="mt-0.5 text-[15px] text-[var(--login-text-muted)] md:text-base">
          {t(isLogin ? "login.welcome" : "register.welcome")}
        </p>
      </header>

      {formError && (
        <Alert variant="destructive" role="alert" className="mb-4 border-[var(--login-accent)]/25 bg-[var(--login-accent)]/8">
          <AlertCircle />
          <AlertDescription>{formError}</AlertDescription>
        </Alert>
      )}

      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-3 text-left" aria-busy={pending}>
        {!isLogin && (
          <Field id="display_name" label={t("fields.name")} error={fieldErrors.display_name} icon={<UserRound />}>
            <Input
              id="display_name"
              name="display_name"
              autoComplete="name"
              placeholder={t("fields.namePlaceholder")}
              className={fieldInput}
              aria-invalid={!!fieldErrors.display_name}
              aria-describedby={fieldErrors.display_name ? "display_name-msg" : undefined}
            />
          </Field>
        )}
        <Field id="email" label={t("fields.email")} error={fieldErrors.email} icon={<Mail />}>
          <Input
            id="email"
            name="email"
            type="email"
            inputMode="email"
            autoComplete="email"
            placeholder={t("fields.emailPlaceholder")}
            className={fieldInput}
            aria-invalid={!!fieldErrors.email}
            aria-describedby={fieldErrors.email ? "email-msg" : undefined}
          />
        </Field>
        <Field
          id="password"
          label={t("fields.password")}
          error={fieldErrors.password}
          hint={!isLogin ? t("fields.passwordHint") : undefined}
          icon={<Lock />}
          trailing={
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              className="grid size-10 place-items-center rounded-lg text-[var(--login-text-muted)] transition-colors hover:bg-[var(--login-text)]/6 hover:text-[var(--login-text)] focus-visible:ring-2 focus-visible:ring-[var(--login-accent)]/40 focus-visible:outline-none"
              aria-label={t(showPassword ? "fields.hidePassword" : "fields.showPassword")}
              aria-pressed={showPassword}
              aria-controls="password"
            >
              {showPassword ? <EyeOff className="size-[18px]" /> : <Eye className="size-[18px]" />}
            </button>
          }
        >
          <Input
            id="password"
            name="password"
            type={showPassword ? "text" : "password"}
            autoComplete={isLogin ? "current-password" : "new-password"}
            placeholder={t("fields.passwordPlaceholder")}
            className={cn(fieldInput, "pr-12")}
            aria-invalid={!!fieldErrors.password}
            aria-describedby={fieldErrors.password || !isLogin ? "password-msg" : undefined}
          />
        </Field>

        {isLogin && (
          <div className="mb-2 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-3 text-[14px] md:text-[16px]">
              <label htmlFor="remember" className="flex min-h-10 cursor-pointer items-center gap-2.5 font-medium text-[var(--login-text)] select-none">
                <input
                  id="remember"
                  name="remember"
                  type="checkbox"
                  defaultChecked
                  className="login-check"
                />
                {t("remember")}
              </label>
              <button
                type="button"
                onClick={() => setShowResetInfo((v) => !v)}
                aria-expanded={showResetInfo}
                aria-controls={resetInfoId}
                className="min-h-10 rounded text-right font-semibold text-[var(--login-accent)] underline underline-offset-[3px] hover:text-[var(--login-accent-soft)] focus-visible:ring-2 focus-visible:ring-[var(--login-accent)]/40 focus-visible:outline-none"
              >
                {t("forgot")}
              </button>
            </div>
            {showResetInfo && (
              <p
                id={resetInfoId}
                role="status"
                className="flex gap-2 rounded-xl bg-[var(--login-gold-soft)] px-3 py-2.5 text-xs leading-relaxed text-[var(--login-text)]"
              >
                <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
                {t("forgotInfo")}
              </p>
            )}
          </div>
        )}

        <Button
          type="submit"
          disabled={pending}
          className="login-button gap-3 text-[20px] font-semibold text-white md:text-[21px] [&_svg]:!size-6 transition-all duration-200 hover:-translate-y-px active:translate-y-0 disabled:cursor-wait disabled:opacity-65"
        >
          {pending ? <Spinner /> : <LogIn aria-hidden />}
          {t(pending ? (isLogin ? "loading.login" : "loading.register") : isLogin ? "submit.login" : "submit.register")}
        </Button>
      </form>

      <p className="mt-5 text-center text-[15px] font-medium text-[var(--login-text)] md:text-base">
        {t(isLogin ? "switch.noAccount" : "switch.haveAccount")}{" "}
        <Link
          href={isLogin ? "/register" : "/login"}
          className="font-bold text-[var(--login-accent)] underline-offset-4 hover:underline"
        >
          {t(isLogin ? "switch.toRegister" : "switch.toLogin")}
        </Link>
      </p>
      <p className="mx-auto mt-4 max-w-[285px] text-center text-[12.5px] leading-[1.55] text-[#6b6361] md:text-[13px]">
        {t("disclaimer")}
      </p>
    </div>
  );
}

function Field({
  id,
  label,
  error,
  hint,
  icon,
  trailing,
  children,
}: {
  id: string;
  label: string;
  error?: string;
  hint?: string;
  icon: ReactNode;
  trailing?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id} className="flex items-center gap-2 text-[15px] font-semibold text-[var(--login-text)] md:text-[17px]">
        <span aria-hidden className="text-[var(--login-accent)] [&_svg]:size-[20px] [&_svg]:stroke-[2.2]">
          {icon}
        </span>
        {label}
      </Label>
      <div className="relative">
        <span aria-hidden className="pointer-events-none absolute top-1/2 left-[17px] -translate-y-1/2 text-[#77706d] [&_svg]:size-[19px]">
          {icon}
        </span>
        {children}
        {trailing && <span className="absolute top-1/2 right-1 -translate-y-1/2">{trailing}</span>}
      </div>
      {error ? (
        <p id={`${id}-msg`} className="text-destructive text-xs">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-msg`} className="text-xs text-[var(--login-text-muted)]">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
