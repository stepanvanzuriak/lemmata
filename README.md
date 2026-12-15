# Lemmata

**A local research canvas for mathematics.** Work through a conjecture with AI agents, run Python experiments,
check arguments in Lean and turn the connected cards into a draft paper.

[Download the desktop app](https://github.com/stepanvanzuriak/lemmata/releases/latest) ·
[Website](https://lemmata-app.vercel.app/) · [Quick start](#quick-start) · [Run from source](#development)

![Four colored layers of 1, 3, 5 and 7 dots form a four-by-four square.](docs/images/odd-squares.svg)

## Try a first proof

Add a goal card with the question **Why do the first $n$ odd numbers add up to $n^2$?**

1. **Ask the Prover.** Send `/prover goal` in chat. Try asking for a geometric argument like the one above.
2. **Test the idea.** In a Python card, compare the running sums with the squares. Keep the output next to the
   hypothesis so you can see what the examples establish.
3. **Check the reasoning.** Ask the Referee to review the hypothesis with `/referee H1` (use its actual card ID).
   A new row and column each have $n$ dots, but share a corner. That gives $2n-1$ new dots at every step.
4. **Write it up.** Link the argument to the goal and send `/export` to draft a preprint. Review the draft and
   download the LaTeX source or a standalone HTML page.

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
