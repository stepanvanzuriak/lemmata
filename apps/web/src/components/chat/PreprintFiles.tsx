import { Button } from "@heroui/react";
import { ArrowDownToLine } from "@gravity-ui/icons";
import { useDownloadPreprint, type PreprintFormat } from "../../api/preprints";

const FORMATS: [PreprintFormat, string][] = [
  ["tex", "LaTeX"],
  ["html", "HTML"],
];

/** Downloads for a finished `/export` run. */
export function PreprintFiles({
  canvasId,
  id,
}: {
  canvasId: string;
  id: string;
}) {
  const download = useDownloadPreprint(canvasId, id);

  return (
    <div
      role="group"
      aria-label="Preprint"
      className="flex flex-wrap items-center gap-1.5"
    >
      {FORMATS.map(([format, name]) => (
        <Button
          key={format}
          size="sm"
          variant="secondary"
          isPending={download.isPending && download.variables === format}
          onPress={() => download.mutate(format)}
        >
          <ArrowDownToLine width={14} height={14} aria-hidden="true" />
          {name}
        </Button>
      ))}
      {download.error && (
        <span role="alert" className="text-xs text-lm-danger">
          {download.error.message}
        </span>
      )}
    </div>
  );
}
