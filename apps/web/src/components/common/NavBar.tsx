import type { Ref } from "react";
import { useMatch } from "react-router";
import { paths } from "../../lib/paths";

export function NavBar({ slotRef }: { slotRef: Ref<HTMLDivElement> }) {
  const isCanvasPage = useMatch(`${paths.canvas}/*`) !== null;

  if (!isCanvasPage) {
    return null;
  }

  return (
    <div className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-8 bg-lm-surface border-b border-lm-line">
      <div ref={slotRef} className="flex items-center" />
    </div>
  );
}
