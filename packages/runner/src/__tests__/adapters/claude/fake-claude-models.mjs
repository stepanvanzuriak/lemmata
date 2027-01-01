import assert from "node:assert/strict";
import { createInterface } from "node:readline";

const [mode, ...args] = process.argv.slice(2);
assert.equal(args[args.indexOf("--input-format") + 1], "stream-json");
const line = (value) => console.log(JSON.stringify(value));

createInterface({ input: process.stdin }).on("line", (input) => {
  const message = JSON.parse(input);
  assert.equal(message.type, "control_request", "must not send a prompt");
  assert.equal(message.request.subtype, "initialize");
  const respond = (response) =>
    line({
      type: "control_response",
      response: { request_id: message.request_id, ...response },
    });

  if (mode === "hang") {
    return;
  }
  if (mode === "crash") {
    console.error("not signed in");
    process.exit(1);
  }
  if (mode === "error") {
    respond({ subtype: "error", error: "no catalog" });
  } else if (mode === "invalid") {
    respond({ subtype: "success", response: { models: [{ value: "x" }] } });
  } else {
    console.log("CLI warning");
    line({ type: "system", subtype: "status" });
    respond({
      subtype: "success",
      response: {
        models: [
          { value: "default", displayName: "Default (recommended)" },
          { value: "opus", displayName: "Opus Test" },
          { value: "claude-old", displayName: "Old Test" },
        ],
      },
    });
  }
});
