import { useCallback, useEffect, useState } from "react";
import type { ApiName, ApiReply } from "../shared/names";

declare global {
  interface Window {
    offerward: { call(name: ApiName, arg?: unknown): Promise<ApiReply>; onChanged(fn: () => void): () => void };
  }
}

export const call = (name: ApiName, arg?: unknown) => window.offerward.call(name, arg);

/** Load a read call, and load it again whenever the main process says something changed. */
export function useRead<T>(name: ApiName, arg?: unknown): { data: T | null; error: string | null; reload: () => void } {
  const key = JSON.stringify(arg ?? null);
  const [state, setState] = useState<{ data: T | null; error: string | null }>({ data: null, error: null });
  const load = useCallback(() => {
    call(name, JSON.parse(key)).then((r) => setState(r.ok ? { data: r.data as T, error: null } : { data: null, error: r.message }));
  }, [name, key]);
  useEffect(() => {
    load();
    return window.offerward.onChanged(load);
  }, [load]);
  return { ...state, reload: load };
}

/** Run an action call; keeps its last message for a status line. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const run = useCallback(async (name: ApiName, arg?: unknown) => {
    setBusy(true);
    try {
      const r = await call(name, arg);
      setResult(r.ok ? (typeof r.data === "string" ? { ok: true, message: r.data } : null) : { ok: false, message: r.message });
      return r;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, result, run, clear: () => setResult(null) };
}
