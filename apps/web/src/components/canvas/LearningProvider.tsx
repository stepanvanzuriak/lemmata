import type { ReactNode } from "react";
import { useCanvas } from "../../api/canvases";
import { useGetAllProjects } from "../../api/projects";
import { LearningContext } from "../../lib/learning";

export function LearningProvider({
  canvasId,
  children,
}: {
  canvasId: string;
  children: ReactNode;
}) {
  const canvas = useCanvas(canvasId);
  const projects = useGetAllProjects();
  const learning =
    projects.data?.find(({ id }) => id === canvas.data?.canvas.projectId)
      ?.mode === "learning";

  return <LearningContext value={learning}>{children}</LearningContext>;
}
