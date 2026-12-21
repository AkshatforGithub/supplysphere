"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./client";

export function useApi<T = unknown>(path: string | null, opts: { refetchInterval?: number } = {}) {
  return useQuery({ queryKey: [path], queryFn: () => api<T>(path!), enabled: !!path, refetchInterval: opts.refetchInterval });
}

/** POST/PATCH helper: refreshes every query on success so all panels stay in step. */
export function useAction<TBody = unknown, TOut = unknown>(onDone?: (out: TOut) => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ path, body, method }: { path: string; body?: TBody; method?: string }) => api<TOut>(path, { body: body ?? {}, method }),
    onSuccess: (out) => {
      qc.invalidateQueries();
      onDone?.(out);
    },
  });
}
