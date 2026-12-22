import type { CanvasNode } from "shared";
import { fieldsOf } from "./cards/types.js";

export type TaskRole = "literature" | "reset" | "export" | "dev";

export type Task = {
  role: TaskRole;
  ref: string;
  instructions: string;
};

const LITERATURE = /^\/literature\s+(\S+)\s*([\s\S]*)$/;
const EXPORT = /^\/export\b\s*([\s\S]*)$/;
const DEV = /^\/dev\s+([\s\S]+)$/;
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

  const dev = trimmed.match(DEV);

  if (dev) {
    return { role: "dev", ref: "goal", instructions: dev[1]!.trim() };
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
    dev: "Change the Lemmata app as the user asks below.",
    reset: "Reset this canvas to its key points.",
    export: `Write this canvas up as a complete preprint, as LaTeX and as HTML, answering ${describe(target)}. Read every card on the canvas, account for all of them, and end with finish_preprint.`,
  };
  const prompt = prompts[task.role];

  if (!task.instructions) {
    return prompt;
  }
  return `${prompt}\n\nUser instructions: ${task.instructions}`;
}
