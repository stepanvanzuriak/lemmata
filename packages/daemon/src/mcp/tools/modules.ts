import { listModules, type ModuleCard } from "core";
import { z } from "zod";
import { clip } from "../../cards/describe.js";
import { indexModule } from "../../cards/moduleIndex.js";
import { ToolRefusal } from "../../cards/types.js";
import { guard, type RegisterTool, type ToolContext } from "./shared.js";

const language = z.enum(["python", "lean", "cpp"]);

async function projectModules(ctx: ToolContext) {
  const { canvas } = await ctx.detail();
  return listModules(ctx.db, canvas.projectId);
}

const declarationsOf = (module: ModuleCard) =>
  indexModule(module.source, module.kind).map((entry) => ({
    module: module.name,
    cardId: module.id,
    ...entry,
  }));

export const registerModules: RegisterTool = (server, ctx) => {
  server.registerTool(
    "get_module_index",
    {
      description:
        "List the project's module cards (python, lean and cpp cards with a module name, importable from any card in the project) and the top-level declarations in them, without full source: name, kind, line range and first signature line. Static outline; unusual syntax may be missed. Use get_module_declaration to read one declaration, get_card on the module card for its imports and shared context.",
      inputSchema: {
        language: language.optional(),
        query: z
          .string()
          .trim()
          .max(500)
          .optional()
          .describe("Words to find in module, declaration names or signatures"),
        limit: z.number().int().min(1).max(100).default(50),
        offset: z.number().int().min(0).default(0),
      },
    },
    ({ language, query, limit, offset }) =>
      guard(async () => {
        const modules = (await projectModules(ctx)).filter(
          (m) => !language || m.kind === language,
        );
        const wanted = query?.toLowerCase() ?? "";
        const entries = modules
          .flatMap(declarationsOf)
          .filter((e) =>
            `${e.module} ${e.name} ${e.signature}`
              .toLowerCase()
              .includes(wanted),
          );
        return JSON.stringify({
          modules:
            offset === 0
              ? modules.map((m) => ({
                  module: m.name,
                  language: m.kind,
                  cardId: m.id,
                  title: clip(m.title, 160),
                  lines: m.source.split("\n").length,
                  import:
                    m.kind === "cpp"
                      ? `#include "${m.name}.hpp"`
                      : `import ${m.name}`,
                  ...(m.packages.length > 0 && { packages: m.packages }),
                }))
              : undefined,
          total: entries.length,
          entries: entries.slice(offset, offset + limit),
          nextOffset: offset + limit < entries.length ? offset + limit : null,
        });
      }),
  );

  server.registerTool(
    "get_module_declaration",
    {
      description:
        "Read one function, class, theorem or other named declaration from the project's module cards by exact indexed name. Returns its source and enclosing namespace/section context, without executing code. Pass module or language when a name is ambiguous.",
      inputSchema: {
        name: z.string().trim().min(1).max(500),
        module: z.string().trim().optional(),
        language: language.optional(),
      },
    },
    ({ name, module, language }) =>
      guard(async () => {
        const modules = await projectModules(ctx);
        const matches = modules
          .filter(
            (m) =>
              (!module || m.name === module) &&
              (!language || m.kind === language),
          )
          .flatMap((m) =>
            declarationsOf(m)
              .filter((e) => e.name === name)
              .map((entry) => ({ entry, source: m.source })),
          );

        if (matches.length === 0) {
          throw new ToolRefusal(
            `No module declaration named "${name}"${module ? ` in ${module}` : ""}. Use get_module_index for exact names.`,
          );
        }
        if (matches.length > 1) {
          throw new ToolRefusal(
            `Ambiguous declaration "${name}" (${matches.map(({ entry }) => `${entry.module} line ${entry.startLine}`).join(", ")}). Pass module.`,
          );
        }
        const { entry, source } = matches[0]!;
        return JSON.stringify({
          ...entry,
          source: source
            .split("\n")
            .slice(entry.startLine - 1, entry.endLine)
            .join("\n"),
        });
      }),
  );
};
