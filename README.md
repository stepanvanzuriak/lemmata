# ![Lemmata](docs/images/lemmata.svg)

[![How this code was written](https://github.com/stepanvanzuriak/lemmata/raw/is-human-report/badge.svg)](https://github.com/stepanvanzuriak/lemmata/actions/workflows/is-human.yml)

**A local research canvas for mathematics.** Work through a conjecture with AI agents, run Python experiments,
check arguments in Lean and turn the connected cards into a draft paper.

[Download the desktop app](https://github.com/stepanvanzuriak/lemmata/releases/latest) ·
[Website](https://lemmata-app.vercel.app/) · [Quick start](#quick-start) · [Run from source](#development)

## Quick start

[Download an installer](https://github.com/stepanvanzuriak/lemmata/releases/latest) for Linux, macOS or Windows.
The desktop app starts its own daemon and stores projects in `~/Lemmata`. Set `LEMMATA_WORKSPACE` to choose another
folder. See the [desktop guide](docs/desktop.md) for platform notes.

| To use             | Set up                                                                                                                                |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| Prover and Referee | Sign in to Claude Code or Codex via its CLI, then enable it in Settings. You can choose a different provider and model for each role. |
| Python cards       | Install [uv](https://docs.astral.sh/uv/).                                                                                             |
| Lean cards         | Install [Lean 4](https://lean-lang.org/).                                                                                             |

Projects live on your machine. Agent runs use your provider account and may send research content to that provider.

## Working on a larger problem

- **Map the argument.** Connect hypotheses, proofs, counterexamples and checks. Follow open tasks and review issues in the task and progress panels.
- **Bring in the literature.** Search arXiv and [Hexagon](https://hexagonmath.org/), and add a paper as a card so agents can read its source section by section. Hexagon papers are not peer reviewed, so agents are told to recheck what they use.
- **Reuse your checks.** Give a Python, C++ or Lean card a module name to import it from other cards in the project.
- **Use the libraries you need.** Python cards come with numpy, sympy, matplotlib and manim. List other PyPI packages, such as scipy, on the card and uv installs them for its runs.
- **Keep track of dead ends.** Agents save findings and unsuccessful approaches in project memory. Pin, edit or add entries before the next run.

## Project folders

Use **Open folder** to register a directory containing `lemmata.json`. Copy the entire folder, including hidden
files, to keep local history and checkpoints. Use **Export** and **Import** for a separate copy with fresh IDs.
Removing a project from the workspace keeps its files.

| Location                    | Contents                                                                |
| --------------------------- | ----------------------------------------------------------------------- |
| `lemmata.json`, `canvases/` | Project settings, cards, layout and connections                         |
| `cards/`, `modules/`        | Editable Python, Lean and C++ source                                    |
| `figures/`, `artifacts/`    | Generated images and shared results                                     |
| `.lemmata/`                 | Local history, transcripts, run logs, checkpoints and disposable builds |

Commit the manifest, canvases and source files to Git. The generated ignore rules exclude local history,
figures and artifacts. The daemon indexes project files in workspace SQLite. It reads external changes on
access and checks idle projects every ten seconds. Save files before running a card. A run uses a snapshot
and discards the result if its inputs change. A module edit invalidates runs in the same language.

Existing projects migrate on startup. The first launch may take longer for projects with large transcripts.
If the editor reports a conflict, preserve your draft and review the file on disk before saving again.
Restore a missing tracked source file or canvas from Git before reopening. Only run code and load serialized
artifacts or checkpoints from projects you trust.

## Research examples

Explore [reproducible research notes](research/README.md) with exact Python experiments, counterexamples and Lean proofs.

## Layout

| Path              | Role                                                            |
| ----------------- | --------------------------------------------------------------- |
| `apps/web`        | React UI (Vite, HeroUI, Tailwind)                               |
| `packages/daemon` | local HTTP API (Hono), bound to `127.0.0.1` and token-protected |
| `packages/core`   | SQLite data model and migrations (Drizzle ORM)                  |
| `packages/runner` | agent adapters (Claude Code and Codex) and token accounting     |
| `packages/shared` | types shared by the daemon and the web app                      |
| `apps/desktop`    | Tauri app: bundles the daemon on Node and the built web app     |
| `apps/site`       | the landing page (plain HTML and CSS, Vercel)                   |

## Development

Requires Node 22.12 or newer. Yarn 4 is committed in `.yarn/releases`, so any `yarn` on your PATH will use it.

```sh
yarn install
yarn dev
```

`yarn dev` starts the daemon on `127.0.0.1:4317` (workspace in `packages/daemon/.dev-workspace`, token `dev-token`)
and Vite on http://localhost:5173, which proxies `/api` to the daemon and adds the token.

| Command                        | Does                                                              |
| ------------------------------ | ----------------------------------------------------------------- |
| `yarn check`                   | Prettier check, ESLint, typecheck every workspace                 |
| `yarn test`                    | Vitest across all workspaces (`yarn test --project core` for one) |
| `yarn test:watch`              | Vitest in watch mode                                              |
| `yarn lint:fix`, `yarn format` | fix lint and formatting                                           |
| `yarn workspace core generate` | generate a migration after changing the schema                    |

A pre-commit hook runs lint-staged and the typecheck. See [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull
request.

## Releasing

Maintainers can follow [docs/releasing.md](docs/releasing.md).

## Security

The daemon only listens on `127.0.0.1` and requires a per-launch token. To report a vulnerability, see
[SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
