# Changelog

All notable changes are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and
the project uses [semantic versioning](https://semver.org/).

## [Unreleased]

### Added

- Python cards list the PyPI packages they need, such as `scipy` or `scipy>=1.10,<2`, and uv installs them for the run.
  Cards importing a module get its packages too. `check_python` and `search_python` take the same list.

### Changed

- Clicking a project with a single canvas opens that canvas. **All canvases** still shows the list.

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

[Unreleased]: https://github.com/stepanvanzuriak/lemmata/compare/v0.3.0...HEAD
[0.3.0]: https://github.com/stepanvanzuriak/lemmata/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/stepanvanzuriak/lemmata/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/stepanvanzuriak/lemmata/releases/tag/v0.1.0
