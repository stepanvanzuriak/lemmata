import type { DebugEvent } from "shared";

export type TranscriptRow = {
  event: DebugEvent;
  result?: DebugEvent;
  count: number;
};

function fields(value: unknown): Record<string, unknown> {
  return value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : {};
}

export function failed(event: DebugEvent) {
  const data = fields(event.data);
  const body = fields(data.body);
  return (
    event.kind.endsWith(".error") ||
    data.isError === true ||
    data.status === "error" ||
    data.reason === "error" ||
    (event.kind === "mcp.response" &&
      (Number(data.status) >= 400 ||
        Boolean(body.error) ||
        fields(body.result).isError === true))
  );
}

export function transcriptRows(events: DebugEvent[], all: boolean) {
  const rows: TranscriptRow[] = [];
  const calls = new Map<string, TranscriptRow>();
  const hasOutcome = events.some((event) => event.kind === "agent.done");
  for (const event of events) {
    const row: TranscriptRow = { event, count: 1 };
    if (all) {
      rows.push(row);
      continue;
    }

    const data = fields(event.data);
    switch (event.kind) {
      case "agent.provider":
        if (data.stream !== "stderr") {
          continue;
        }
        break;
      case "agent.session":
      case "mcp.request":
        continue;
      case "mcp.response":
        if (!failed(event)) {
          continue;
        }
        break;
      case "agent.usage":
        if (!data.final) {
          continue;
        }
        break;
      case "run.finish":
        if (hasOutcome) {
          continue;
        }
        break;
      case "agent.tool_use":
      case "agent.tool_result":
        if (typeof data.id === "string" && data.id) {
          const call = calls.get(data.id);
          if (event.kind === "agent.tool_use") {
            if (call) {
              call.event = { ...call.event, data: event.data };
              continue;
            }
            calls.set(data.id, row);
          } else if (call) {
            call.result = event;
            calls.delete(data.id);
            continue;
          }
        }
        break;
    }
    const last = rows.at(-1);
    if (
      last &&
      last.event.kind === event.kind &&
      event.kind !== "agent.tool_use" &&
      JSON.stringify(last.event.data) === JSON.stringify(event.data)
    ) {
      last.count++;
    } else {
      rows.push(row);
    }
  }
  return rows;
}

export function preview(event: DebugEvent) {
  const data = fields(event.data);
  if (event.kind === "agent.usage") {
    const usage = fields(data.usage);
    return `${usage.input} input · ${usage.output} output tokens`;
  }
  if (event.kind === "mcp.request") {
    return `${data.method ?? ""} ${fields(data.params).name ?? ""}`;
  }
  if (event.kind === "agent.tool_use") {
    const command =
      typeof data.input === "string" ? data.input : fields(data.input).command;
    return [data.name, command].filter(Boolean).join(" · ").slice(0, 300);
  }
  const value = [
    event.data,
    data.request,
    data.text,
    data.message,
    data.reason,
    data.output,
    data.status,
    data.sessionId,
    data.data,
    fields(data.data).type,
    data.prompt,
  ].find((value) => typeof value === "string" || typeof value === "number");
  return String(value ?? "").slice(0, 300);
}
