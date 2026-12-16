export const MAX_PACKAGES = 20;

const REQUIREMENT =
  /^[A-Za-z0-9](?:[\w.-]*[A-Za-z0-9])?(?:\[[\w.-]+(?:\s*,\s*[\w.-]+)*\])?(?:\s*(?:[<>]=?|[=!~]=)\s*[\w.*+!-]+(?:\s*,\s*(?:[<>]=?|[=!~]=)\s*[\w.*+!-]+)*)?$/;

export class PackageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PackageError";
  }
}

export const isPackage = (value: unknown): value is string =>
  typeof value === "string" && value.length <= 200 && REQUIREMENT.test(value);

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
  if (kind !== "python") {
    throw new PackageError(
      `Only python cards can list packages, not a ${kind} card.`,
    );
  }
  if (packages.length > MAX_PACKAGES) {
    throw new PackageError(`A card can list at most ${MAX_PACKAGES} packages.`);
  }
  const bad = packages.find((value) => !isPackage(value));

  if (bad !== undefined) {
    throw new PackageError(
      `"${String(bad)}" is not a PyPI package: use a name with optional version bounds, such as scipy or scipy>=1.10,<2. URLs, paths and flags are not allowed.`,
    );
  }
}

export const packagesOf = (payload: Record<string, unknown>): string[] =>
  Array.isArray(payload.packages) ? payload.packages.filter(isPackage) : [];
