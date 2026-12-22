"use client";

import { useEffect, useState } from "react";

interface YieldTickerProps {
  baseUsd7: bigint;
  aprBps?: number;
}

/**
 * Live Treasury savings readout with sub-cent continuous accrual
 * computed from the real on-chain Blend collateral value and stated 4.50% APY.
 */
export function YieldTicker({ baseUsd7, aprBps = 450 }: YieldTickerProps) {
  const [elapsedMs, setElapsedMs] = useState(0);

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (media.matches) return;
    const start = performance.now();
    const id = setInterval(() => {
      setElapsedMs(performance.now() - start);
    }, 150);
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
    <div className="flex items-baseline gap-1 tabular-nums">
      <span className="font-serif text-5xl tracking-tight text-ink sm:text-6xl">
        ${mainPart}
      </span>
      <span className="font-mono text-base font-medium text-emerald-400/90 sm:text-lg">
        {microPart}
      </span>
    </div>
  );
}
