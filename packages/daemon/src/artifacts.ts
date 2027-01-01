import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { ArtifactRef, RunArtifacts } from "shared";
import { sourceHash, writeAtomic, type ProjectPaths } from "./projectFiles.js";

export type ArtifactManifest = {
  name: string;
  hash: string;
  file: string;
  format?: "pickle" | "json" | "raw";
  dtype?: string;
  shape?: number[];
  language?: "python" | "cpp";
  bytes: number;
  producer: string;
  sourceHash: string;
  params?: Record<string, unknown>;
  inputs: ArtifactRef[];
  note?: string | null;
  createdAt: string;
  verified: { by: string; hash: string; at: string } | null;
  producerFailed?: boolean;
};

export type ArtifactState = "verified" | "unverified" | "stale";

export type ArtifactStatus = ArtifactManifest & {
  state: ArtifactState;
  reasons: string[];
};

type CardLookup = (id: string) => { source: string; label: string } | null;

const NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/;

async function readManifest(
  paths: ProjectPaths,
  name: string,
): Promise<ArtifactManifest | null> {
  if (!NAME.test(name)) {
    return null;
  }
  try {
    const manifest = JSON.parse(
      await readFile(join(paths.artifacts, `${name}.json`), "utf8"),
    ) as ArtifactManifest;
    return manifest?.name === name && typeof manifest.hash === "string"
      ? manifest
      : null;
  } catch {
    return null;
  }
}

export async function readManifests(paths: ProjectPaths) {
  const files = await readdir(paths.artifacts).catch(() => [] as string[]);
  const manifests = await Promise.all(
    files
      .filter((file) => file.endsWith(".json"))
      .map((file) => readManifest(paths, file.slice(0, -5))),
  );
  return manifests.filter((m): m is ArtifactManifest => m !== null);
}

export function artifactStatus(
  manifest: ArtifactManifest,
  byName: Map<string, ArtifactManifest>,
  card: CardLookup,
): ArtifactStatus {
  const reasons: string[] = [];
  const producer = card(manifest.producer);

  if (!producer) {
    reasons.push(
      manifest.producer === "scratch"
        ? "saved by a scratch check, not a card"
        : "the card that saved it no longer exists",
    );
  } else if (sourceHash(producer.source) !== manifest.sourceHash) {
    reasons.push(`${producer.label} changed since it saved this`);
  }
  if (manifest.producerFailed) {
    reasons.push("the run that saved it did not pass");
  }
  for (const input of manifest.inputs ?? []) {
    const current = byName.get(input.name);

    if (!current) {
      reasons.push(`input ${input.name} no longer exists`);
    } else if (current.hash !== input.hash) {
      reasons.push(`input ${input.name} changed since`);
    }
  }

  const verified =
    manifest.verified?.hash === manifest.hash &&
    card(manifest.verified.by) !== null;
  const freshState = verified ? "verified" : "unverified";

  return {
    ...manifest,
    state: reasons.length > 0 ? "stale" : freshState,
    reasons,
  };
}

export async function listArtifacts(paths: ProjectPaths, card: CardLookup) {
  const manifests = await readManifests(paths);
  const byName = new Map(manifests.map((m) => [m.name, m]));

  return manifests
    .map((m) => artifactStatus(m, byName, card))
    .sort((a, b) => a.name.localeCompare(b.name));
}

type RunReport = {
  saved?: ArtifactRef[];
  loaded?: ArtifactRef[];
  verified?: ArtifactRef[];
  checkpoint?: { resumed: boolean; saved: number };
};

export async function readRunReport(outDir: string): Promise<RunReport> {
  try {
    return JSON.parse(
      await readFile(join(outDir, "lemmata-run.json"), "utf8"),
    ) as RunReport;
  } catch {
    return {};
  }
}

export async function applyRunReport(
  paths: ProjectPaths,
  cardId: string | null,
  ok: boolean,
  report: RunReport,
): Promise<RunArtifacts | undefined> {
  const saved = report.saved ?? [];
  const loaded = report.loaded ?? [];
  const asked = report.verified ?? [];

  if (saved.length + loaded.length + asked.length === 0) {
    return undefined;
  }

  const notes: string[] = [];
  const verified: ArtifactRef[] = [];
  const write = (manifest: ArtifactManifest) =>
    writeAtomic(
      join(paths.artifacts, `${manifest.name}.json`),
      JSON.stringify(manifest, null, 2),
    );

  if (!ok) {
    for (const ref of saved) {
      const manifest = await readManifest(paths, ref.name);
      if (manifest?.hash === ref.hash) {
        await write({ ...manifest, producerFailed: true });
      }
    }
  }

  for (const ref of asked) {
    const manifest = await readManifest(paths, ref.name);

    if (!ok) {
      notes.push(`${ref.name} not verified: the run did not pass`);
    } else if (!cardId) {
      notes.push(`${ref.name} not verified: a scratch check cannot verify`);
    } else if (!manifest || manifest.hash !== ref.hash) {
      notes.push(`${ref.name} not verified: it changed during the run`);
    } else if (manifest.producer === cardId) {
      notes.push(
        `${ref.name} not verified: the card that saved it cannot verify it; check it from another card`,
      );
    } else {
      await write({
        ...manifest,
        verified: { by: cardId, hash: ref.hash, at: new Date().toISOString() },
      });
      verified.push(ref);
    }
  }

  return { saved, loaded, verified, ...(notes.length ? { notes } : {}) };
}

export function describeArtifacts(list: ArtifactStatus[], root: string) {
  if (list.length === 0) {
    return `No artifacts in ${join(root, "artifacts")} yet. In a python card, lemmata.save(name, obj) saves one and lemmata.load(name) loads it; in a C++ card, lemmata::save and lemmata::load from lemmata.hpp. Save with format="json" or "raw" to share between python and C++.`;
  }
  return list
    .map((a) => {
      const size =
        a.bytes >= 2 ** 20
          ? `${(a.bytes / 2 ** 20).toFixed(1)} MB`
          : `${Math.max(1, Math.round(a.bytes / 1024))} KB`;
      const lines = [
        `${a.name} · ${a.state} · ${a.format ?? "pickle"}${a.dtype ? ` ${a.dtype}[${(a.shape ?? []).join("×")}]` : ""} · ${size} · sha256 ${a.hash.slice(0, 12)} · saved by [${a.producer}] ${a.createdAt.slice(0, 16).replace("T", " ")}`,
      ];
      if (a.inputs?.length) {
        lines.push(`  built from: ${a.inputs.map((i) => i.name).join(", ")}`);
      }
      if (a.verified && a.state === "verified") {
        lines.push(`  verified by [${a.verified.by}]`);
      }
      if (a.note) {
        lines.push(`  note: ${a.note}`);
      }
      for (const reason of a.reasons) {
        lines.push(`  stale: ${reason}`);
      }
      return lines.join("\n");
    })
    .join("\n");
}
