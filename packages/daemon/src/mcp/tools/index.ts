import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { findCard } from "../../cards/find.js";
import { loadDetail } from "../../cards/load.js";
import { ToolRefusal, type RunContext } from "../../cards/types.js";
import { registerAddPaper } from "./addPaper.js";
import { registerArchiveCards } from "./archiveCards.js";
import { registerCheckLean, registerCheckPython } from "./checkSource.js";
import { registerConnectCards } from "./connectCards.js";
import { registerDisconnectCards } from "./disconnectCards.js";
import { registerCreateCards } from "./createCards.js";
import { registerEditCard } from "./editCard.js";
import { registerGetCard } from "./getCard.js";
import { registerGetCanvasIndex } from "./getCanvasIndex.js";
import { registerModules } from "./modules.js";
import { registerPreprint } from "./preprint.js";
import { registerReadCanvas } from "./readCanvas.js";
import { registerReadPaper } from "./readPaper.js";
import { registerRecordLiterature } from "./recordLiterature.js";
import { registerRemember } from "./remember.js";
import { registerResolveNote } from "./resolveNote.js";
import { registerRunCard } from "./runCard.js";
import { registerStopCard } from "./stopCard.js";
import { registerSearchLiterature } from "./searchLiterature.js";
import { registerSearchLibraries } from "./searchLibraries.js";
import { registerSearchCards } from "./searchCards.js";
import { registerSearchCardHistory } from "./searchCardHistory.js";
import { registerSearchProjectCards } from "./searchProjectCards.js";
import { withToolMeta } from "./annotations.js";
import type { RegisterTool, ToolContext, ToolDeps } from "./shared.js";
import { registerUpdateCard } from "./updateCard.js";
import { registerUpdateProgress } from "./updateProgress.js";

export type { ToolDeps } from "./shared.js";
export { MAX_MEMORY_CHARS, MAX_MEMORY_ENTRIES } from "./remember.js";

const TOOLS: RegisterTool[] = [
  registerReadCanvas,
  registerGetCanvasIndex,
  registerSearchCards,
  registerSearchProjectCards,
  registerGetCard,
  registerSearchCardHistory,
  registerModules,
  registerCreateCards,
  registerUpdateCard,
  registerEditCard,
  registerUpdateProgress,
  registerResolveNote,
  registerConnectCards,
  registerDisconnectCards,
  registerRunCard,
  registerCheckPython,
  registerCheckLean,
  registerStopCard,
  registerRemember,
  registerSearchLiterature,
  registerSearchLibraries,
  registerAddPaper,
  registerReadPaper,
  registerRecordLiterature,
  registerArchiveCards,
  registerPreprint,
];

/** In a learning project the human searches and builds: agents get no literature search and no code tools. */
const LEARNING_HIDDEN = [
  "search_literature",
  "add_paper",
  "record_literature",
  "check_python",
  "check_lean",
  "update_progress",
];

/** The Reviewer checks the learner's Lean and Python, so it may look up what they used. */
const LEARNING_SEARCH = ["search_lean", "search_python"];

const PREPRINT_TOOLS = [
  "write_preprint",
  "edit_preprint",
  "read_preprint",
  "finish_preprint",
];

/** An export reads the canvas and may re-check code, but never changes a card. */
const EXPORT_HIDDEN = [
  "create_cards",
  "update_card",
  "edit_card",
  "update_progress",
  "resolve_note",
  "connect_cards",
  "disconnect_cards",
  "archive_cards",
  "run_card",
  "stop_card",
  "remember",
  "add_paper",
  "record_literature",
];

export function hiddenTools(run: RunContext): Set<string> {
  if (run.author.role === "export") {
    return new Set(EXPORT_HIDDEN);
  }
  if (!run.author.learning) {
    return new Set(PREPRINT_TOOLS);
  }
  return new Set([
    ...PREPRINT_TOOLS,
    ...LEARNING_HIDDEN,
    ...(run.author.role === "referee" ? [] : LEARNING_SEARCH),
  ]);
}

export function registerTools(
  server: McpServer,
  run: RunContext,
  deps: ToolDeps,
) {
  const detail = () => loadDetail(deps.db, run.canvasId);
  const find: ToolContext["find"] = async (ref) => {
    const current = await detail();
    const card = findCard(current, ref);

    if (!card) {
      throw new ToolRefusal(
        `No card matches "${ref}". Call search_cards to find cards.`,
      );
    }
    return { card, current };
  };
  const ctx: ToolContext = { ...deps, run, detail, find };

  const annotated = withToolMeta(server, hiddenTools(run));

  for (const register of TOOLS) {
    register(annotated, ctx);
  }
}
