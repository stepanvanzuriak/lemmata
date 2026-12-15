# Lemmata

**A local research canvas for mathematics.** Work through a conjecture with AI agents, run Python experiments,
check arguments in Lean and turn the connected cards into a draft paper.

[Download the desktop app](https://github.com/stepanvanzuriak/lemmata/releases/latest) ·
[Website](https://lemmata-app.vercel.app/) · [Quick start](#quick-start) · [Run from source](#development)

![Erdős problem 588 on the canvas. Hypothesis H162 branches into a failed approach and a successful argument linked to a Lean check and Sarkar’s paper.](docs/images/erdos-588.svg)

### Inside the canvas · [Erdős #588](https://www.erdosproblems.com/588)

Take $n$ points in the plane with at most $k$ on any line. For fixed $k \ge 4$, must the number of lines
containing exactly $k$ points grow more slowly than $n^2$?

Lemmata helped me identify the proof in [Neel Sarkar’s paper](https://arxiv.org/abs/2612.21250).
The key move is to choose three points on each line, then swap one for a fourth. Applying Sarkar’s theorem
to each selection gives two distinct cubic curves. Every surviving line passes through two of their shared
points. There are at most nine such points, so at most **36 lines** survive.

The diagram condenses seven cards from my project. I kept the failed approach alongside the one that worked.
The Lean card checks that Sarkar’s bound implies hypothesis H162, taking the bound as a premise.

<details>
<summary><strong>See the research canvas in action · Erdős problem #588</strong></summary>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/canvas-dark.png">
  <img alt="Erdős problem 588 branches into hypotheses and unsuccessful approaches, with a progress summary and a discussion with the Prover alongside." src="docs/images/canvas-light.png">
</picture>

An earlier version of the canvas with Claude Haiku as Prover and Codex as Referee.

</details>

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
- **Bring in the literature.** Add an arXiv paper as a card so agents can read its source section by section.
- **Reuse your checks.** Give a Python or Lean card a module name to import it from other cards in the project.
- **Keep track of dead ends.** Agents save findings and unsuccessful approaches in project memory. Pin, edit or add entries before the next run.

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

Requires Node 22 or newer. Yarn 4 is committed in `.yarn/releases`, so any `yarn` on your PATH will use it.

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
