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

// Input kaca di atas kartu frosted glass: putih 84%, tinggi 49px, radius 15px, ikon di kiri.
// Font 16px di mobile agar iOS tidak auto-zoom saat fokus, 14px mulai sm.
const fieldInput =
  "h-[49px] rounded-[15px] border-white/95 bg-white/84 pl-[44px] text-base text-[#25334A] shadow-[0_3px_12px_rgb(43_37_55/0.06)] placeholder:text-[#8A91A0] dark:bg-white/84 sm:text-sm md:text-sm focus-visible:border-[#C62835]/50 focus-visible:ring-[3px] focus-visible:ring-[#C62835]/10";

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
    <div className="flex flex-col">
      <header className="mb-4 flex flex-col items-center text-center md:mb-5">
        {/* Lambang baru MANABI (学び + buku), ukuran setara logo lama */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/brand/manabi-mark.png"
          alt="Lambang MANABI 学び"
          data-testid="auth-emblem"
          className="mb-1 size-[60px] object-contain drop-shadow-[0_4px_10px_rgb(150_40_40/0.18)] md:size-[76px]"
        />
        <p className="font-serif text-[29px] leading-[1.12] font-bold tracking-[2px] text-[#BD252D] md:text-[35px]">MANABI</p>
        <p
          lang="ja"
          data-testid="auth-tagline"
          className="auth-serif mt-[3px] mb-[5px] flex items-center justify-center gap-2.5 text-[13px] leading-tight font-bold tracking-[1px] text-[#A8322B] before:h-px before:w-7 before:bg-[#BD252D]/70 after:h-px after:w-7 after:bg-[#BD252D]/70 md:text-[15px]"
        >
          学び続ける、成長する
        </p>
        <h1 lang="ja" className="auth-serif mt-1 text-[28px] font-bold text-[#25334A] md:text-[34px]" style={{ lineHeight: 1.2 }}>
          {isLogin ? "ログイン" : "新規登録"}
        </h1>
        <p className="mt-0.5 text-sm text-[#586579]">
          {isLogin ? "Selamat datang kembali!" : "Buat akun dan mulai persiapan JLPT kamu."}
        </p>
      </header>

      {formError && (
        <Alert variant="destructive" role="alert" className="mb-4 border-[#C62835]/25 bg-[#C62835]/8">
          <AlertCircle />
          <AlertDescription>{formError}</AlertDescription>
        </Alert>
      )}

      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-3.5 text-left" aria-busy={pending}>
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
              className="grid size-10 place-items-center rounded-lg text-[#9299A4] transition-colors hover:bg-[#25334A]/6 hover:text-[#25334A] focus-visible:ring-2 focus-visible:ring-[#C62835]/40 focus-visible:outline-none"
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
          <div className="-mt-1 mb-1.5 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-3 text-[13px] sm:text-xs">
              <label htmlFor="remember" className="flex min-h-10 cursor-pointer items-center gap-2 font-medium text-[#25334A] select-none">
                <input
                  id="remember"
                  name="remember"
                  type="checkbox"
                  defaultChecked
                  className="size-4 cursor-pointer rounded accent-[#C62835]"
                />
                Ingat saya
              </label>
              <button
                type="button"
                onClick={() => setShowResetInfo((v) => !v)}
                aria-expanded={showResetInfo}
                aria-controls={resetInfoId}
                className="min-h-10 rounded font-semibold text-[#C62835] underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-[#C62835]/40 focus-visible:outline-none"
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
          className="h-[51px] rounded-[15px] bg-[linear-gradient(100deg,#C62835,#D71935)] text-base font-bold text-white shadow-[0_8px_20px_rgb(198_40_53/0.23)] transition-all duration-200 hover:-translate-y-px hover:shadow-[0_11px_24px_rgb(198_40_53/0.27)] active:translate-y-0 disabled:cursor-wait disabled:opacity-65"
        >
          {pending && <Spinner />}
          {pending ? (isLogin ? "Memproses…" : "Membuat akun…") : isLogin ? "Masuk" : "Daftar"}
        </Button>
      </form>

      <p className="mt-[19px] text-center text-[13px] font-medium text-[#25334A]">
        {isLogin ? "Belum memiliki akun? " : "Sudah memiliki akun? "}
        <Link
          href={isLogin ? "/register" : "/login"}
          className="font-semibold text-[#C62835] underline-offset-4 hover:underline"
        >
          {isLogin ? "Daftar" : "Masuk"}
        </Link>
      </p>
      <p className="mt-[13px] text-center text-[10px] leading-normal text-[#697487]">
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
    <div className="flex flex-col gap-[7px]">
      <Label htmlFor={id} className="text-[13px] font-semibold text-[#25334A]">
        {label}
      </Label>
      <div className="relative">
        <span aria-hidden className="pointer-events-none absolute top-1/2 left-[14px] -translate-y-1/2 text-[#657187] [&_svg]:size-[19px]">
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
        <p id={`${id}-msg`} className="text-xs text-[#646B78]">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
