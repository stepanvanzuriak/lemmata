import { expect, it } from "vitest";
import { addNode, createCanvas, updateNode } from "../canvases.js";
import { MIGRATIONS_FOLDER, openDb } from "../index.js";
import { assertPackages, isPackage, packagesOf } from "../packages.js";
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

it("allows packages on python cards only", () => {
  expect(() => assertPackages("python", ["scipy"])).not.toThrow();
  expect(() => assertPackages("lean", [])).not.toThrow();
  expect(() => assertPackages("lean", ["scipy"])).toThrow(/Only python cards/);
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
