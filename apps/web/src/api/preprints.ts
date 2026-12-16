import { useMutation, useQuery } from "@tanstack/react-query";
import { api } from "./http";

export type PreprintFormat = "tex" | "html";

export const preprintsKey = (canvasId: string) =>
  ["canvas", canvasId, "preprints"] as const;

export function usePreprints(canvasId: string) {
  return useQuery({
    queryKey: preprintsKey(canvasId),
    queryFn: async () =>
      (await api.get<string[]>(`/canvases/${canvasId}/preprints`)).data,
  });
}

export function useDownloadPreprint(canvasId: string, id: string) {
  return useMutation({
    mutationFn: async (format: PreprintFormat) => {
      const { data } = await api.get<Blob>(
        `/canvases/${canvasId}/preprints/${id}/${format}`,
        { responseType: "blob" },
      );
      const url = URL.createObjectURL(data);
      const link = Object.assign(document.createElement("a"), {
        href: url,
        download: `preprint.${data.type === "application/zip" ? "zip" : format}`,
      });

      link.click();
      URL.revokeObjectURL(url);
    },
  });
}
