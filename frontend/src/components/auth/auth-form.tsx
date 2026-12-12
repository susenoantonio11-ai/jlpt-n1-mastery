"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { AlertCircle } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { api, ApiError } from "@/lib/api";
import { loginFormSchema, registerFormSchema, userSchema } from "@/lib/schemas";

type Mode = "login" | "register";
type FieldErrors = Partial<Record<"email" | "password" | "display_name", string>>;

function safeNext(raw: string | null): string {
  // Cegah open redirect: hanya path internal
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return "/dashboard";
  return raw;
}

export function AuthForm({ mode }: { mode: Mode }) {
  const router = useRouter();
  const params = useSearchParams();
  const [pending, setPending] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFormError(null);
    const data = Object.fromEntries(new FormData(e.currentTarget));
    const schema = mode === "login" ? loginFormSchema : registerFormSchema;
    const parsed = schema.safeParse(data);
    if (!parsed.success) {
      const errs: FieldErrors = {};
      for (const issue of parsed.error.issues) errs[issue.path[0] as keyof FieldErrors] ??= issue.message;
      setFieldErrors(errs);
      return;
    }
    setFieldErrors({});
    setPending(true);
    try {
      await api(`/auth/${mode}`, userSchema, { method: "POST", body: parsed.data });
      router.replace(safeNext(params.get("next")));
      router.refresh();
    } catch (err) {
      if (err instanceof ApiError && err.fields?.length) {
        const errs: FieldErrors = {};
        for (const f of err.fields) errs[f.field as keyof FieldErrors] ??= f.message;
        setFieldErrors(errs);
      }
      setFormError(err instanceof Error ? err.message : "Terjadi kesalahan");
      setPending(false);
    }
  }

  const isLogin = mode === "login";
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{isLogin ? "Masuk" : "Buat akun"}</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          {isLogin ? "Lanjutkan persiapan JLPT N1 kamu." : "Mulai bangun bank soal dan rencana belajar N1."}
        </p>
      </div>

      {formError && (
        <Alert variant="destructive">
          <AlertCircle />
          <AlertDescription>{formError}</AlertDescription>
        </Alert>
      )}

      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        {!isLogin && (
          <Field id="display_name" label="Nama" error={fieldErrors.display_name}>
            <Input id="display_name" name="display_name" autoComplete="name" aria-invalid={!!fieldErrors.display_name} />
          </Field>
        )}
        <Field id="email" label="Email" error={fieldErrors.email}>
          <Input id="email" name="email" type="email" autoComplete="email" aria-invalid={!!fieldErrors.email} />
        </Field>
        <Field
          id="password"
          label="Password"
          error={fieldErrors.password}
          hint={!isLogin ? "Minimal 10 karakter, berisi huruf dan angka." : undefined}
        >
          <Input
            id="password"
            name="password"
            type="password"
            autoComplete={isLogin ? "current-password" : "new-password"}
            aria-invalid={!!fieldErrors.password}
          />
        </Field>
        <Button type="submit" disabled={pending} className="mt-2">
          {pending && <Spinner />}
          {isLogin ? "Masuk" : "Daftar"}
        </Button>
      </form>

      <p className="text-muted-foreground text-center text-sm">
        {isLogin ? "Belum punya akun? " : "Sudah punya akun? "}
        <Link href={isLogin ? "/register" : "/login"} className="text-primary font-medium underline-offset-4 hover:underline">
          {isLogin ? "Daftar" : "Masuk"}
        </Link>
      </p>
    </div>
  );
}

function Field({
  id,
  label,
  error,
  hint,
  children,
}: {
  id: string;
  label: string;
  error?: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error ? (
        <p className="text-destructive text-xs">{error}</p>
      ) : hint ? (
        <p className="text-muted-foreground text-xs">{hint}</p>
      ) : null}
    </div>
  );
}
