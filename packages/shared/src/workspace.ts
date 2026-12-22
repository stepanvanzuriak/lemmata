export type Toolchain = {
  claude: string | null;
  uv: string | null;
  python: string | null;
  lean: string | null;
  cxx?: string | null;
};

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
