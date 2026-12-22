import {
  Button,
  FieldError,
  Form,
  Input,
  Label,
  Modal,
  TextArea,
  TextField,
} from "@heroui/react";
import type { Project } from "shared";
import { useUpdateProject } from "../../api/projects";
import { ErrorNote } from "../common/State";
import { familiarityOf } from "../../lib/familiarity";
import { FamiliarityField } from "./FamiliarityField";

const FORM_ID = "edit-project";

function EditProjectForm({
  close,
  project,
}: {
  close: VoidFunction;
  project: Project;
}) {
  const update = useUpdateProject();

  return (
    <>
      <Modal.Body>
        <Form
          id={FORM_ID}
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);

            update.mutate(
              {
                id: project.id,
                input: {
                  title: String(form.get("title")),
                  statement: String(form.get("statement")),
                  familiarity: familiarityOf(form),
                },
              },
              { onSuccess: close },
            );
          }}
        >
          <TextField name="title" defaultValue={project.title} isRequired>
            <Label>Title</Label>
            <Input placeholder="Cauchy-Davenport in $\mathbb{Z}_5$" />
            <FieldError />
          </TextField>

          <TextField name="statement" defaultValue={project.statement}>
            <Label>Statement</Label>
            <TextArea
              rows={5}
              placeholder="What should be proved or refuted? Markdown and math are supported."
            />
            <FieldError />
          </TextField>

          <FamiliarityField defaultValue={project.familiarity} />
          {update.isError && <ErrorNote error={update.error} />}
        </Form>
      </Modal.Body>

      <Modal.Footer>
        <Button variant="tertiary" slot="close">
          Cancel
        </Button>
        <Button type="submit" form={FORM_ID} isPending={update.isPending}>
          Save
        </Button>
      </Modal.Footer>
    </>
  );
}

export function EditProjectDialog({
  project,
  isOpen,
  onOpenChange,
}: {
  project: Project;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
}) {
  return (
    <Modal.Backdrop isOpen={isOpen} onOpenChange={onOpenChange}>
      <Modal.Container size="lg">
        <Modal.Dialog>
          {({ close }) => (
            <>
              <Modal.CloseTrigger />
              <Modal.Header>
                <Modal.Heading>Edit project</Modal.Heading>
              </Modal.Header>

              <EditProjectForm project={project} close={close} />
            </>
          )}
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
