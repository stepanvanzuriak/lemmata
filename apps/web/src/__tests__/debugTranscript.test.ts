import { expect, it } from "vitest";
import { transcriptRows, failed } from "../lib/debugTranscript";

function event(id: number, kind: string, data: unknown) {
  return { id, kind, data, attemptId: "a", createdAt: "now" };
}

it("pairs interleaved tool calls by ID and preserves the raw trace", () => {
  const first = event(1, "agent.tool_use", { id: "one", name: "check" });
  const second = event(2, "agent.tool_use", { id: "two", name: "check" });
  const result = event(5, "agent.tool_result", {
    id: "one",
    isError: true,
    output: "failed",
  });
  const events = [
    first,
    second,
    event(3, "agent.provider", { stream: "stdout" }),
    { ...first, id: 4 },
    result,
  ];
  const rows = transcriptRows(events, false);
  expect(rows).toHaveLength(2);
  expect(rows[0].result).toBe(result);
  expect(rows[1].result).toBeUndefined();
  expect(failed(result)).toBe(true);
  expect(transcriptRows(events, true).map((row) => row.event)).toEqual(events);
});

it("counts repeated messages and keeps diagnostics among protocol traffic", () => {
  const events = [
    event(1, "agent.text", { text: "hello" }),
    event(2, "agent.usage", {}),
    event(3, "agent.text", { text: "hello" }),
    event(4, "mcp.request", {}),
    event(5, "mcp.response", { status: 200 }),
    event(6, "mcp.response", {
      status: 200,
      body: { result: { isError: true } },
    }),
    event(7, "agent.provider", { stream: "stderr", data: "warning" }),
    event(8, "agent.error", { message: "failed" }),
    event(9, "agent.done", { reason: "error" }),
    event(10, "run.finish", { status: "error" }),
  ];
  const rows = transcriptRows(events, false);
  expect(rows.map((row) => row.event.id)).toEqual([1, 6, 7, 8, 9]);
  expect(rows[0].count).toBe(2);
});
