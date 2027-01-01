import { VERSION } from "shared/version";
import { queryCli } from "../../cli-query.js";
import type { ModelOption } from "../../runner.js";

type ModelPage = {
  data: { model: string; displayName: string; hidden?: boolean }[];
  nextCursor?: string | null;
};

const listRequest = (id: number, cursor?: string) => ({
  id,
  method: "model/list",
  params: {
    limit: 100,
    includeHidden: false,
    ...(cursor ? { cursor } : {}),
  },
});

export function listCodexModels({
  command = "codex",
  commandArgs = [],
  timeoutMs,
}: {
  command?: string;
  commandArgs?: string[];
  timeoutMs?: number;
} = {}): Promise<ModelOption[]> {
  const models: ModelOption[] = [];
  const cursors = new Set<string>();
  let requestId = 0;

  return queryCli<ModelOption[]>({
    name: "Codex model discovery",
    command,
    args: [...commandArgs, "app-server"],
    timeoutMs,
    request: {
      id: requestId,
      method: "initialize",
      params: {
        clientInfo: { name: "lemmata", title: "Lemmata", version: VERSION },
      },
    },
    onMessage: (message, send) => {
      if (message.id !== requestId) {
        return;
      }
      const error = message.error as { message?: string } | undefined;
      if (error) {
        throw new Error(`Codex model discovery failed: ${error.message}`);
      }
      if (requestId === 0) {
        send({ method: "initialized", params: {} });
        send(listRequest(++requestId));
        return;
      }
      const page = message.result as ModelPage | undefined;
      if (
        !Array.isArray(page?.data) ||
        page.data.some(
          (model) =>
            !model ||
            typeof model.model !== "string" ||
            typeof model.displayName !== "string",
        ) ||
        (page.nextCursor != null && typeof page.nextCursor !== "string")
      ) {
        throw new Error("Invalid Codex model/list response");
      }
      for (const model of page.data) {
        if (!model.hidden) {
          models.push({ id: model.model, label: model.displayName });
        }
      }
      if (!page.nextCursor) {
        return models;
      }
      if (cursors.has(page.nextCursor)) {
        throw new Error("Codex model/list returned a repeated cursor");
      }
      cursors.add(page.nextCursor);
      send(listRequest(++requestId, page.nextCursor));
    },
  });
}
