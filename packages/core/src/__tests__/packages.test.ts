import { expect, it } from "vitest";
import { addNode, createCanvas, updateNode } from "../canvases.js";
import { MIGRATIONS_FOLDER, openDb } from "../index.js";
import {
  assertPackages,
  assertRunSettings,
  isPackage,
  packagesOf,
} from "../packages.js";
import { createProject } from "../projects.js";

it("accepts names, extras and version bounds only", () => {
  for (const ok of [
    "scipy",
    "scikit-learn",
    "ruamel.yaml",
    "scipy>=1.10,<2",
    "scipy ~= 1.10",
    "torch==2.*",
    "networkx[default,extra]>=3",
  ]) {
    expect(isPackage(ok), ok).toBe(true);
  }
  for (const bad of [
    "",
    "-r",
    "--index-url=https://evil.test",
    "git+https://evil.test/x",
    "x @ https://evil.test/x.whl",
    "./local",
    "../x",
    "scipy numpy",
    "scipy,numpy",
    "scipy\n",
    3,
  ]) {
    expect(isPackage(bad), String(bad)).toBe(false);
  }
});

it("allows packages on python and cpp cards only", () => {
  expect(() => assertPackages("python", ["scipy"])).not.toThrow();
  expect(() => assertPackages("lean", [])).not.toThrow();
  expect(() => assertPackages("lean", ["scipy"])).toThrow(
    /Only python and cpp cards/,
  );
  expect(() => assertPackages("python", "scipy")).toThrow(/must be a list/);
  expect(() => assertPackages("python", ["--x"])).toThrow(/not a PyPI/);
  expect(packagesOf({ packages: ["scipy", "--x", 1] })).toEqual(["scipy"]);
});

it("clears the last run when the packages change, and the field when emptied", async () => {
  const db = await openDb(":memory:", MIGRATIONS_FOLDER);
  const project = await createProject(db, { title: "P", statement: "" });
  const canvas = await createCanvas(db, project.id);
  const run = { ok: true };
  const node = await addNode(db, {
    canvasId: canvas.id,
    kind: "python",
    payload: { source: "x", packages: ["scipy"], run },
  });
  const patch = async (fields: Record<string, unknown>) =>
    JSON.parse((await updateNode(db, node.id, fields))!.payload);

  expect(await patch({ title: "T", packages: ["scipy"] })).toHaveProperty(
    "run",
  );
  expect(await patch({ packages: ["scipy>=1.10"] })).not.toHaveProperty("run");
  await patch({ run });
  const cleared = await patch({ packages: [] });
  expect(cleared).not.toHaveProperty("run");
  expect(cleared).not.toHaveProperty("packages");
  await patch({ run });
  expect(await patch({ packages: [] })).toHaveProperty("run");
  await expect(patch({ packages: ["./x"] })).rejects.toThrow(/not a PyPI/);
});

it("takes libraries, not flags, on cpp cards", () => {
  expect(() => assertPackages("cpp", ["flint", "mpfr", "gmp"])).not.toThrow();
  expect(() => assertPackages("cpp", ["-lflint"])).toThrow(/not a library/);
  expect(() => assertPackages("cpp", ["../x"])).toThrow(/not a library/);
  expect(packagesOf({ kind: "cpp", packages: ["flint", "-O3"] })).toEqual([
    "flint",
  ]);
});

it("checks a card's timeout and batch parameters", () => {
  expect(() =>
    assertRunSettings("python", { timeoutMinutes: 90, params: [{ n: 1 }] }),
  ).not.toThrow();
  expect(() => assertRunSettings("python", { timeoutMinutes: 0 })).toThrow(
    /timeoutMinutes/,
  );
  expect(() => assertRunSettings("python", { timeoutMinutes: 241 })).toThrow(
    /at most 240/,
  );
  expect(() => assertRunSettings("lean", { params: [{ n: 1 }] })).toThrow(
    /cannot run as a batch|Only python and cpp/,
  );
  expect(() => assertRunSettings("cpp", { params: [[1]] })).toThrow(
    /must be an object/,
  );
  expect(() => assertRunSettings("python", { params: [{ "a-b": 1 }] })).toThrow(
    /not a parameter name/,
  );
  expect(() =>
    assertRunSettings("python", {
      params: Array.from({ length: 65 }, (_, n) => ({ n })),
    }),
  ).toThrow(/at most 64/);
});

it("keeps one run setting when the other is changed", async () => {
  const db = await openDb(":memory:", MIGRATIONS_FOLDER);
  const project = await createProject(db, { title: "P" });
  const canvas = await createCanvas(db, project.id);
  const node = await addNode(db, {
    canvasId: canvas.id,
    kind: "python",
    payload: { kind: "python", source: "", params: [{ n: 1 }] },
    x: 0,
    y: 0,
    w: 1,
    h: 1,
  });

  const timed = await updateNode(db, node.id, { timeoutMinutes: 30 });
  expect(timed!.payload).toContain('"params"');

  const cleared = await updateNode(db, node.id, { params: [] });
  expect(cleared!.payload).not.toContain('"params"');
  expect(cleared!.payload).toContain('"timeoutMinutes":30');
});
