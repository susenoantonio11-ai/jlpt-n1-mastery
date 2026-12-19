"use client";

import { useEffect, useState, type FormEvent } from "react";
import { z } from "zod";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { api } from "@/lib/api";

const keyStatus = z.object({
  provider: z.enum(["gemini", "anthropic"]),
  configured: z.boolean(),
  source: z.enum(["database", "environment"]).nullable(),
  last4: z.string().nullable(),
  updated_at: z.string().nullable(),
  updated_by_name: z.string().nullable(),
  decrypt_ok: z.boolean(),
});
const keysOut = z.object({
  active_provider: z.string(),
  active_model: z.string().nullable(),
  encryption: z.enum(["dedicated", "derived"]),
  keys: z.array(keyStatus),
});
const verifyOut = z.object({ ok: z.boolean(), message: z.string() });
type KeysOut = z.infer<typeof keysOut>;
type Provider = "gemini" | "anthropic";

const LABEL: Record<Provider, string> = { gemini: "Google Gemini", anthropic: "Anthropic Claude" };

/**
 * Pengaturan API key AI (khusus admin). Key dikirim sekali ke backend, disimpan terenkripsi di Postgres, dan tidak
 * pernah dikirim balik ke browser: yang tampil hanya 4 karakter terakhir. Input dikosongkan setelah tersimpan.
 */
export function AiKeysCard() {
  const [data, setData] = useState<KeysOut | null>(null);
  const [provider, setProvider] = useState<Provider>("gemini");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    api("/admin/ai-keys", keysOut)
      .then((d) => alive && setData(d))
      .catch((err) => toast.error(err instanceof Error ? err.message : "Gagal memuat pengaturan AI"));
    return () => {
      alive = false;
    };
  }, []);

  async function onSave(e: FormEvent) {
    e.preventDefault();
    if (!value.trim()) return;
    setBusy("save");
    try {
      setData(await api(`/admin/ai-keys/${provider}`, keysOut, { method: "PUT", body: { api_key: value.trim(), verify: true } }));
      toast.success(`API key ${LABEL[provider]} tersimpan terenkripsi`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal menyimpan API key");
    } finally {
      setValue("");
      setBusy(null);
    }
  }

  async function onVerify(p: Provider) {
    setBusy(`verify-${p}`);
    try {
      const r = await api(`/admin/ai-keys/${p}/verify`, verifyOut, { method: "POST" });
      if (r.ok) toast.success(r.message);
      else toast.error(r.message);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal menguji API key");
    } finally {
      setBusy(null);
    }
  }

  async function onDelete(p: Provider) {
    setBusy(`delete-${p}`);
    try {
      setData(await api(`/admin/ai-keys/${p}`, keysOut, { method: "DELETE" }));
      toast.success(`API key ${LABEL[p]} dihapus dari database`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal menghapus API key");
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card className="mt-6 max-w-2xl">
      <CardHeader>
        <CardTitle>Pengaturan AI (admin)</CardTitle>
        <CardDescription>
          API key untuk tombol &quot;Proses dengan AI&quot; di Content Studio. Key disimpan terenkripsi di server dan tidak
          pernah ditampilkan lagi, hanya 4 karakter terakhir.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        {!data ? (
          <Spinner />
        ) : (
          <>
            <p className="text-sm">
              Mode AI:{" "}
              {data.active_provider === "none" ? (
                <Badge variant="outline">belum aktif</Badge>
              ) : (
                <Badge>
                  aktif · {data.active_provider}
                  {data.active_model ? ` · ${data.active_model}` : ""}
                </Badge>
              )}
            </p>
            <ul className="flex flex-col gap-3">
              {data.keys.map((k) => (
                <li key={k.provider} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-sm">
                  <div className="flex flex-col gap-0.5">
                    <span className="font-medium">{LABEL[k.provider]}</span>
                    <span className="text-muted-foreground text-xs">
                      {k.configured
                        ? `Terpasang ••••${k.last4 ?? ""} (${k.source === "database" ? "terenkripsi di database" : "env server"})`
                        : k.source === "database" && !k.decrypt_ok
                          ? "Tersimpan tetapi gagal didekripsi, isi ulang key ini"
                          : "Belum diisi"}
                      {k.updated_at ? ` · ${new Date(k.updated_at).toLocaleString("id-ID")}` : ""}
                      {k.updated_by_name ? ` oleh ${k.updated_by_name}` : ""}
                    </span>
                  </div>
                  <div className="flex gap-2">
                    {k.configured && (
                      <Button type="button" size="sm" variant="outline" disabled={!!busy} onClick={() => onVerify(k.provider)}>
                        {busy === `verify-${k.provider}` && <Spinner />} Uji
                      </Button>
                    )}
                    {k.source === "database" && (
                      <Button type="button" size="sm" variant="outline" disabled={!!busy} onClick={() => onDelete(k.provider)}>
                        {busy === `delete-${k.provider}` && <Spinner />} Hapus
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
        <form onSubmit={onSave} className="flex flex-col gap-3" autoComplete="off">
          <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ai-provider">Provider</Label>
              <select
                id="ai-provider"
                className="border-input bg-transparent dark:bg-input/30 h-9 w-full rounded-md border px-3 text-sm shadow-xs outline-none"
                value={provider}
                onChange={(e) => setProvider(e.target.value as Provider)}
              >
                <option value="gemini">Google Gemini</option>
                <option value="anthropic">Anthropic Claude</option>
              </select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ai-key">API key baru</Label>
              <Input
                id="ai-key"
                type="password"
                autoComplete="new-password"
                spellCheck={false}
                placeholder="Tempel API key di sini"
                value={value}
                onChange={(e) => setValue(e.target.value)}
              />
            </div>
          </div>
          <p className="text-muted-foreground text-xs">
            Key diuji ke provider dulu, lalu disimpan terenkripsi. Mengisi key baru menggantikan key lama provider yang sama.
          </p>
          <div className="flex justify-end">
            <Button type="submit" disabled={!!busy || !value.trim()}>
              {busy === "save" && <Spinner />} Simpan terenkripsi
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
