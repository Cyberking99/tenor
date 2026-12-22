"use client";

import { useMemo, useState } from "react";
import { motion } from "framer-motion";

interface YieldSparklineProps {
  principalUsd: number;
  aprBps?: number;
}

type Horizon = "30D" | "90D" | "1Y";

const HORIZON_DAYS: Record<Horizon, number> = {
  "30D": 30,
  "90D": 90,
  "1Y": 365,
};

/**
 * Interactive Treasury yield trajectory chart comparing Tenor 4.50% T-Bill accrual
 * against 0% idle USDC across 30D / 90D / 1Y horizons.
 */
export function YieldSparkline({ principalUsd, aprBps = 450 }: YieldSparklineProps) {
  const [horizon, setHorizon] = useState<Horizon>("1Y");
  const days = HORIZON_DAYS[horizon];
  const base = Math.max(principalUsd, 100);
  const apr = aprBps / 10_000;

  const { linePath, areaPath, gainUsd, endUsd } = useMemo(() => {
    const w = 520;
    const h = 76;
    const padX = 6;
    const padY = 10;
    const steps = 28;
    const endVal = base * Math.pow(1 + apr / 365, days);
    const gain = endVal - base;
    const maxSpan = Math.max(gain, 0.01);

    const pts: Array<[number, number]> = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const val = base * Math.pow(1 + apr / 365, days * t);
      const x = padX + t * (w - padX * 2);
      const normY = (val - base) / maxSpan;
      const y = h - padY - normY * (h - padY * 2);
      pts.push([Number(x.toFixed(1)), Number(y.toFixed(1))]);
    }

    const dLine = pts
      .map(([x, y], idx) => `${idx === 0 ? "M" : "L"} ${x} ${y}`)
      .join(" ");
    const dArea = `${dLine} L ${w - padX} ${h} L ${padX} ${h} Z`;

    return { linePath: dLine, areaPath: dArea, gainUsd: gain, endUsd: endVal };
  }, [base, apr, days]);

  return (
    <div className="rounded-xl border border-hairline bg-elevated/70 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="text-[11px] font-medium uppercase tracking-wider text-muted">
            Projected Treasury Yield vs Idle USDC
          </span>
          <div className="mt-0.5 flex items-baseline gap-2 tabular-nums">
            <span className="font-mono text-sm font-semibold text-emerald-300">
              +${gainUsd.toFixed(2)}
            </span>
            <span className="font-mono text-xs text-muted">
              → ${endUsd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} in {horizon}
            </span>
          </div>
        </div>

        <div className="inline-flex rounded-full border border-hairline bg-base p-0.5">
          {(["30D", "90D", "1Y"] as const).map((hKey) => (
            <button
              key={hKey}
              type="button"
              onClick={() => setHorizon(hKey)}
              className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors duration-100 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                horizon === hKey
                  ? "bg-elevated text-ink"
                  : "text-muted hover:text-ink"
              }`}
            >
              {hKey}
            </button>
          ))}
        </div>
      </div>

      <svg
        viewBox="0 0 520 76"
        className="h-[74px] w-full overflow-visible"
        role="img"
        aria-label={`Projected Treasury yield of plus ${gainUsd.toFixed(2)} dollars over ${horizon}`}
      >
        <defs>
          <linearGradient id="yieldFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#10B981" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#10B981" stopOpacity="0.0" />
          </linearGradient>
        </defs>

        {/* Idle 0% USDC baseline */}
        <line
          x1="6"
          y1="66"
          x2="514"
          y2="66"
          stroke="rgba(255,255,255,0.12)"
          strokeDasharray="3 4"
          strokeWidth="1"
        />

        <motion.path
          key={`area-${horizon}`}
          d={areaPath}
          fill="url(#yieldFill)"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.3, ease: "easeOut" }}
        />

        <motion.path
          key={`line-${horizon}`}
          d={linePath}
          fill="none"
          stroke="#10B981"
          strokeWidth="2"
          strokeLinecap="round"
          initial={{ pathLength: 0 }}
          animate={{ pathLength: 1 }}
          transition={{ duration: 0.6, ease: [0, 0, 0.2, 1] }}
        />

        {/* End point dot */}
        <circle cx="514" cy="10" r="3.5" fill="#34D399" />
      </svg>
    </div>
  );
}
