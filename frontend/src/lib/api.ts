import type { z } from "zod";

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public fields?: { field: string; message: string }[],
    public extra?: Record<string, unknown>,
  ) {
    super(message);
  }
}

const BASE = "/api/v1";
let refreshing: Promise<boolean> | null = null;

async function tryRefresh(): Promise<boolean> {
  // Satu refresh bersamaan untuk banyak request yang gagal 401
  refreshing ??= fetch(`${BASE}/auth/refresh`, { method: "POST", credentials: "same-origin" })
    .then((r) => r.ok)
    .catch(() => false)
    .finally(() => {
      setTimeout(() => (refreshing = null), 0);
    });
  return refreshing;
}

async function parseError(res: Response): Promise<ApiError> {
  try {
    const body = await res.json();
    const e = body?.error ?? {};
    return new ApiError(res.status, e.code ?? "error", e.message ?? res.statusText, e.fields, e);
  } catch {
    return new ApiError(res.status, "network_error", "Tidak dapat terhubung ke server");
  }
}

type Options = Omit<RequestInit, "body"> & { body?: unknown; retry?: boolean };

export async function api<T>(path: string, schema: z.ZodType<T> | null, opts: Options = {}): Promise<T> {
  const { body, retry = true, headers, ...rest } = opts;
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      ...rest,
      credentials: "same-origin",
      headers: { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, "network_error", "Tidak dapat terhubung ke server");
  }

  if (res.status === 401 && retry && !path.startsWith("/auth/")) {
    if (await tryRefresh()) return api(path, schema, { ...opts, retry: false });
  }
  if (!res.ok) throw await parseError(res);
  if (res.status === 204 || schema === null) return undefined as T;

  const json = await res.json();
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    console.error("Respons API tidak sesuai skema", path, parsed.error.issues);
    throw new ApiError(res.status, "invalid_response", "Format respons server tidak valid");
  }
  return parsed.data;
}
