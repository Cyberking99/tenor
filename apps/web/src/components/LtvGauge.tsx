"use client";

import { motion } from "framer-motion";
import { formatBpsPercent, formatHealthFactor } from "@tenor/sdk";

interface LtvGaugeProps {
  ltvBps: number;
  maxLtvBps: number;
  previewLtvBps?: number;
  healthFactorBps?: number;
  size?: number;
}

/**
 * High-contrast semicircular SVG Credit Line & LTV Gauge.
 * Displays current LTV, optional borrow preview arc, active nav-oracle cap marker,
 * and Blend v2 liquidation threshold (85% c_factor).
 */
export function LtvGauge({
  ltvBps,
  maxLtvBps,
  previewLtvBps,
  healthFactorBps,
  size = 236,
}: LtvGaugeProps) {
  const cx = 120;
  const cy = 114;
  const r = 88;
  const startAngle = Math.PI;
  const clamp = (v: number) => Math.max(0, Math.min(10_000, v));

  const pct = clamp(ltvBps) / 10_000;
  const previewPct = previewLtvBps !== undefined ? clamp(previewLtvBps) / 10_000 : null;
  const capPct = clamp(maxLtvBps) / 10_000;
  const liqPct = 0.85;

  const arcPath = `M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`;

  const markerPoint = (ratio: number, radius: number) => {
    const angle = startAngle - ratio * Math.PI;
    return {
      x: cx + radius * Math.cos(angle),
      y: cy - radius * Math.sin(angle),
    };
  };

  const activeBps = previewLtvBps ?? ltvBps;
  const breached = maxLtvBps === 0 || activeBps > maxLtvBps;
  const strokeColor = breached
    ? "#F87171"
    : activeBps >= 5500
      ? "#FBBF24"
      : "#10B981";

  const capInner = markerPoint(capPct, r - 10);
  const capOuter = markerPoint(capPct, r + 10);
  const liqInner = markerPoint(liqPct, r - 7);
  const liqOuter = markerPoint(liqPct, r + 7);

  return (
    <div className="relative flex flex-col items-center">
      <svg
        width={size}
        height={Math.round(size * 0.58)}
        viewBox="0 0 240 138"
        className="overflow-visible"
        role="img"
        aria-label={`LTV ${formatBpsPercent(activeBps, 1)} of ${formatBpsPercent(maxLtvBps, 0)} active guard cap`}
      >
        <defs>
          <filter id="arcGlow" x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation="3" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Track */}
        <path
          d={arcPath}
          fill="none"
          stroke="rgba(255,255,255,0.09)"
          strokeWidth="12"
          strokeLinecap="round"
        />

        {/* Preview ghost arc */}
        {previewPct !== null && previewPct > pct && (
          <motion.path
            d={arcPath}
            fill="none"
            stroke={breached ? "rgba(248,113,113,0.40)" : "rgba(16,185,129,0.35)"}
            strokeWidth="12"
            strokeLinecap="round"
            initial={{ pathLength: pct }}
            animate={{ pathLength: previewPct }}
            transition={{ type: "spring", stiffness: 140, damping: 22 }}
          />
        )}

        {/* Active LTV arc */}
        <motion.path
          d={arcPath}
          fill="none"
          stroke={strokeColor}
          strokeWidth="12"
          strokeLinecap="round"
          filter="url(#arcGlow)"
          initial={{ pathLength: 0 }}
          animate={{ pathLength: pct }}
          transition={{ duration: 0.65, ease: [0, 0, 0.2, 1] }}
        />

        {/* Guard cap tick */}
        {maxLtvBps > 0 && (
          <line
            x1={capInner.x}
            y1={capInner.y}
            x2={capOuter.x}
            y2={capOuter.y}
            stroke="#F2F3F0"
            strokeWidth="2.5"
            strokeLinecap="round"
          />
        )}

        {/* Blend 85% liquidation marker */}
        <line
          x1={liqInner.x}
          y1={liqInner.y}
          x2={liqOuter.x}
          y2={liqOuter.y}
          stroke="rgba(248,113,113,0.75)"
          strokeWidth="2"
          strokeDasharray="2 2"
        />

        {/* Center figure */}
        <text
          x={cx}
          y={cy - 28}
          textAnchor="middle"
          fill="#F2F3F0"
          className="font-mono text-[28px] font-semibold tabular-nums"
        >
          {formatBpsPercent(activeBps, 1)}
        </text>
        <text
          x={cx}
          y={cy - 8}
          textAnchor="middle"
          fill="#9AA09B"
          className="text-[10px] font-medium uppercase tracking-[0.14em]"
        >
          {previewLtvBps !== undefined ? "Projected LTV" : "Current LTV"} · Cap{" "}
          {formatBpsPercent(maxLtvBps, 0)}
        </text>
      </svg>

      {healthFactorBps !== undefined && (
        <div className="-mt-1 inline-flex items-center gap-2 rounded-full border border-hairline bg-elevated px-3 py-1 text-xs font-mono tabular-nums">
          <span className="text-muted">Health</span>
          <span className="font-semibold text-emerald-300">
            {formatHealthFactor(healthFactorBps)}
          </span>
        </div>
      )}
    </div>
  );
}
