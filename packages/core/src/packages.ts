export const MAX_PACKAGES = 20;

const REQUIREMENT =
  /^[A-Za-z0-9](?:[\w.-]*[A-Za-z0-9])?(?:\[[\w.-]+(?:\s*,\s*[\w.-]+)*\])?(?:\s*(?:[<>]=?|[=!~]=)\s*[\w.*+!-]+(?:\s*,\s*(?:[<>]=?|[=!~]=)\s*[\w.*+!-]+)*)?$/;

export class PackageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PackageError";
  }
}

const LIBRARY = /^[A-Za-z0-9][\w.+-]{0,99}$/;

export const isPackage = (value: unknown): value is string =>
  typeof value === "string" && value.length <= 200 && REQUIREMENT.test(value);

export const isLibrary = (value: unknown): value is string =>
  typeof value === "string" && LIBRARY.test(value);

export function assertPackages(kind: string, packages: unknown) {
  if (packages === undefined || packages === null) {
    return;
  }
  if (!Array.isArray(packages)) {
    throw new PackageError("packages must be a list of PyPI package names.");
  }
  if (packages.length === 0) {
    return;
  }
  if (kind !== "python" && kind !== "cpp") {
    throw new PackageError(
      `Only python and cpp cards can list packages, not a ${kind} card.`,
    );
  }
  if (packages.length > MAX_PACKAGES) {
    throw new PackageError(`A card can list at most ${MAX_PACKAGES} packages.`);
  }
  if (kind === "cpp") {
    const badLibrary = packages.find((value) => !isLibrary(value));

    if (badLibrary !== undefined) {
      throw new PackageError(
        `"${String(badLibrary)}" is not a library name: give a pkg-config name or the x of -lx, such as flint, mpfr or gmp. Flags and paths are not allowed.`,
      );
    }
    return;
  }
  const bad = packages.find((value) => !isPackage(value));

  if (bad !== undefined) {
    throw new PackageError(
      `"${String(bad)}" is not a PyPI package: use a name with optional version bounds, such as scipy or scipy>=1.10,<2. URLs, paths and flags are not allowed.`,
    );
  }
}

export const packagesOf = (payload: Record<string, unknown>): string[] =>
  Array.isArray(payload.packages)
    ? payload.packages.filter(
        payload.kind === "cpp" ? isLibrary : (value) => isPackage(value),
      )
    : [];

export const MAX_TIMEOUT_MINUTES = 240;
export const MAX_BATCH_PARAMS = 64;
const PARAM_KEY = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const MAX_PARAMS_JSON = 64 * 1024;

export function assertRunSettings(
  kind: string,
  payload: Record<string, unknown> | undefined,
) {
  const timeout = payload?.timeoutMinutes;
  const params = payload?.params;

  if (timeout !== undefined && timeout !== null) {
    if (
      typeof timeout !== "number" ||
      !Number.isFinite(timeout) ||
      timeout <= 0 ||
      timeout > MAX_TIMEOUT_MINUTES
    ) {
      throw new PackageError(
        `timeoutMinutes must be a number of minutes above 0 and at most ${MAX_TIMEOUT_MINUTES}.`,
      );
    }
  }
  if (params === undefined || params === null) {
    return;
  }
  if (!Array.isArray(params)) {
    throw new PackageError("params must be a list of objects.");
  }
  if (params.length === 0) {
    return;
  }
  if (kind !== "python" && kind !== "cpp") {
    throw new PackageError(
      `Only python and cpp cards can run as a batch, not a ${kind} card.`,
    );
  }
  if (params.length > MAX_BATCH_PARAMS) {
    throw new PackageError(
      `A batch can have at most ${MAX_BATCH_PARAMS} parameter sets.`,
    );
  }
  for (const set of params) {
    if (!set || typeof set !== "object" || Array.isArray(set)) {
      throw new PackageError(
        'Each parameter set must be an object, such as {"n": 5}.',
      );
    }
    const bad = Object.keys(set).find((key) => !PARAM_KEY.test(key));

    if (bad !== undefined) {
      throw new PackageError(
        `"${bad}" is not a parameter name: use letters, digits and _, not starting with a digit.`,
      );
    }
  }
  if (JSON.stringify(params).length > MAX_PARAMS_JSON) {
    throw new PackageError("params is too large: keep it under 64 KB.");
  }
}
