import { randomUUID } from "node:crypto";
import type { DebugJob } from "shared";

const jobs = new Map<string, DebugJob>();

export async function trackJob<T>(
  job: Omit<DebugJob, "id" | "startedAt">,
  work: () => Promise<T>,
): Promise<T> {
  const id = randomUUID();

  jobs.set(id, { ...job, id, startedAt: Date.now() });
  try {
    return await work();
  } finally {
    jobs.delete(id);
  }
}

export const jobCount = () => jobs.size;

export const listJobs = (canvasId: string) =>
  [...jobs.values()].filter((job) => job.canvasId === canvasId);
