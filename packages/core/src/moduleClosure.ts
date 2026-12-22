export type SourceModule = {
  name: string;
  source: string;
  packages?: string[];
};

const LEAN_IMPORT =
  /(?:^|\s)(?:public\s+)?(?:meta\s+)?import\s+(?:all\s+)?([^\s]+)/g;
const PYTHON_IMPORT = /^[ \t]*import[ \t]+([^\n#;]+)/gm;
const PYTHON_FROM = /^[ \t]*from[ \t]+([A-Za-z_][\w.]*)[ \t]+import\b/gm;
const CPP_INCLUDE = /^[ \t]*#[ \t]*include[ \t]*"([A-Za-z_]\w*)\.hpp"/gm;

export type ModuleLanguage = "python" | "lean" | "cpp";

export function importsOf(source: string, kind: ModuleLanguage): string[] {
  if (kind === "lean") {
    return [...source.matchAll(LEAN_IMPORT)].map((m) => m[1]!);
  }
  if (kind === "cpp") {
    return [...new Set([...source.matchAll(CPP_INCLUDE)].map((m) => m[1]!))];
  }
  const names = [
    ...[...source.matchAll(PYTHON_IMPORT)].flatMap((m) =>
      m[1]!.split(",").map((part) => part.trim().split(/\s/)[0]!),
    ),
    ...[...source.matchAll(PYTHON_FROM)].map((m) => m[1]!),
  ];
  return [...new Set(names.map((name) => name.split(".")[0]!))];
}

export class ModuleCycleError extends Error {
  constructor(public readonly cycle: string[]) {
    super(
      `Module import cycle: ${cycle.join(" → ")}. A module cannot import itself, directly or through others.`,
    );
    this.name = "ModuleCycleError";
  }
}

export function moduleClosure(
  source: string,
  kind: ModuleLanguage,
  available: SourceModule[],
): SourceModule[] {
  const byName = new Map(available.map((m) => [m.name, m]));
  const order: SourceModule[] = [];
  const done = new Set<string>();
  const stack: string[] = [];

  const visit = (name: string) => {
    const module = byName.get(name);
    if (!module || done.has(name)) {
      return;
    }
    if (stack.includes(name)) {
      if (kind === "lean") {
        throw new ModuleCycleError([...stack.slice(stack.indexOf(name)), name]);
      }
      return;
    }
    stack.push(name);
    importsOf(module.source, kind).forEach(visit);
    stack.pop();
    done.add(name);
    order.push(module);
  };

  importsOf(source, kind).forEach(visit);
  return order;
}

// A cyclic Lean import should fail the run, not prevent folder sync.
export function runDependencies(
  source: string,
  kind: ModuleLanguage,
  available: SourceModule[],
) {
  try {
    return moduleClosure(source, kind, available);
  } catch (error) {
    if (!(error instanceof ModuleCycleError)) {
      throw error;
    }
    return available;
  }
}
