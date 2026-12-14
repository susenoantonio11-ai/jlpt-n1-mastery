"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { FolderPlus } from "lucide-react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n/auth-i18n";

const optionSchema = z.object({
  id: z.string(),
  name: z.string(),
  path: z.string(),
  question_count: z.number(),
  document_count: z.number(),
});
export type FolderOpt = z.infer<typeof optionSchema>;

/** Pilih folder bersama (Media Library) atau buat folder baru di tingkat teratas. */
export function FolderSelect({
  value,
  onChange,
  id,
  emptyLabel,
  allowCreate = true,
}: {
  value: string;
  onChange: (id: string, opt?: FolderOpt) => void;
  id?: string;
  emptyLabel?: string;
  allowCreate?: boolean;
}) {
  const { t: tx } = useI18n();
  emptyLabel ??= tx("media.tanpa_folder");
  const [opts, setOpts] = useState<FolderOpt[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");

  const load = useCallback(async () => {
    try {
      setOpts(await api("/media/folders", z.array(optionSchema)));
    } catch {
      setOpts([]);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- memuat daftar folder
    void load();
  }, [load]);

  async function create() {
    const n = name.trim();
    if (!n) return;
    try {
      const f = await api("/media/folders", z.object({ id: z.string(), name: z.string() }), {
        method: "POST",
        body: { name: n },
      });
      await load();
      onChange(f.id, { id: f.id, name: f.name, path: f.name, question_count: 0, document_count: 0 });
      setCreating(false);
      setName("");
      toast.success(tx("media.folder_name_dibuat", { name: f.name }));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tx("media.gagal_membuat_folder"));
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <NativeSelect
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value, opts?.find((o) => o.id === e.target.value))}
          disabled={opts === null}
          data-testid="folder-select"
        >
          <option value="">{emptyLabel}</option>
          {value && opts && !opts.some((o) => o.id === value) && <option value={value}>{tx("media.folder_terpilih")}</option>}
          {(opts ?? []).map((o) => (
            <option key={o.id} value={o.id}>
              {o.path}
            </option>
          ))}
        </NativeSelect>
        {allowCreate && (
          <Button type="button" variant="outline" onClick={() => setCreating((c) => !c)} aria-label={tx("media.folder_baru")}>
            <FolderPlus />
            <span className="hidden sm:inline">{tx("media.folder_baru")}</span>
          </Button>
        )}
      </div>
      {creating && (
        <div className="flex gap-2">
          <Input
            autoFocus
            maxLength={80}
            value={name}
            placeholder={tx("media.contoh_n1_2023_juli")}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void create();
              }
            }}
            data-testid="new-folder-name"
          />
          <Button type="button" onClick={() => void create()} disabled={!name.trim()}>
            {tx("media.buat")}
          </Button>
        </div>
      )}
    </div>
  );
}
