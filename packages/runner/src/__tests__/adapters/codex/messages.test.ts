import { expect, it } from "vitest";
import { mapCodexLine } from "../../../adapters/codex/messages.js";

it("books Codex cached input tokens as cache reads", () => {
  const events = mapCodexLine({
    type: "turn.completed",
    usage: { input_tokens: 1000, cached_input_tokens: 900, output_tokens: 5 },
  });

  expect(events).toContainEqual(
    expect.objectContaining({
      type: "usage",
      usage: { input: 100, output: 5, cacheRead: 900, cacheWrite: 0 },
    }),
  );
});

it.each([
  [
    "text and image content",
    {
      result: {
        content: [{ type: "text", text: "Passed" }, { type: "image" }],
        structured_content: null,
      },
      error: null,
    },
    "Passed\n[image]",
  ],
  [
    "structured content alone",
    { result: { content: [], structured_content: { cards: 2 } } },
    '{"cards":2}',
  ],
  [
    "an error object",
    { result: null, error: { message: "timed out" } },
    "timed out",
  ],
  ["a plain string", { result: "ok" }, "ok"],
  ["nothing", {}, ""],
])("reads the output of an MCP call with %s", (_name, fields, output) => {
  const events = mapCodexLine({
    type: "item.completed",
    item: { id: "item_7", type: "mcp_tool_call", tool: "get_card", ...fields },
  });

  expect(events).toContainEqual(
    expect.objectContaining({ type: "tool_result", id: "item_7", output }),
  );
});
