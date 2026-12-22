"use client";

import { useState } from "react";
import { motion } from "framer-motion";
import { SlidersHorizontal } from "lucide-react";
import type { GuardStatus } from "@tenor/sdk";
import { GuardBadge } from "./GuardBadge";
import { LtvGauge } from "./LtvGauge";

export function OracleSimulator({ currentLtvBps }: { currentLtvBps: number }) {
  const [navAgeHours, setNavAgeHours] = useState(14);
  const [devBps, setDevBps] = useState(15);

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
    <div className="card-specular rounded-2xl border border-hairline bg-surface p-6 space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <span className="inline-flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-muted">
            <SlidersHorizontal className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
            Interactive Guard Simulator
          </span>
          <h3 className="mt-1 font-serif text-3xl tracking-tight text-ink">
            Simulate Weekend Staleness &amp; Oracle Divergence
          </h3>
        </div>
        <GuardBadge status={status} />
      </div>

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
              className={`min-h-[36px] whitespace-nowrap rounded-full border px-3.5 text-xs font-medium transition-colors duration-100 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                active
                  ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-200"
                  : "border-hairline bg-base text-muted hover:border-hairline-strong hover:text-ink"
              }`}
            >
              {p.label}
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 items-center gap-8 md:grid-cols-12">
        <div className="space-y-5 md:col-span-7">
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <label htmlFor="sim-nav-age" className="font-medium text-ink">
                Time since last issuer NAV publish
              </label>
              <span className="font-mono font-semibold tabular-nums text-ink">
                {navAgeHours}h{" "}
                <span className="font-normal text-muted">(warn 30h · max 84h)</span>
              </span>
            </div>
            <input
              id="sim-nav-age"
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
              <label htmlFor="sim-dev-bps" className="font-medium text-ink">
                External feed median deviation
              </label>
              <span className="font-mono font-semibold tabular-nums text-ink">
                {(devBps / 100).toFixed(2)}%{" "}
                <span className="font-normal text-muted">(pause &gt; 1.50%)</span>
              </span>
            </div>
            <input
              id="sim-dev-bps"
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
            transition={{ duration: 0.15, ease: [0, 0, 0.2, 1] }}
            className={`rounded-xl border p-4 text-xs leading-relaxed ${
              status === "Paused"
                ? "border-red-500/30 bg-red-500/10 text-red-200"
                : status === "StaleTightened"
                  ? "border-amber-500/30 bg-amber-500/10 text-amber-200"
                  : "border-emerald-500/25 bg-emerald-500/10 text-emerald-200"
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
                60%). Blend&apos;s liquidation oracle stays smooth—zero false weekend liquidations.
              </>
            )}
            {status === "Paused" && (
              <>
                <strong>Circuit Breaker Tripped:</strong> New borrows halted (
                <span className="font-mono">RouterError #3</span>).{" "}
                <strong>Repay and Auto-Protect stay open 24/7.</strong>
              </>
            )}
          </motion.div>
        </div>

        <div className="flex justify-center rounded-xl border border-hairline bg-base p-5 md:col-span-5">
          <LtvGauge ltvBps={currentLtvBps} maxLtvBps={effectiveMaxLtvBps} size={220} />
        </div>
      </div>
    </div>
  );
}
