import type { Author } from "../cards/types.js";

/**
 * Claude Code cuts server instructions and tool descriptions at 2048
 * characters, so these hold only what every role needs. The rest is in the
 * role prompts, which are not cut.
 */
export const MCP_TEXT_LIMIT = 2048;

export const CANVAS_INSTRUCTIONS = `Refer to cards by id, "goal", label (H2, A3) or exact title. Find them with get_canvas_index or search_cards (search_project_cards for other canvases) and read them with get_card; read_canvas shows links and what you may change. Before resuming earlier work on a card, look in search_card_history.

Save lasting work on cards: one card per statement, proof, approach, check, counterexample or dead end. Do not restate an existing card; link to it. To comment on a card you may not change, add a note linked to it. Keep replies to three sentences: what you added and the next step.

Write all math, even single variables, in $...$ or $$...$$, and code in \`backticks\`. Use remember only when the user asks. When a call is refused, fix what it names before retrying.`;

export const EXPORT_INSTRUCTIONS = `This run writes the canvas up as a preprint. It reads cards and changes none.

Refer to cards by id, "goal", label (H2) or exact title. get_canvas_index lists all cards, get_card reads one in full, archived ones included (page long fields with field and offset), read_canvas shows links, get_module_declaration reads module code, read_paper a paper, read_repository and search_repository a repository. Write with write_preprint, revise with edit_preprint and read_preprint, and end with finish_preprint.`;

export function instructionsFor(author: Author) {
  return author.role === "export" ? EXPORT_INSTRUCTIONS : CANVAS_INSTRUCTIONS;
}
