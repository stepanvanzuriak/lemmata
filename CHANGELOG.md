# Changelog

All notable changes are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and
the project uses [semantic versioning](https://semver.org/).

## [Unreleased]

## [0.4.0] - 2027-01-01

### Added

- **Seventy periods, one search** explores the Hénon map with an interactive period slider, light and dark plots,
  the manuscript and a [reproducible numerical example](https://github.com/stepanvanzuriak/lemmata/tree/v0.4.0/research/henon-70).
- **AI route** and **Human route** buttons on a hypothesis (`/route`, `/human-route`) replace **Plan route**. Each adds one
  route. An AI route is a short outline for agents. A human route is work for you, to learn something: attach a note with
  your answer and submit it, and the Referee accepts it or says what is missing. Agents never add human routes on their
  own and never work on them. Any open route can change hands.
- **Topic familiarity** (none, a bit, expert) on each project sets the level of the human routes you ask for. Change it
  any time under **Edit project**.
- **Continue** a run that stopped at its token cap or turn limit. It picks up the same session with a fresh budget, or
  starts again from the canvas when the session is gone. `/reset` has to be sent again instead.
- Runs cut off when the app closes or restarts keep their partial reply and can be continued.
- Under `yarn dev`, daemon changes wait for running agents instead of killing them, and the Assistant and Prover may
  edit the app's source while they work, ending with a summary. `/dev <request>` does only that.
- **Assistant settings**: the Assistant sits next to the Prover and Referee, with its own model and token cap per canvas.
  They also apply to `/literature`, `/reset` and `/export`. The model picker under the message box is gone.
- **Unlimited tokens** checkbox for each agent. It lifts the turn limit too.
- **Hexagon papers.** `search_literature` also searches [Hexagon](https://hexagonmath.org/), and `add_paper`, `read_paper`
  and `record_literature` accept `hexagon:` ids. These papers are not peer reviewed and many are AI-generated, so agents
  are told to recheck the steps they rely on, and cards and literature results say so.
- **Papers from any source.** `add_paper` and the Add dialog take an arXiv id, a link to a PDF or LaTeX file anywhere on
  the web, or a `.tex`/`.pdf` file on GitHub (pinned to the commit it resolves to), and detect which it is.
  `read_paper` reads them all; PDF text is extracted with `unpdf` and split at numbered headings and theorems. Links
  to private or local addresses are refused.
- **Repository cards** for formal proofs and verification code on GitHub. `add_repository` pins a commit and indexes
  the text files; `read_repository` gives an overview, folder listings and numbered lines, and `search_repository`
  finds text with declarations listed first. Importing never runs the code: the card's verification status stays
  "not run". Set `GITHUB_TOKEN` for GitHub's higher rate limit.
- Python cards list the PyPI packages they need, such as `scipy` or `scipy>=1.10,<2`, and uv installs them for the run.
  Cards importing a module get its packages too. `check_python` and `search_python` take the same list.
- Archive a card from its side panel.
- A running card shows **Stop** instead of **Run** in its side panel, whether you or an agent started the run.
- `check_python` and `check_lean` take an `addCard` option that saves the checked source as a card on the canvas, with
  the run's result attached, when the run passed, failed, or always. With `addCard.card` it fills a card that already
  exists instead, so the agent does not have to run the same check again with `run_card`.
- Card titles and descriptions render `inline code` in monospace. Math rewriting now leaves code spans and fenced code
  blocks untouched.
- **C++ cards** (`cpp`) for heavy computation: C++20 at `-O2`, libraries such as `flint` linked through pkg-config,
  compiler errors shown as diagnostics, and builds reused while the source is unchanged. `check_cpp` tries C++ without a
  card.
- Long runs: a card's time limit can be raised to 240 minutes, `run_card` can run a card in the background, and the new
  `wait_card` collects the result and shows what the run has printed so far.
- Python cards can `import lemmata`. `lemmata.checkpoint(state)` and `lemmata.resume(default)` let a run that timed
  out continue where it stopped. `lemmata.save`, `load` and `verify` share expensive results between cards as
  hash-checked artifacts, and `list_artifacts` shows which ones are verified or stale.
- **C++ modules**: a cpp card with a module name is a header that other cpp cards take in with `#include "name.hpp"`,
  along with the modules it includes and the libraries it links. Errors inside a module show on the card's `#include`
  line. `get_module_index`, `get_module_declaration` and `check_cpp`'s `modules` argument cover C++ too.
- C++ cards can `#include "lemmata.hpp"`, the C++ side of `import lemmata`: `lemmata::checkpoint`/`resume`,
  `save`/`load`/`verify` for artifacts, `param<T>(name, default)` for batch parameters, and a small `lemmata::Json`
  type. It needs only the standard library.
- Artifacts take a format: `lemmata.save(name, obj, format="json")` or `format="raw"` (bytes or a numpy array) can be
  read from C++, and `lemmata.load` reads whatever a C++ card saved: JSON as python values, `save_vector` data as a
  numpy array. The default stays `pickle`, which only python reads.
- Batches: give a python or cpp card a list of parameter sets, and it runs once per set, in parallel.
- Every python and C++ run reports peak memory and CPU time. `run_card` with `profile` adds a cProfile summary.

### Fixed

- The bundled desktop daemon reads the release version without needing the source checkout.
- Resumed Codex sessions count only newly used tokens, including after a provider counter reset.
- Codex model discovery reports the current Lemmata version.

### Changed

- Run times and CPU time of a minute or more read as `1 min 38 s` or `2 h 5 min` instead of seconds.
- Lean checks start much faster: agents import the Mathlib modules they need instead of all of Mathlib, and `search_lean`
  loads only a declaration's own module to check it.
- **Tidy layout** orders each column by age, oldest card at the top and newest at the bottom.
- Codex tool results show their text in the debug transcript instead of `[object Object]`.
- The MCP server speaks the 2026-07-28 protocol as well as the older ones, so Claude Code connects without a refused
  request first.
- Dependencies are up to date, including Hono 5, React Flow 13 and the MCP SDK 2.
- Claude Code's model list comes from the installed CLI, as Codex's does, so new models show up without an app update.
  If the CLI cannot list them, Haiku, Sonnet and Opus are offered.
- Agent instructions are shorter and no longer sent twice. Claude used to receive only the first part of the canvas
  instructions, so guidance on C++, long runs, saved results, plots and sources now reaches it for the first time.
- **Edit project** saves the title and statement. It used to discard them.
- **Attack** cards are now **route** cards, on the canvas and in the agent prompts. Existing canvases are migrated, and
  older export files still import. Route labels keep the `A` prefix, so references such as `A1` in card text stay valid.
- Clicking a project with a single canvas opens that canvas. **All canvases** still shows the list.
- Canvases with many archived cards load faster: archived cards are sent as short stubs and read in full when opened.
- Projects now keep their configuration in `lemmata.json`, canvas definitions in `canvases/`, and editable code in
  `cards/` and `modules/`. Open a project folder from the workspace, including a Git checkout. External edits
  invalidate affected results. Existing projects migrate on daemon startup.
- Exports include artifacts, checkpoints and run logs. Generated builds and local history stay in `.lemmata/`.
- A project's folder cannot be your home folder or the file system root. Existing projects set to one of those run in
  a folder inside the workspace instead.

### Removed

- **Learning projects**, with their Mentor and Reviewer. They become projects with familiarity "none"; their tasks become
  human routes, with answers as attached notes. Other existing projects get "expert".
- The `/tidy` command and its **Clean up canvas** toolbar button.

## [0.3.0] - 2026-12-15

### Added

- Track agent tasks on the canvas and in the task panel.
- Export writes a full preprint: an agent (`/export`, or the toolbar button) reads every linked card, with no token or
  turn cap, and writes the paper as LaTeX and as a self-contained HTML page, both downloadable from the chat. It
  replaces the export that listed the cards in a .tex file.

### Changed

- Module cards replace the Toolbox card: a Python or Lean card with a module name is importable from any card in the
  project (`import Grid.Bounds`, `import grid_tools`). Lean modules are compiled once each and can import each other;
  names are unique per language in the project. Agents find and read declarations with `get_module_index` and
  `get_module_declaration`, and try module changes with `check_lean` and `check_python` before saving them.
- Agents read less: `get_card` cuts long fields at 20,000 characters and pages through the rest, outlines long modules,
  and answers an unchanged repeat read with a short notice; run output shows Lean messages once, counts style-linter
  warnings instead of printing them, and keeps the head and tail of long output.

### Removed

- The Toolbox card, with the `get_toolbox_index`, `get_toolbox_function` and `delete_toolbox` tools.

## [0.2.0] - 2026-10-29

### Added

- Direct literature: paper cards from an arXiv id or link, source fetch and cache, and a `read_paper` tool so agents
  read a paper section by section instead of only its abstract.
- Literature cards with a verdict and suggestions on a hypothesis, and a literature check.
- Attack cards for recorded attempts on a hypothesis, and a Toolbox card that collects reusable Python and Lean helpers
  with searchable indexes.
- Codex as a second agent provider, enabled independently of Claude Code, with a model choice per Prover or Referee.
- Plots in Python cards.

### Changed

- Canvas cards split into per-kind components; the canvas MCP tools were refactored and the card payload updated.
- Chat panel and Lean prompt updates, and a fix for resolving notes.

## [0.1.0] - 2026-10-20

First public release.

### Added

- Research canvas with goal, hypothesis, statement, note, Python and Lean cards, and typed edges.
- Local execution of Python and Lean cards.
- Prover and Referee agents on the Claude Code CLI, with a chat panel, `/prover` and `/referee` commands, model choice
  and token caps.
- Progress panel for hypotheses, checks and referee issues.
- Research memory: a `remember` tool for agents, a prompt preamble for later runs, a Memory page and a home panel.
- First-run tour and setup check, replayable from Settings.
- Desktop app (Tauri) for Linux, macOS and Windows that runs its own daemon.
- Landing page on Vercel.

[Unreleased]: https://github.com/stepanvanzuriak/lemmata/compare/v0.4.0...HEAD
[0.4.0]: https://github.com/stepanvanzuriak/lemmata/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/stepanvanzuriak/lemmata/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/stepanvanzuriak/lemmata/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/stepanvanzuriak/lemmata/releases/tag/v0.1.0
