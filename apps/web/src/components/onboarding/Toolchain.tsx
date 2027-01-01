import type { ReactNode } from "react";
import { Button, Chip, Spinner, Typography } from "@heroui/react";
import { CircleCheckFill, CircleDashed } from "@gravity-ui/icons";
import type { MathlibStatus, Toolchain as ToolchainInfo } from "shared";
import { useInstallMathlib, useWorkspace } from "../../api/workspace";
import { ErrorNote, Loading } from "../common/State";

type Tool = {
  key: keyof ToolchainInfo;
  name: string;
  need: "required" | "recommended" | "optional";
  why: string;
  install: string;
};

const TOOLS: Tool[] = [
  {
    key: "claude",
    name: "Claude Code",
    need: "required",
    why: "Runs the Prover and Referee agents. Sign in once by running claude in a terminal.",
    install: "npm install -g @anthropic-ai/claude-code",
  },
  {
    key: "uv",
    name: "uv",
    need: "recommended",
    why: "Runs Python cards in a clean environment.",
    install: "curl -LsSf https://astral.sh/uv/install.sh | sh",
  },
  {
    key: "python",
    name: "Python",
    need: "recommended",
    why: "Needed for Python check cards (uv can fetch it).",
    install: "uv python install",
  },
  {
    key: "lean",
    name: "Lean 4",
    need: "optional",
    why: "Checks formal proofs on Lean cards.",
    install: "curl https://elan.lean-lang.org/elan-init.sh -sSf | sh",
  },
];

const shortVersion = (version: string) =>
  version.match(/\d+(\.\d+)+/)?.[0] ?? version;

const Command = ({ children }: { children: ReactNode }) => (
  <code className="w-fit max-w-full overflow-x-auto rounded-md bg-lm-code px-2 py-1 font-mono text-xs whitespace-pre-wrap text-lm-code-fg">
    {children}
  </code>
);

function StatusIcon({ found, busy }: { found: boolean; busy: boolean }) {
  if (busy) {
    return (
      <Spinner size="sm" aria-label="Installing" className="mt-0.5 shrink-0" />
    );
  }
  const Icon = found ? CircleCheckFill : CircleDashed;

  return (
    <Icon
      width={18}
      height={18}
      aria-label={found ? "Found" : "Missing"}
      className={`mt-0.5 shrink-0 ${found ? "text-lm-accent" : "text-lm-muted"}`}
    />
  );
}

function Row({
  found,
  busy = false,
  name,
  badge,
  why,
  children,
}: {
  found: boolean;
  busy?: boolean;
  name: string;
  badge: ReactNode;
  why: string;
  children?: ReactNode;
}) {
  return (
    <li className="flex items-start gap-3 rounded-xl border border-lm-line px-3.5 py-3">
      <StatusIcon found={found} busy={busy} />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <Typography type="body-sm" className="font-semibold">
            {name}
          </Typography>
          {badge}
        </div>
        <Typography type="body-xs" color="muted">
          {why}
        </Typography>
        {children}
      </div>
    </li>
  );
}

function MathlibBadge({
  state,
  busy,
  lean,
}: {
  state: MathlibStatus["state"];
  busy: boolean;
  lean: boolean;
}) {
  if (state === "ready") {
    return <span className="font-mono text-xs text-lm-muted">ready</span>;
  }
  if (busy) {
    return (
      <Chip size="sm" variant="soft">
        Installing...
      </Chip>
    );
  }
  if (state === "failed") {
    return (
      <Chip size="sm" variant="soft" color="danger">
        Setup failed
      </Chip>
    );
  }
  return (
    <Chip size="sm" variant="soft">
      {lean ? "Not installed (optional)" : "Needs Lean"}
    </Chip>
  );
}

function MathlibRow({
  status,
  lean,
}: {
  status: MathlibStatus;
  lean: boolean;
}) {
  const install = useInstallMathlib();
  const busy = status.state === "installing" || install.isPending;
  const why =
    "Lets Lean cards import Mathlib. Lemmata downloads it (about 5 GB) into its cache once Lean is installed.";

  return (
    <Row
      found={status.state === "ready"}
      busy={busy}
      name="Mathlib"
      badge={<MathlibBadge state={status.state} busy={busy} lean={lean} />}
      why={why}
    >
      {busy && (
        <Typography type="body-xs" color="muted">
          This can take several minutes. You can keep going; Lean cards use core
          Lean until it is done.
        </Typography>
      )}
      {!busy && status.state === "failed" && status.error && (
        <Command>{status.error}</Command>
      )}
      {lean && !busy && status.state !== "ready" && (
        <Button
          size="sm"
          variant="tertiary"
          className="w-fit"
          onPress={() => install.mutate()}
        >
          {status.state === "failed" ? "Retry setup" : "Install Mathlib"}
        </Button>
      )}
    </Row>
  );
}

export function Toolchain() {
  const { data, error, isPending, refetch } = useWorkspace();

  if (isPending) {
    return <Loading label="Looking for tools..." />;
  }

  if (error) {
    return <ErrorNote error={error} onRetry={() => refetch()} />;
  }

  return (
    <ul className="m-0 flex list-none flex-col gap-2 p-0">
      {TOOLS.map(({ key, name, need, why, install }) => {
        const version = data.toolchain[key];

        return (
          <Row
            key={key}
            found={Boolean(version)}
            name={name}
            why={why}
            badge={
              version ? (
                <span className="font-mono text-xs text-lm-muted">
                  {shortVersion(version)}
                </span>
              ) : (
                <Chip
                  size="sm"
                  variant="soft"
                  color={need === "required" ? "danger" : "default"}
                >
                  {need === "required" ? "Missing" : `Not found (${need})`}
                </Chip>
              )
            }
          >
            {!version && <Command>{install}</Command>}
          </Row>
        );
      })}
      <MathlibRow status={data.mathlib} lean={Boolean(data.toolchain.lean)} />
    </ul>
  );
}
