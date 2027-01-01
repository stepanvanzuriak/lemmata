import { useInfiniteQuery, useMutation, useQuery } from "@tanstack/react-query";
import type {
  DebugAttempt,
  DebugEventPage,
  DebugJob,
  DevRestart,
} from "shared";
import { api } from "./http";

const base = (canvasId: string) => `/debug/canvases/${canvasId}/attempts`;

export function useDebugJobs(canvasId: string) {
  return useQuery({
    queryKey: ["debugJobs", canvasId],
    queryFn: async () =>
      (await api.get<DebugJob[]>(`/debug/canvases/${canvasId}/jobs`)).data,
    refetchInterval: 1000,
  });
}

export function useDebugAttempts(canvasId: string) {
  return useQuery({
    queryKey: ["debugAttempts", canvasId],
    queryFn: async () => (await api.get<DebugAttempt[]>(base(canvasId))).data,
    refetchInterval: 2000,
  });
}

export function useDebugEvents(canvasId: string, attemptId?: string) {
  return useInfiniteQuery({
    queryKey: ["debugEvents", canvasId, attemptId],
    enabled: Boolean(attemptId),
    initialPageParam: 0,
    queryFn: async ({ pageParam }) =>
      (
        await api.get<DebugEventPage>(`${base(canvasId)}/${attemptId}/events`, {
          params: { after: pageParam },
        })
      ).data,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    refetchInterval: 2000,
  });
}

export function useDevRestart() {
  return useQuery({
    queryKey: ["devRestart"],
    queryFn: async () => (await api.get<DevRestart>("/debug/restart")).data,
    refetchInterval: 2000,
    retry: false,
  });
}

export function useRestartNow() {
  return useMutation({
    mutationFn: async () => (await api.post("/debug/restart")).data,
  });
}
