const UNITS = [
  ["d", 86_400],
  ["h", 3600],
  ["min", 60],
  ["s", 1],
] as const;

export function formatDuration(ms: number): string {
  const tenths = (Math.max(0, ms) / 1000).toFixed(1);

  if (Number(tenths) < 60) {
    return `${tenths} s`;
  }

  let total = Math.round(ms / 1000);
  if (total >= 3600) {
    const step = total >= 86_400 ? 3600 : 60;
    total = Math.round(total / step) * step;
  }
  const first = UNITS.findIndex(([, size]) => total >= size);
  const [unit, size] = UNITS[first]!;
  const [nextUnit, nextSize] = UNITS[first + 1]!;
  const rest = Math.floor((total % size) / nextSize);

  return `${Math.floor(total / size)} ${unit}${rest ? ` ${rest} ${nextUnit}` : ""}`;
}

export const readableBadge = (badge: string) =>
  badge.replace(/(?<=· )\d+\.\d s\b/g, (match) =>
    formatDuration(parseFloat(match) * 1000),
  );
