import { queryCli } from "../../cli-query.js";
import type { ModelOption } from "../../runner.js";

const REQUEST_ID = "models";

type ClaudeModel = { value: string; displayName: string };

export function listClaudeModels({
  command = "claude",
  commandArgs = [],
  timeoutMs,
}: {
  command?: string;
  commandArgs?: string[];
  timeoutMs?: number;
} = {}): Promise<ModelOption[]> {
  return queryCli<ModelOption[]>({
    name: "Claude model discovery",
    command,
    args: [
      ...commandArgs,
      "-p",
      "--input-format",
      "stream-json",
      "--output-format",
      "stream-json",
      "--verbose",
      "--strict-mcp-config",
      "--no-session-persistence",
    ],
    timeoutMs,
    request: {
      type: "control_request",
      request_id: REQUEST_ID,
      request: { subtype: "initialize" },
    },
    onMessage: ({ type, response: raw }) => {
      const response = raw as
        | {
            request_id?: string;
            subtype?: string;
            error?: string;
            response?: { models?: ClaudeModel[] };
          }
        | undefined;
      if (type !== "control_response" || response?.request_id !== REQUEST_ID) {
        return;
      }
      if (response.subtype === "error") {
        throw new Error(`Claude model discovery failed: ${response.error}`);
      }
      const models = response.response?.models;
      if (
        !Array.isArray(models) ||
        models.some(
          (model) =>
            typeof model?.value !== "string" ||
            typeof model.displayName !== "string",
        )
      ) {
        throw new Error("Invalid Claude initialize response");
      }

      return models
        .filter((model) => model.value !== "default")
        .map((model) => ({ id: model.value, label: model.displayName }));
    },
  });
}
