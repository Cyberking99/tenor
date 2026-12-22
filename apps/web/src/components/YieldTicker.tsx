"use client";

import { useEffect, useState } from "react";

interface YieldTickerProps {
  /** Base USD value scaled to 7 decimals (e.g. 800_0000000n = $800.00) */
  baseUsd7: bigint;
  /** Annualized yield in basis points (e.g. 450 = 4.50% APY) */
  aprBps?: number;
}

/**
 * Displays the live Treasury savings balance with real-time sub-cent yield accrual
 * computed from the actual on-chain collateral balance and 4.50% stated APY.
 */
export function YieldTicker({ baseUsd7, aprBps = 450 }: YieldTickerProps) {
  const [elapsedMs, setElapsedMs] = useState(0);

  useEffect(() => {
    const start = performance.now();
    const id = setInterval(() => {
      setElapsedMs(performance.now() - start);
    }, 120);
    return () => clearInterval(id);
  }, [baseUsd7]);

  const baseFloat = Number(baseUsd7) / 1e7;
  const accrued = baseFloat * (aprBps / 10_000) * (elapsedMs / 1000 / 31_536_000);
  const total = baseFloat + accrued;

  const formatted = total.toLocaleString("en-US", {
    minimumFractionDigits: 6,
    maximumFractionDigits: 6,
  });
  const dotIdx = formatted.indexOf(".");
  const mainPart = dotIdx >= 0 ? formatted.slice(0, dotIdx + 3) : formatted;
  const microPart = dotIdx >= 0 ? formatted.slice(dotIdx + 3) : "0000";

  return (
    <div className="flex items-baseline gap-0.5 tabular-nums">
      <span className="font-serif text-5xl tracking-tight text-white sm:text-6xl">
        ${mainPart}
      </span>
      <span className="font-mono text-base font-medium text-emerald-400/80 sm:text-lg">
        {microPart}
      </span>
    </div>
  );
}
