"use client";

import type { GuardStatus } from "@tenor/sdk";

export function GuardBadge({
  status,
  dark = false,
}: {
  status: GuardStatus | undefined;
  dark?: boolean;
}) {
  if (status === "Paused") {
    return (
      <span
        className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium tracking-tight ${
          dark
            ? "border-red-400/30 bg-red-500/15 text-red-200"
            : "border-red-200/80 bg-red-50/90 text-red-700"
        }`}
      >
        <span className="relative flex h-2 w-2">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-400 opacity-75" />
          <span className="relative inline-flex h-2 w-2 rounded-full bg-red-500" />
        </span>
        Borrows Paused
      </span>
    );
  }
  if (status === "StaleTightened") {
    return (
      <span
        className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium tracking-tight ${
          dark
            ? "border-amber-400/30 bg-amber-500/15 text-amber-200"
            : "border-amber-200/90 bg-amber-50/90 text-amber-800"
        }`}
      >
        <span className="relative flex h-2 w-2">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-400 opacity-75" />
          <span className="relative inline-flex h-2 w-2 rounded-full bg-amber-500" />
        </span>
        Stale · 60% Cap
      </span>
    );
  }
  return (
    <span
      className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium tracking-tight ${
        dark
          ? "border-emerald-400/25 bg-emerald-500/15 text-emerald-200"
          : "border-emerald-200/80 bg-sage-50 text-sage-700"
      }`}
    >
      <span className="relative flex h-2 w-2">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
        <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
      </span>
      Oracle Normal
    </span>
  );
}
