"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useId, useState, type FormEvent, type ReactNode } from "react";
import { AlertCircle, Eye, EyeOff, Info, Lock, Mail, UserRound } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { BrandMark } from "@/components/auth/japan-scene";
import { api, ApiError } from "@/lib/api";
import { loginFormSchema, registerFormSchema, userSchema } from "@/lib/schemas";
import { cn } from "@/lib/utils";

type Mode = "login" | "register";
type FieldErrors = Partial<Record<"email" | "password" | "display_name", string>>;

function safeNext(raw: string | null): string {
  // Cegah open redirect: hanya path internal
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return "/dashboard";
  return raw;
}

// Input di atas panel kaca: selalu terang, sudut membulat, ikon di kiri
const fieldInput =
  "h-12 rounded-xl border-[#25334A]/12 bg-white/90 pl-11 text-[15px] text-[#25334A] shadow-sm placeholder:text-[#25334A]/45 dark:bg-white/90 md:text-[15px] focus-visible:border-[#C62835]/60 focus-visible:ring-[#C62835]/20";

export function AuthForm({ mode }: { mode: Mode }) {
  const router = useRouter();
  const params = useSearchParams();
  const [pending, setPending] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [showPassword, setShowPassword] = useState(false);
  const [showResetInfo, setShowResetInfo] = useState(false);
  const resetInfoId = useId();

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    setFormError(null);
    const data = Object.fromEntries(new FormData(e.currentTarget));
    const schema = mode === "login" ? loginFormSchema : registerFormSchema;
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
        const errs: FieldErrors = {};
        for (const f of err.fields) errs[f.field as keyof FieldErrors] ??= f.message;
        setFieldErrors(errs);
      }
      setFormError(err instanceof Error ? err.message : "Terjadi kesalahan. Coba lagi.");
      setPending(false);
    }
  }

  const isLogin = mode === "login";
  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col items-center text-center">
        <BrandMark className="h-16 w-20" />
        <h1 lang="ja" className="auth-serif mt-3 text-[2rem] font-bold tracking-[0.08em] text-[#25334A]" style={{ lineHeight: 1.25 }}>
          {isLogin ? "ログイン" : "新規登録"}
        </h1>
        <p className="mt-1 text-sm text-[#25334A]/75">
          {isLogin ? "Selamat datang kembali!" : "Buat akun dan mulai persiapan JLPT kamu."}
        </p>
      </header>

      {formError && (
        <Alert variant="destructive" role="alert" className="border-[#C62835]/25 bg-[#C62835]/8">
          <AlertCircle />
          <AlertDescription>{formError}</AlertDescription>
        </Alert>
      )}

      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4" aria-busy={pending}>
        {!isLogin && (
          <Field id="display_name" label="Nama" error={fieldErrors.display_name} icon={<UserRound />}>
            <Input
              id="display_name"
              name="display_name"
              autoComplete="name"
              placeholder="Nama kamu"
              className={fieldInput}
              aria-invalid={!!fieldErrors.display_name}
              aria-describedby={fieldErrors.display_name ? "display_name-msg" : undefined}
            />
          </Field>
        )}
        <Field id="email" label="Email" error={fieldErrors.email} icon={<Mail />}>
          <Input
            id="email"
            name="email"
            type="email"
            inputMode="email"
            autoComplete="email"
            placeholder="nama@email.com"
            className={fieldInput}
            aria-invalid={!!fieldErrors.email}
            aria-describedby={fieldErrors.email ? "email-msg" : undefined}
          />
        </Field>
        <Field
          id="password"
          label="Kata sandi"
          error={fieldErrors.password}
          hint={!isLogin ? "Minimal 10 karakter, berisi huruf dan angka." : undefined}
          icon={<Lock />}
          trailing={
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              className="grid size-10 place-items-center rounded-lg text-[#25334A]/60 transition-colors hover:bg-[#25334A]/6 hover:text-[#25334A] focus-visible:ring-2 focus-visible:ring-[#C62835]/40 focus-visible:outline-none"
              aria-label={showPassword ? "Sembunyikan kata sandi" : "Tampilkan kata sandi"}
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
            placeholder="Kata sandi"
            className={cn(fieldInput, "pr-12")}
            aria-invalid={!!fieldErrors.password}
            aria-describedby={fieldErrors.password || !isLogin ? "password-msg" : undefined}
          />
        </Field>

        {isLogin && (
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-3 text-sm">
              <label htmlFor="remember" className="flex min-h-10 cursor-pointer items-center gap-2 text-[#25334A]/85 select-none">
                <input
                  id="remember"
                  name="remember"
                  type="checkbox"
                  defaultChecked
                  className="size-[18px] cursor-pointer rounded accent-[#C62835]"
                />
                Ingat saya
              </label>
              <button
                type="button"
                onClick={() => setShowResetInfo((v) => !v)}
                aria-expanded={showResetInfo}
                aria-controls={resetInfoId}
                className="min-h-10 rounded font-medium text-[#C62835] underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-[#C62835]/40 focus-visible:outline-none"
              >
                Lupa kata sandi?
              </button>
            </div>
            {showResetInfo && (
              <p
                id={resetInfoId}
                role="status"
                className="flex gap-2 rounded-xl bg-[#A9C9EF]/30 px-3 py-2.5 text-xs leading-relaxed text-[#25334A]"
              >
                <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
                Reset kata sandi lewat email belum tersedia di aplikasi ini. Untuk sementara, hubungi pengelola aplikasi
                agar kata sandimu diatur ulang.
              </p>
            )}
          </div>
        )}

        <Button
          type="submit"
          disabled={pending}
          className="mt-1 h-12 rounded-xl bg-[#C62835] text-base font-semibold text-white shadow-[0_10px_24px_-10px_rgb(198_40_53/0.7)] transition-all hover:-translate-y-px hover:bg-[#b0222e] hover:shadow-[0_14px_28px_-10px_rgb(198_40_53/0.75)] active:translate-y-0 disabled:opacity-70"
        >
          {pending && <Spinner />}
          {pending ? (isLogin ? "Memproses…" : "Membuat akun…") : isLogin ? "Masuk" : "Daftar"}
        </Button>
      </form>

      <p className="text-center text-sm text-[#25334A]/80">
        {isLogin ? "Belum memiliki akun? " : "Sudah memiliki akun? "}
        <Link
          href={isLogin ? "/register" : "/login"}
          className="font-semibold text-[#C62835] underline-offset-4 hover:underline"
        >
          {isLogin ? "Daftar" : "Masuk"}
        </Link>
      </p>
      <p className="-mt-3 text-center text-[11px] text-[#25334A]/55">
        Skor latihan di aplikasi ini adalah estimasi, bukan skor resmi JLPT.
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
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id} className="text-[13px] font-medium text-[#25334A]/85">
        {label}
      </Label>
      <div className="relative">
        <span aria-hidden className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-[#25334A]/50 [&_svg]:size-[18px]">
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
        <p id={`${id}-msg`} className="text-xs text-[#25334A]/60">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
