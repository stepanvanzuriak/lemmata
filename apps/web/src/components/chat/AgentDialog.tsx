import { useState } from "react";
import { Button, Input, Label, Modal, TextField } from "@heroui/react";
import type { CanvasAgent } from "shared";
import { useAddAgent, useUpdateAgent } from "../../api/chat";
import { ModelSelect } from "./ModelSelect";
import { UnlimitedCheckbox } from "./UnlimitedCheckbox";
import { roleLabel } from "../../lib/roles";

type AgentRole = CanvasAgent["role"];

function AgentForm({
  canvasId,
  role,
  agent,
  defaultModel,
  close,
}: {
  canvasId: string;
  role: AgentRole;
  agent?: CanvasAgent;
  defaultModel?: string | null;
  close: VoidFunction;
}) {
  const addAgent = useAddAgent(canvasId);
  const updateAgent = useUpdateAgent(canvasId);
  const [model, setModel] = useState<string | null>(
    agent ? agent.model : (defaultModel ?? null),
  );
  const [tokenCap, setTokenCap] = useState(
    agent?.tokenCap ? String(agent.tokenCap) : "",
  );
  const [unlimited, setUnlimited] = useState(agent?.unlimited ?? false);
  const pending = addAgent.isPending || updateAgent.isPending;
  const error = addAgent.error ?? updateAgent.error;

  const save = () => {
    const cap = Number(tokenCap);
    const input = {
      model,
      tokenCap: tokenCap && cap > 0 ? Math.round(cap) : null,
      unlimited,
    };
    const options = { onSuccess: close };

    if (agent) {
      updateAgent.mutate({ id: agent.id, ...input }, options);
    } else {
      addAgent.mutate({ role, ...input }, options);
    }
  };

  return (
    <>
      <Modal.Body className="flex flex-col gap-4">
        {role === "assistant" && (
          <p className="m-0 text-xs text-lm-muted">
            Also used by /literature, /reset and /export.
          </p>
        )}
        <ModelSelect label="Model" value={model} onChange={setModel} />
        <TextField
          value={tokenCap}
          onChange={setTokenCap}
          isDisabled={unlimited}
        >
          <Label>Token cap per run</Label>
          <Input type="number" min={1} placeholder="Default: 1,000,000" />
        </TextField>
        <div className="flex flex-col gap-1">
          <UnlimitedCheckbox value={unlimited} onChange={setUnlimited} />
          <p className="m-0 text-xs text-lm-muted">
            Runs until the task is finished, with no token or turn limit. You
            can still stop it.
          </p>
        </div>
        {error && (
          <p role="alert" className="m-0 text-xs text-lm-danger">
            {error.message}
          </p>
        )}
      </Modal.Body>
      <Modal.Footer>
        <Button variant="tertiary" slot="close">
          Cancel
        </Button>
        <Button isPending={pending} onPress={save}>
          {agent || role === "assistant" ? "Save" : `Add ${roleLabel(role)}`}
        </Button>
      </Modal.Footer>
    </>
  );
}

export function AgentDialog({
  canvasId,
  role,
  agent,
  defaultModel,
  isOpen,
  onOpenChange,
}: {
  canvasId: string;
  role: AgentRole;
  agent?: CanvasAgent;
  defaultModel?: string | null;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
}) {
  return (
    <Modal.Backdrop isOpen={isOpen} onOpenChange={onOpenChange}>
      <Modal.Container size="sm">
        <Modal.Dialog>
          {({ close }) => (
            <>
              <Modal.CloseTrigger />
              <Modal.Header>
                <Modal.Heading>
                  {agent || role === "assistant"
                    ? roleLabel(role)
                    : `Add ${roleLabel(role)}`}
                </Modal.Heading>
              </Modal.Header>
              <AgentForm
                canvasId={canvasId}
                role={role}
                agent={agent}
                defaultModel={defaultModel}
                close={close}
              />
            </>
          )}
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
