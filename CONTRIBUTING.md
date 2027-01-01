# Contributing to Lemmata

Thanks for helping. Lemmata is an early project, so small, focused changes are the easiest to review.

## Before you start

- For a bug, search [existing issues](https://github.com/stepanvanzuriak/lemmata/issues) and open one with steps to
  reproduce.
- For a feature, open an issue first to agree on the shape of it. Open an issue before sending a large pull request.
- Security problems go through [SECURITY.md](SECURITY.md), not a public issue.

## Set up

Needs Node 22.12 or newer. Yarn 4 is committed in `.yarn/releases`.

```sh
yarn install
yarn dev        # daemon on 127.0.0.1:4317 and the web app on http://localhost:5173
```

Agents need the [Claude Code](https://docs.claude.com/en/docs/claude-code) CLI. Python and Lean checks need `uv` and
`lean`, and the tests do not depend on any of them.

### Changing the app while agents run

Saving daemon code does not kill running agents. `yarn dev` typechecks the change, then restarts the daemon once no
agent or check is running; a banner offers **Restart now**. Runs cut off by a restart keep their partial reply and
resume by themselves once; after that they show **Continue**. If the change does not typecheck, the old daemon keeps
running.

Under `yarn dev` the Assistant and the Prover may edit the app's own source while they work, when you ask or when a bug or
missing feature blocks them. They work in your working tree, cannot commit or touch the workspace, and end with a summary
and the files they changed. Their context includes text from papers and repositories on the canvas, so review those
changes like any other. `/dev <request>` runs the same kind of change with only your request as context.

### Agent transcripts

`yarn dev` enables database recording of agent runs. Open **Debug transcripts** in a canvas's chat header
or visit `/canvas/<canvas-id>/debug` to inspect tasks such as `/prover H32`. Each attempt records its original
request, effective prompt, provider events, messages, command executions, MCP requests and responses, errors,
and final status. Events are ordered and stored without truncating their payloads; expand an event to read it.
The page refreshes automatically and lets you load additional pages of events.

Recording and the authenticated `/api/debug` endpoints require the daemon's `NODE_ENV=development`.
The debug page and link are included only by the frontend development server. Production runs do not record
transcripts. Previously recorded data stays in the workspace database across restarts; older runs cannot be
reconstructed retroactively.

## Before you open a pull request

```sh
yarn check      # Prettier, ESLint and typecheck for every workspace
yarn test       # Vitest (yarn test --project core for one package)
```

CI runs both. A pre-commit hook runs lint-staged and the typecheck.

- Add or update tests next to the code you change (`src/__tests__/` in each package).
- After changing the database schema in `packages/core`, run `yarn workspace core generate` and commit the new
  migration folder. Never edit an existing migration.
- Keep API types in `packages/shared` so the daemon and the web app agree.
- Follow the style of the surrounding code. Prefer early returns and lookup maps to nested ternaries.
- Keep a pull request to one change, and say in the description what you tested.

## Project layout

See the table in the [README](README.md#layout). Package READMEs (`packages/daemon`, `apps/web`) explain their
internals.

## Desktop app

`apps/desktop` is the Tauri wrapper. You need Rust and the
[Tauri system dependencies](https://v2.tauri.app/start/prerequisites/) for your platform.

```sh
yarn workspace desktop build:no-bundle   # builds the app without an installer
yarn workspace desktop start             # tauri dev
```

## Commit messages

Short, imperative subject lines. Mention the issue number when there is one.

## License

By contributing you agree that your work is released under the [MIT License](LICENSE).
