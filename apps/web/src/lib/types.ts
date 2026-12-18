import type { GuardStatus, TenorManifest } from "@tenor/sdk";

export interface SerializedGuardReport {
  status: GuardStatus;
  accrued_price: string;
  external_median: string | null;
  fresh_sources: number;
  total_sources: number;
  deviation_bps: number;
  effective_max_ltv_bps: number;
  nav_age_secs: string;
}

export interface SerializedPositionSummary {
  collateral_shares: string;
  collateral_usd: string;
  debt_usdc: string;
  debt_usd: string;
  current_ltv_bps: number;
  health_factor_bps: number;
  effective_max_ltv_bps: number;
  max_additional_borrow_usdc: string;
  guard_status: GuardStatus;
}

export interface SerializedMainnetReading {
  symbol: string;
  provider: string;
  price: string;
  decimals: number;
  timestamp: string;
  ageSecs: number;
}

export interface ScenarioEntry {
  status: string;
  txHash?: string | null;
  url?: string;
  detail?: string;
}

export interface TenorStatePayload {
  fetchedAt: string;
  account: string;
  manifest: TenorManifest;
  usdcBalance: string | null;
  rwaBalance: string | null;
  isAllowedHolder: boolean | null;
  compliance: {
    allowlist_enabled: boolean;
    clawback_enabled: boolean;
    issuer_name: string;
  } | null;
  guardReport: SerializedGuardReport | null;
  position: SerializedPositionSummary | null;
  usdcPrice14: string | null;
  rwaPrice14: string | null;
  mainnetReadings: SerializedMainnetReading[];
  mainnetError: string | null;
  testnetError: string | null;
  scenarios: Record<string, ScenarioEntry>;
}
