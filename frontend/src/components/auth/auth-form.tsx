"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import { AlertCircle, Eye, EyeOff, Info, Lock, Mail, UserRound } from "lucide-react";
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
  "login-input h-[48px] rounded-[var(--login-radius-input)] pl-[44px] text-base shadow-none sm:text-sm md:text-sm focus-visible:ring-[3px]";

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
      <header className="mb-4 flex flex-col items-center text-center md:mb-5">
        {/* Lambang baru MANABI (学び + buku), ukuran setara logo lama */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/brand/manabi-mark.png"
          alt={t("brand.emblemAlt")}
          data-testid="auth-emblem"
          className="mb-1 size-[var(--login-logo-size-sm)] object-contain drop-shadow-[0_4px_10px_rgb(150_40_40/0.16)] md:size-[var(--login-logo-size)]"
        />
        <p className="font-serif text-[29px] leading-[1.12] font-bold tracking-[2px] text-[var(--login-accent)] md:text-[35px]">MANABI</p>
        <p
          lang="ja"
          data-testid="auth-tagline"
          className="auth-serif mt-[3px] mb-[5px] flex items-center justify-center gap-2.5 text-[13px] leading-tight font-bold tracking-[1px] text-[var(--login-accent-soft)] before:h-px before:w-7 before:bg-[var(--login-gold)] after:h-px after:w-7 after:bg-[var(--login-gold)] md:text-[15px]"
        >
          学び続ける、成長する
        </p>
        <h1
          data-testid="auth-title"
          className={cn("mt-1 font-bold text-[var(--login-text)]", locale === "ja" ? "auth-serif text-[28px] md:text-[32px]" : "font-serif text-[26px] md:text-[30px]")}
          style={{ lineHeight: 1.2 }}
        >
          {t(isLogin ? "login.title" : "register.title")}
        </h1>
        {locale !== "ja" && (
          <p lang="ja" className="auth-serif text-[13px] font-semibold tracking-[3px] text-[var(--login-accent-soft)]">
            {t(isLogin ? "login.titleJa" : "register.titleJa")}
          </p>
        )}
        <p data-testid="auth-welcome" className="mt-1 text-sm text-[var(--login-text-muted)]">
          {t(isLogin ? "login.welcome" : "register.welcome")}
        </p>
      </header>

      {formError && (
        <Alert variant="destructive" role="alert" className="mb-4 border-[var(--login-accent)]/25 bg-[var(--login-accent)]/8">
          <AlertCircle />
          <AlertDescription>{formError}</AlertDescription>
        </Alert>
      )}

      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-3.5 text-left" aria-busy={pending}>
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
          <div className="-mt-1 mb-1.5 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-3 text-[13px] sm:text-xs">
              <label htmlFor="remember" className="flex min-h-10 cursor-pointer items-center gap-2 font-medium text-[var(--login-text)] select-none">
                <input
                  id="remember"
                  name="remember"
                  type="checkbox"
                  defaultChecked
                  className="size-4 cursor-pointer rounded accent-[var(--login-accent)]"
                />
                {t("remember")}
              </label>
              <button
                type="button"
                onClick={() => setShowResetInfo((v) => !v)}
                aria-expanded={showResetInfo}
                aria-controls={resetInfoId}
                className="min-h-10 rounded font-semibold text-[var(--login-accent)] underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-[var(--login-accent)]/40 focus-visible:outline-none"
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
          className="login-button h-[50px] rounded-[var(--login-radius-input)] text-base font-bold text-white transition-all duration-200 hover:-translate-y-px active:translate-y-0 disabled:cursor-wait disabled:opacity-65"
        >
          {pending && <Spinner />}
          {t(pending ? (isLogin ? "loading.login" : "loading.register") : isLogin ? "submit.login" : "submit.register")}
        </Button>
      </form>

      <p className="mt-[19px] text-center text-[13px] font-medium text-[var(--login-text)]">
        {t(isLogin ? "switch.noAccount" : "switch.haveAccount")}{" "}
        <Link
          href={isLogin ? "/register" : "/login"}
          className="font-semibold text-[var(--login-accent)] underline-offset-4 hover:underline"
        >
          {t(isLogin ? "switch.toRegister" : "switch.toLogin")}
        </Link>
      </p>
      <p className="mt-[13px] text-center text-[10px] leading-normal text-[var(--login-text-muted)]">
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
    <div className="flex flex-col gap-[7px]">
      <Label htmlFor={id} className="text-[13px] font-semibold text-[var(--login-text)]">
        {label}
      </Label>
      <div className="relative">
        <span aria-hidden className="pointer-events-none absolute top-1/2 left-[14px] -translate-y-1/2 text-[var(--login-text-muted)] [&_svg]:size-[19px]">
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
