export function formatUnits(value: bigint, decimals: number, maxFractionDigits = 2): string {
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const base = 10n ** BigInt(decimals);
  const whole = abs / base;
  const frac = abs % base;
  const wholeStr = whole.toLocaleString("en-US");
  if (maxFractionDigits === 0) {
    return `${negative ? "-" : ""}${wholeStr}`;
  }
  const fracPadded = frac.toString().padStart(decimals, "0").slice(0, maxFractionDigits);
  return `${negative ? "-" : ""}${wholeStr}.${fracPadded}`;
}

export function formatUsdFromToken(value: bigint, decimals = 7): string {
  return `$${formatUnits(value, decimals, 2)}`;
}

export function formatNavPrice(value: bigint, decimals = 14, digits = 6): string {
  return `$${formatUnits(value, decimals, digits)}`;
}

export function formatBpsPercent(bps: number, digits = 1): string {
  return `${(bps / 100).toFixed(digits)}%`;
}

export function formatHealthFactor(hfBps: number): string {
  if (hfBps >= 0xffff_ffff || hfBps > 999_900) return "∞";
  return `${(hfBps / 10_000).toFixed(2)}x`;
}

export function formatAge(seconds: number | bigint): string {
  const s = Number(seconds);
  if (s < 60) return `${s}s ago`;
  const mins = Math.floor(s / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hours < 48) return `${hours}h ${remMins}m ago`;
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return `${days}d ${remHours}h ago`;
}
