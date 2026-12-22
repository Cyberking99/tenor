"use client";

import { motion } from "framer-motion";
import { formatBpsPercent, formatHealthFactor } from "@tenor/sdk";

interface LtvGaugeProps {
  ltvBps: number;
  maxLtvBps: number;
  previewLtvBps?: number;
  healthFactorBps?: number;
  dark?: boolean;
  size?: number;
}

/**
 * Animated semicircular SVG Credit Line & LTV Gauge.
 * Displays current LTV, optional borrow preview arc, active nav-oracle guard cap marker,
 * and Blend v2 liquidation threshold (85% c_factor).
 */
export function LtvGauge({
  ltvBps,
  maxLtvBps,
  previewLtvBps,
  healthFactorBps,
  dark = false,
  size = 220,
}: LtvGaugeProps) {
  const cx = 120;
  const cy = 112;
  const r = 88;
  const startAngle = Math.PI;
  const clamp = (v: number) => Math.max(0, Math.min(10_000, v));

  const pct = clamp(ltvBps) / 10_000;
  const previewPct = previewLtvBps !== undefined ? clamp(previewLtvBps) / 10_000 : null;
  const capPct = clamp(maxLtvBps) / 10_000;
  const liqPct = 0.85; // Blend pool c_factor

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
    ? "#EF4444"
    : activeBps >= 5500
      ? "#F59E0B"
      : "#10B981";

  const capInner = markerPoint(capPct, r - 9);
  const capOuter = markerPoint(capPct, r + 9);
  const liqInner = markerPoint(liqPct, r - 6);
  const liqOuter = markerPoint(liqPct, r + 6);

  return (
    <div className="relative flex flex-col items-center">
      <svg
        width={size}
        height={Math.round(size * 0.58)}
        viewBox="0 0 240 138"
        className="overflow-visible"
      >
        {/* Background track */}
        <path
          d={arcPath}
          fill="none"
          stroke={dark ? "rgba(255,255,255,0.10)" : "#E5E3DC"}
          strokeWidth="12"
          strokeLinecap="round"
        />

        {/* Preview ghost arc when simulating a new borrow */}
        {previewPct !== null && previewPct > pct && (
          <motion.path
            d={arcPath}
            fill="none"
            stroke={breached ? "rgba(239,68,68,0.45)" : "rgba(16,185,129,0.35)"}
            strokeWidth="12"
            strokeLinecap="round"
            initial={{ pathLength: pct }}
            animate={{ pathLength: previewPct }}
            transition={{ type: "spring", stiffness: 120, damping: 20 }}
          />
        )}

        {/* Current LTV arc */}
        <motion.path
          d={arcPath}
          fill="none"
          stroke={strokeColor}
          strokeWidth="12"
          strokeLinecap="round"
          initial={{ pathLength: 0 }}
          animate={{ pathLength: pct }}
          transition={{ type: "spring", stiffness: 110, damping: 18 }}
        />

        {/* Active nav-oracle Guard Cap tick */}
        {maxLtvBps > 0 && (
          <motion.line
            x1={capInner.x}
            y1={capInner.y}
            x2={capOuter.x}
            y2={capOuter.y}
            stroke={dark ? "#FFFFFF" : "#111311"}
            strokeWidth="2.5"
            strokeLinecap="round"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
          />
        )}

        {/* Blend 85% liquidation reference tick */}
        <line
          x1={liqInner.x}
          y1={liqInner.y}
          x2={liqOuter.x}
          y2={liqOuter.y}
          stroke={dark ? "rgba(248,113,113,0.75)" : "rgba(185,28,28,0.55)"}
          strokeWidth="2"
          strokeDasharray="2 2"
        />

        {/* Center text */}
        <text
          x={cx}
          y={cy - 28}
          textAnchor="middle"
          className={`font-mono text-[26px] font-semibold tabular-nums ${
            dark ? "fill-white" : "fill-ink"
          }`}
        >
          {formatBpsPercent(activeBps, 1)}
        </text>
        <text
          x={cx}
          y={cy - 8}
          textAnchor="middle"
          className={`text-[10px] font-medium uppercase tracking-[0.14em] ${
            dark ? "fill-white/55" : "fill-muted"
          }`}
        >
          {previewLtvBps !== undefined ? "Projected LTV" : "Current LTV"} · Cap{" "}
          {formatBpsPercent(maxLtvBps, 0)}
        </text>
      </svg>

      {healthFactorBps !== undefined && (
        <div
          className={`-mt-2 inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-mono tabular-nums ${
            dark
              ? "border-white/15 bg-white/5 text-white/85"
              : "border-hairline bg-canvas text-ink"
          }`}
        >
          <span className={dark ? "text-white/50" : "text-muted"}>Health</span>
          <span className="font-semibold">{formatHealthFactor(healthFactorBps)}</span>
        </div>
      )}
    </div>
  );
}
