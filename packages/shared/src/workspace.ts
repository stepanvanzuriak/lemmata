export type Toolchain = {
  claude: string | null;
  uv: string | null;
  python: string | null;
  lean: string | null;
};

/** Mathlib, set up by the daemon so Lean cards can `import Mathlib`. */
export type MathlibStatus = {
  state: "missing" | "installing" | "ready" | "failed";
  error: string | null;
};

export type WorkspaceInfo = {
  dir: string;
  address: string;
  toolchain: Toolchain;
  mathlib: MathlibStatus;
};
