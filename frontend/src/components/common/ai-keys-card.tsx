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
  provider: z.enum(["gemini", "anthropic", "openai"]),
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
  preferred_provider: z.enum(["gemini", "anthropic", "openai"]).nullable(),
  provider_locked: z.boolean(),
  openai_base_url: z.string(),
  openai_model: z.string(),
  openai_transcribe_model: z.string(),
  transcribe_provider: z.enum(["active", "gemini"]),
  keys: z.array(keyStatus),
});
const verifyOut = z.object({ ok: z.boolean(), message: z.string() });
const usageOut = z.object({
  days: z.number(),
  rows: z.array(
    z.object({
      purpose: z.string(),
      provider: z.string(),
      model: z.string(),
      calls: z.number(),
      errors: z.number(),
      input_tokens: z.number(),
      output_tokens: z.number(),
    }),
  ),
});
type UsageOut = z.infer<typeof usageOut>;

// Nama fitur untuk laporan pemakaian (purpose dari backend)
const PURPOSE: Record<string, string> = {
  content_studio_extract: "Content Studio: ekstraksi soal",
  grammar_extract: "Content Studio: ekstraksi grammar",
  grammar_enrich: "Content Studio: pelengkap grammar",
  enrich: "Penjelasan soal",
  grammar_assist: "Grammar Library: penjelasan pola",
  collect: "Collect: lengkapi kartu belajar",
  kanji: "Kanji Library: penjelasan kanji",
  assist: "AI Assistant soal",
  tutor: "Manabi Sensei",
  transcribe: "Transkripsi audio (Media Library)",
  mock_analysis: "Analisis Mock Exam",
  vocab_translate: "Terjemahan kosakata",
  kanji_translate: "Terjemahan kanji",
};
type KeysOut = z.infer<typeof keysOut>;
type Provider = "gemini" | "anthropic" | "openai";

const LABEL: Record<Provider, string> = {
  gemini: "Google Gemini",
  anthropic: "Anthropic Claude",
  openai: "Awan AI / OpenAI-compatible",
};

/**
 * Pengaturan API key AI (khusus admin). Key dikirim sekali ke backend, disimpan terenkripsi di Postgres, dan tidak
 * pernah dikirim balik ke browser: yang tampil hanya 4 karakter terakhir. Input dikosongkan setelah tersimpan.
 */
export function AiKeysCard() {
  const [data, setData] = useState<KeysOut | null>(null);
  const [provider, setProvider] = useState<Provider>("gemini");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  type Cfg = { base_url: string; model: string; transcribe_model: string };
  const [cfg, setCfg] = useState<Cfg | null>(null);
  const [usage, setUsage] = useState<UsageOut | null>(null);

  useEffect(() => {
    let alive = true;
    api("/admin/ai-keys", keysOut)
      .then((d) => alive && setData(d))
      .catch((err) => toast.error(err instanceof Error ? err.message : "Gagal memuat pengaturan AI"));
    api("/admin/ai-keys/usage?days=30", usageOut)
      .then((u) => alive && setUsage(u))
      .catch(() => undefined);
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

  async function onPreferred(p: string) {
    setBusy("preferred");
    try {
      setData(await api("/admin/ai-keys/preferred", keysOut, { method: "PUT", body: { provider: p || null } }));
      toast.success("Provider aktif diperbarui");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal mengubah provider aktif");
    } finally {
      setBusy(null);
    }
  }

  async function onTranscribe(p: string) {
    setBusy("transcribe");
    try {
      setData(await api("/admin/ai-keys/transcribe", keysOut, { method: "PUT", body: { provider: p } }));
      toast.success("Provider transkripsi diperbarui");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal mengubah provider transkripsi");
    } finally {
      setBusy(null);
    }
  }

  function editCfg(patch: Partial<Cfg>) {
    if (!data) return;
    setCfg({
      base_url: cfg?.base_url ?? data.openai_base_url,
      model: cfg?.model ?? data.openai_model,
      transcribe_model: cfg?.transcribe_model ?? data.openai_transcribe_model,
      ...patch,
    });
  }

  async function onSaveConfig(e: FormEvent) {
    e.preventDefault();
    if (!cfg) return;
    setBusy("config");
    try {
      setData(await api("/admin/ai-keys/openai/config", keysOut, { method: "PUT", body: cfg }));
      setCfg(null);
      toast.success("Base URL dan model tersimpan");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Gagal menyimpan base URL dan model");
    } finally {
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
          API key untuk tombol &quot;Proses dengan AI&quot; di Content Studio (Gemini, Anthropic, atau Awan AI). Key disimpan terenkripsi di server dan tidak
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
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ai-preferred">Provider untuk &quot;Proses dengan AI&quot;</Label>
              <select
                id="ai-preferred"
                className="border-input bg-transparent dark:bg-input/30 h-9 w-full rounded-md border px-3 text-sm shadow-xs outline-none sm:w-80"
                value={data.preferred_provider ?? ""}
                disabled={!!busy || data.provider_locked}
                onChange={(e) => onPreferred(e.target.value)}
              >
                <option value="">Otomatis (Gemini, lalu Anthropic, lalu Awan AI)</option>
                {data.keys.map((k) => (
                  <option key={k.provider} value={k.provider} disabled={!k.configured}>
                    {LABEL[k.provider]}
                    {k.configured ? "" : " (key belum diisi)"}
                  </option>
                ))}
              </select>
              <Label htmlFor="ai-transcribe" className="mt-2">
                Transkripsi audio (Media Library)
              </Label>
              <select
                id="ai-transcribe"
                className="border-input bg-transparent dark:bg-input/30 h-9 w-full rounded-md border px-3 text-sm shadow-xs outline-none sm:w-80"
                value={data.transcribe_provider}
                disabled={!!busy}
                onChange={(e) => onTranscribe(e.target.value)}
              >
                <option value="active">Sama dengan provider di atas (satu key)</option>
                <option value="gemini" disabled={!data.keys.find((k) => k.provider === "gemini")?.configured}>
                  Gemini khusus transkripsi
                </option>
              </select>
              <p className="text-muted-foreground text-xs">
                Transkripsi Choukai Studio tetap memakai Whisper lokal di server (gratis, tanpa key).
              </p>
              {data.provider_locked && (
                <p className="text-muted-foreground text-xs">Provider dikunci oleh AI_PROVIDER di env server.</p>
              )}
            </div>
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
        {data && (
          <form onSubmit={onSaveConfig} className="flex flex-col gap-3 rounded-md border p-3" autoComplete="off">
            <p className="text-sm font-medium">Awan AI / OpenAI-compatible</p>
            <div className="grid gap-3 sm:grid-cols-[1fr_12rem]">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="ai-base">Base URL</Label>
                <Input
                  id="ai-base"
                  spellCheck={false}
                  value={cfg?.base_url ?? data.openai_base_url}
                  onChange={(e) => editCfg({ base_url: e.target.value })}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="ai-model">Model</Label>
                <Input
                  id="ai-model"
                  spellCheck={false}
                  value={cfg?.model ?? data.openai_model}
                  onChange={(e) => editCfg({ model: e.target.value })}
                />
              </div>
              <div className="flex flex-col gap-1.5 sm:col-span-2">
                <Label htmlFor="ai-tmodel">Model transkripsi audio</Label>
                <Input
                  id="ai-tmodel"
                  spellCheck={false}
                  value={cfg?.transcribe_model ?? data.openai_transcribe_model}
                  onChange={(e) => editCfg({ transcribe_model: e.target.value })}
                />
              </div>
            </div>
            <p className="text-muted-foreground text-xs">
              Default Awan AI: https://my.awan.co.id/api/v1 dengan model sonnet-5. Untuk PDF scan, model harus menerima gambar
              (vision). Transkripsi memakai endpoint /audio/transcriptions dengan key yang sama. Tombol Uji memeriksa
              keduanya.
            </p>
            <div className="flex justify-end">
              <Button type="submit" variant="outline" disabled={!!busy || !cfg}>
                {busy === "config" && <Spinner />} Simpan base URL dan model
              </Button>
            </div>
          </form>
        )}
        <form onSubmit={onSave} className="flex flex-col gap-3" autoComplete="off">
          <div className="grid gap-3 sm:grid-cols-[14rem_1fr]">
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
                <option value="openai">Awan AI / OpenAI-compatible</option>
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
        {usage && (
          <div className="flex flex-col gap-2">
            <p className="text-sm font-medium">Pemakaian AI {usage.days} hari terakhir (semua fitur)</p>
            {usage.rows.length === 0 ? (
              <p className="text-muted-foreground text-xs">Belum ada panggilan AI.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="text-muted-foreground text-left">
                    <tr>
                      <th className="py-1 pr-2 font-medium">Fitur</th>
                      <th className="py-1 pr-2 font-medium">Model</th>
                      <th className="py-1 pr-2 text-right font-medium">Panggilan</th>
                      <th className="py-1 pr-2 text-right font-medium">Gagal</th>
                      <th className="py-1 text-right font-medium">Token masuk/keluar</th>
                    </tr>
                  </thead>
                  <tbody>
                    {usage.rows.map((r) => (
                      <tr key={`${r.purpose}-${r.provider}-${r.model}`} className="border-t">
                        <td className="py-1 pr-2">{PURPOSE[r.purpose] ?? r.purpose}</td>
                        <td className="py-1 pr-2">
                          {r.provider} · {r.model}
                        </td>
                        <td className="py-1 pr-2 text-right">{r.calls}</td>
                        <td className="py-1 pr-2 text-right">{r.errors}</td>
                        <td className="py-1 text-right">
                          {r.input_tokens.toLocaleString("id-ID")} / {r.output_tokens.toLocaleString("id-ID")}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
