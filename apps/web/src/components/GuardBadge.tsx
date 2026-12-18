import type { GuardStatus } from "@tenor/sdk";
import { AlertTriangle, CheckCircle2, PauseCircle } from "lucide-react";

export function GuardBadge({ status }: { status: GuardStatus | undefined }) {
  if (status === "Paused") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-medium text-red-700">
        <PauseCircle className="h-3.5 w-3.5" />
        Borrows Paused
      </span>
    );
  }
  if (status === "StaleTightened") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800">
        <AlertTriangle className="h-3.5 w-3.5" />
        Stale · LTV Tightened
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800">
      <CheckCircle2 className="h-3.5 w-3.5" />
      Oracle Normal
    </span>
  );
}
