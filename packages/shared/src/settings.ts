export type Settings = {
  onboarded: boolean;
  agent: "claude" | "codex";
  providers: { claude: boolean; codex: boolean };
};
