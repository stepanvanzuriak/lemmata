import { useState } from "react";
import {
  Button,
  Form,
  Input,
  Label,
  Modal,
  TextField,
  FieldError,
} from "@heroui/react";
import { detectSource, type CanvasNode } from "shared";
import { useAddPaper, useAddRepository } from "../../api/canvases";
import { ErrorNote } from "../common/State";

const FORM_ID = "add-paper";

function describeSource(found: NonNullable<ReturnType<typeof detectSource>>) {
  if (found.type === "repository") {
    return `GitHub repository ${found.owner}/${found.repo}, pinned to ${found.ref ?? "its default branch"}'s current commit. Its code is indexed for agents to read, never run.`;
  }
  if (found.provider === "arxiv") {
    return `arXiv paper ${found.arxivId}`;
  }
  if (found.provider === "hexagon") {
    return `Hexagon paper ${found.hexagonId}, not peer reviewed`;
  }
  if (found.provider === "github") {
    return `${found.format === "pdf" ? "PDF" : "LaTeX"} file on GitHub, pinned to its current commit`;
  }
  return `Paper from ${new URL(found.url).hostname}; the link must be the PDF or LaTeX file itself`;
}

function PaperForm({
  canvasId,
  connectFrom,
  onAdded,
  close,
}: {
  canvasId: string;
  connectFrom?: string;
  onAdded: (node: CanvasNode) => void;
  close: VoidFunction;
}) {
  const paper = useAddPaper(canvasId);
  const repository = useAddRepository(canvasId);
  const [invalid, setInvalid] = useState(false);
  const [value, setValue] = useState("");
  const found = detectSource(value);
  const isRepository = found?.type === "repository";
  const add = isRepository ? repository : paper;
  const done = {
    onSuccess: (node: CanvasNode) => {
      onAdded(node);
      close();
    },
  };

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const raw = String(new FormData(event.currentTarget).get("paper")).trim();
    const source = detectSource(raw);

    setInvalid(!source);
    if (!source) {
      return;
    }
    if (source.type === "repository") {
      repository.mutate({ url: raw, connectFrom }, done);
    } else {
      paper.mutate({ id: raw, connectFrom }, done);
    }
  };

  return (
    <>
      <Modal.Body>
        <Form id={FORM_ID} className="flex flex-col gap-3" onSubmit={submit}>
          <TextField
            name="paper"
            isRequired
            autoFocus
            isInvalid={invalid}
            value={value}
            onChange={(next) => {
              setValue(next);
              setInvalid(false);
            }}
          >
            <Label>arXiv id or link</Label>
            <Input placeholder="1107.0327, a PDF or LaTeX link, or github.com/owner/repo" />
            <FieldError>
              Use an arXiv id such as 1107.0327, or a link to a PDF, a LaTeX
              file or a GitHub repository.
            </FieldError>
          </TextField>
          {found && (
            <span className="text-xs text-lm-muted">
              {describeSource(found)}
            </span>
          )}
          {add.isError && <ErrorNote error={add.error} />}
        </Form>
      </Modal.Body>
      <Modal.Footer>
        <Button variant="tertiary" slot="close">
          Cancel
        </Button>
        <Button type="submit" form={FORM_ID} isPending={add.isPending}>
          {isRepository ? "Add repository" : "Add paper"}
        </Button>
      </Modal.Footer>
    </>
  );
}

export function AddPaperDialog({
  canvasId,
  connectFrom,
  isOpen,
  onOpenChange,
  onAdded,
}: {
  canvasId: string;
  connectFrom?: string;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  onAdded: (node: CanvasNode) => void;
}) {
  return (
    <Modal.Backdrop isOpen={isOpen} onOpenChange={onOpenChange}>
      <Modal.Container size="md">
        <Modal.Dialog>
          {({ close }) => (
            <>
              <Modal.CloseTrigger />
              <Modal.Header>
                <Modal.Heading>Add paper or repository</Modal.Heading>
              </Modal.Header>
              <PaperForm
                canvasId={canvasId}
                connectFrom={connectFrom}
                onAdded={onAdded}
                close={close}
              />
            </>
          )}
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
