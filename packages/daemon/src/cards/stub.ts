import type { CanvasNode, CardRun } from "shared";
import { isArchived } from "./types.js";

export const STUB_CHARS = 300;

const WHOLE_FIELDS = new Set(["title", "text"]);
const DROPPED_FIELDS = new Set(["markdown", "abstract"]);

function stubRun(run: CardRun): CardRun {
  return {
    ...run,
    output: { ...run.output, stdout: "", stderr: "" },
    ...(run.diagnostics && {
      diagnostics: run.diagnostics
        .filter((d) => d.severity === "error")
        .slice(0, 1)
        .map((d) => ({ ...d, message: "" })),
    }),
  };
}

export function stubArchived(node: CanvasNode): CanvasNode {
  if (!isArchived(node)) {
    return node;
  }
  const payload = Object.fromEntries(
    Object.entries(node.payload)
      .filter(([key]) => !DROPPED_FIELDS.has(key))
      .map(([key, value]) => {
        if (key === "run" && value) {
          return [key, stubRun(value as CardRun)];
        }
        if (
          typeof value === "string" &&
          value.length > STUB_CHARS &&
          !WHOLE_FIELDS.has(key)
        ) {
          return [key, `${value.slice(0, STUB_CHARS)}…`];
        }
        return [key, value];
      }),
  );

  return { ...node, payload: payload as CanvasNode["payload"] };
}
