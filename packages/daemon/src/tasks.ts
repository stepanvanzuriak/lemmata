import type { CanvasNode } from "shared";
import { fieldsOf } from "./cards/types.js";

export type TaskRole = "literature" | "curator" | "reset" | "export";

export type Task = {
  role: TaskRole;
  ref: string;
  instructions: string;
};

const LITERATURE = /^\/literature\s+(\S+)\s*([\s\S]*)$/;
const TIDY = /^\/tidy\b\s*([\s\S]*)$/;
const EXPORT = /^\/export\b\s*([\s\S]*)$/;
const RESET = /^\/reset\b\s*([\s\S]*)$/;

export function parseTask(text: string): Task | null {
  const trimmed = text.trim();
  const literature = trimmed.match(LITERATURE);

  if (literature) {
    return {
      role: "literature",
      ref: literature[1]!,
      instructions: literature[2]!.trim(),
    };
  }

  const tidy = trimmed.match(TIDY);

  if (tidy) {
    return { role: "curator", ref: "goal", instructions: tidy[1]!.trim() };
  }

  const reset = trimmed.match(RESET);

  if (reset) {
    return { role: "reset", ref: "goal", instructions: reset[1]!.trim() };
  }

  const preprint = trimmed.match(EXPORT);

  if (preprint) {
    return { role: "export", ref: "goal", instructions: preprint[1]!.trim() };
  }
  return null;
}

const describe = (card: CanvasNode) => {
  const { label, title } = fieldsOf(card);
  return `${card.kind}${label ? ` ${label}` : ""} "${title ?? card.id}" (id ${card.id})`;
};

export function taskPrompt(
  task: Task,
  target: CanvasNode,
  literatureCard?: CanvasNode,
) {
  const prompts: Record<TaskRole, string> = {
    literature: `Check the literature for ${describe(target)}. Record the result on the literature card ${literatureCard?.id} with record_literature.`,
    curator:
      "Tidy this canvas: merge the notes on each hypothesis into one summary, archive dead ends, and write the Canvas summary.",
    reset:
      "Reset this canvas to its key points: write a few short cards with the essential results, open gaps and one next step, without the research history or citation trails. After you write key points, only the goal and new non-module cards stay visible. All modules, including new ones, are automatically archived. Archived modules remain importable.",
    export: `Write this canvas up as a complete preprint, as LaTeX and as HTML, answering ${describe(target)}. Read every card on the canvas, account for all of them, and end with finish_preprint.`,
  };
  const prompt = prompts[task.role];

  if (!task.instructions) {
    return prompt;
  }
  return `${prompt}\n\nUser instructions: ${task.instructions}`;
}
