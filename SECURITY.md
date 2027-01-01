# Security policy

## Supported versions

Only the latest release receives fixes.

## Reporting a vulnerability

Please do not open a public issue. Report it privately through
[GitHub security advisories](https://github.com/stepanvanzuriak/lemmata/security/advisories/new) with steps to reproduce
and the version you tested. You can expect an answer within a few days.

## Security model

Lemmata is a local app, and the parts that matter are:

- The daemon binds to `127.0.0.1` only. It checks the `Host` header (against DNS rebinding) and the `Origin` header,
  and every `/api/*` request needs a random per-launch token.
- Agent tool calls reach the canvas through an MCP endpoint that needs a per-run secret, which stops existing when the
  run ends.
- Python and Lean cards run code on your machine as your user. Agents can write those cards, so review code before
  running it when you do not trust the source of the project. A Python card can also list PyPI packages, which are
  downloaded and installed when it runs; check those names too.
- Agents use your Claude Code or Codex CLI account. Codex runs use the workspace sandbox with network access
  to GitHub for HTTPS repository access, API requests, raw files, archives, and release downloads. Agents can
  also send data to these hosts.

Reports about any of these, or about ways to get around them, are in scope.
