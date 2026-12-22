"use client";

import { useState } from "react";
import { motion } from "framer-motion";
import { SlidersHorizontal } from "lucide-react";
import type { GuardStatus } from "@tenor/sdk";
import { GuardBadge } from "./GuardBadge";
import { LtvGauge } from "./LtvGauge";

/**
 * Interactive What-If Guard Simulator demonstrating Tenor's nav-oracle state machine:
 *   - 0h..30h & dev <= 1.50% -> Normal (80% LTV)
 *   - 30h..84h & dev <= 1.50% -> StaleTightened (60% LTV, no false Blend liquidations)
 *   - >84h OR dev > 1.50% -> Paused (0% new borrows; repayments & Auto-Protect open)
 */
export function OracleSimulator({ currentLtvBps }: { currentLtvBps: number }) {
  const [navAgeHours, setNavAgeHours] = useState(14);
  const [devBps, setDevBps] = useState(15); // 0.15%

  const status: GuardStatus =
    navAgeHours > 84 || devBps > 150
      ? "Paused"
      : navAgeHours > 30
        ? "StaleTightened"
        : "Normal";

  const effectiveMaxLtvBps =
    status === "Paused" ? 0 : status === "StaleTightened" ? 6000 : 8000;

  const presets = [
    { label: "Weekday Fresh", age: 6, dev: 10 },
    { label: "Sunday Stale (40h)", age: 40, dev: 20 },
    { label: "Feed Divergence (2.4%)", age: 4, dev: 240 },
    { label: "Holiday Outage (90h)", age: 90, dev: 15 },
  ];

  return (
    <div className="rounded-2xl border border-hairline bg-surface p-6 shadow-card space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
            <SlidersHorizontal className="h-3.5 w-3.5 text-ink" />
            Interactive Guard Simulator (Matches On-Chain Logic)
          </span>
          <h3 className="mt-1 font-serif text-2xl tracking-tight">
            Test Weekend Staleness &amp; Oracle Divergence
          </h3>
        </div>
        <GuardBadge status={status} />
      </div>

      {/* Quick scenario preset buttons */}
      <div className="flex flex-wrap gap-2">
        {presets.map((p) => {
          const active = navAgeHours === p.age && devBps === p.dev;
          return (
            <button
              key={p.label}
              type="button"
              onClick={() => {
                setNavAgeHours(p.age);
                setDevBps(p.dev);
              }}
              className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
                active
                  ? "border-ink bg-ink text-white"
                  : "border-hairline bg-canvas text-muted hover:border-ink/40 hover:text-ink"
              }`}
            >
              {p.label}
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 items-center gap-6 md:grid-cols-12">
        <div className="space-y-5 md:col-span-7">
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-ink">Time Since Last Issuer NAV Publish</span>
              <span className="font-mono font-semibold tabular-nums">
                {navAgeHours}h{" "}
                <span className="text-muted font-normal">
                  (warn 30h · max 84h)
                </span>
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={96}
              value={navAgeHours}
              onChange={(e) => setNavAgeHours(Number(e.target.value))}
              className="tenor-slider w-full"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-ink">External Feed Median Deviation</span>
              <span className="font-mono font-semibold tabular-nums">
                {(devBps / 100).toFixed(2)}%{" "}
                <span className="text-muted font-normal">(pause &gt; 1.50%)</span>
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={300}
              step={5}
              value={devBps}
              onChange={(e) => setDevBps(Number(e.target.value))}
              className="tenor-slider w-full"
            />
          </div>

          <motion.div
            key={status}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            className={`rounded-xl border p-3.5 text-xs leading-relaxed ${
              status === "Paused"
                ? "border-red-200 bg-red-50/80 text-red-900"
                : status === "StaleTightened"
                  ? "border-amber-200 bg-amber-50/80 text-amber-900"
                  : "border-emerald-200 bg-sage-50 text-sage-700"
            }`}
          >
            {status === "Normal" && (
              <>
                <strong>Normal Operation:</strong> New borrows allowed up to{" "}
                <strong>80% LTV</strong>. SEP-40 <span className="font-mono">lastprice()</span>{" "}
                accrues smoothly every 300s.
              </>
            )}
            {status === "StaleTightened" && (
              <>
                <strong>Weekend Stale Guard Active:</strong> New borrows tightened to{" "}
                <strong>60% LTV</strong> (<span className="font-mono">RouterError #4</span> above
                60%). Blend&apos;s SEP-40 liquidation price stays smooth—zero false weekend
                liquidations.
              </>
            )}
            {status === "Paused" && (
              <>
                <strong>Circuit Breaker Tripped:</strong> New borrows halted (
                <span className="font-mono">RouterError #3</span>).{" "}
                <strong>Repay &amp; Auto-Protect stay open 24/7.</strong>
              </>
            )}
          </motion.div>
        </div>

        <div className="flex justify-center md:col-span-5">
          <LtvGauge
            ltvBps={currentLtvBps}
            maxLtvBps={effectiveMaxLtvBps}
            size={215}
          />
        </div>
      </div>
    </div>
  );
}
