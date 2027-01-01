import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { ClaudeAdapter } from "../../../adapters/claude/adapter.js";
import { listClaudeModels } from "../../../adapters/claude/models.js";

const fake = fileURLToPath(
  new URL("./fake-claude-models.mjs", import.meta.url),
);
const config = (mode: string) => ({
  command: process.execPath,
  commandArgs: [fake, mode],
});

it("lists the CLI's models without its default entry", async () => {
  const models = [
    { id: "opus", label: "Opus Test" },
    { id: "claude-old", label: "Old Test" },
  ];
  expect(await listClaudeModels(config("list"))).toEqual(models);
  expect(await new ClaudeAdapter(config("list")).models).toEqual(models);
});

it.each([
  ["error", "no catalog"],
  ["crash", "not signed in"],
  ["invalid", "Invalid Claude initialize response"],
])("rejects %s discovery", async (mode, error) => {
  await expect(listClaudeModels(config(mode))).rejects.toThrow(error);
});

it("times out an unresponsive CLI", async () => {
  await expect(
    listClaudeModels({ ...config("hang"), timeoutMs: 100 }),
  ).rejects.toThrow("timed out");
});

it.each([config("error"), { command: "/nonexistent/lemmata-claude" }])(
  "offers the model aliases when discovery fails",
  async (options) => {
    const models = await new ClaudeAdapter(options).models;
    expect(models.map((model) => model.id)).toEqual([
      "haiku",
      "sonnet",
      "opus",
    ]);
  },
);
