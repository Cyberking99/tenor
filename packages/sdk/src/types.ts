export type GuardStatus = "Normal" | "StaleTightened" | "Paused";

export interface GuardReport {
  status: GuardStatus;
  accrued_price: bigint;
  external_median: bigint | null;
  fresh_sources: number;
  total_sources: number;
  deviation_bps: number;
  effective_max_ltv_bps: number;
  nav_age_secs: bigint;
}

export interface PositionSummary {
  collateral_shares: bigint;
  collateral_usd: bigint;
  debt_usdc: bigint;
  debt_usd: bigint;
  current_ltv_bps: number;
  health_factor_bps: number;
  effective_max_ltv_bps: number;
  max_additional_borrow_usdc: bigint;
  guard_status: GuardStatus;
}

export interface ComplianceInfo {
  allowlist_enabled: boolean;
  clawback_enabled: boolean;
  issuer_name: string;
}

export interface VirtualAccount {
  id: bigint;
  label: string;
  address: string; // Protocol 30 Bell W... muxed contract address
  baseContractId: string; // C... smart account
}

export interface TenorManifest {
  network: "testnet" | "mainnet";
  deployedAt: string;
  protocolVersion: number;
  accounts: {
    admin: string;
    lp: string;
    user: string;
    merchant: string;
  };
  contracts: {
    navOracle: string;
    mockRwaToken: string;
    rwaVault: string;
    creditRouter: string;
    protectPolicy: string;
    blendPool: string;
    blendPoolFactory: string;
    blendBackstop: string;
    blendEmitter: string;
    cometLp: string;
    usdc: string;
    blnd: string;
    demoFeedA: string;
    demoFeedB: string;
  };
  external: {
    reflectorTestnetExternal: string;
    smartAccountKit: {
      accountWasmHash: string;
      webauthnVerifier: string;
      ed25519Verifier: string;
    };
  };
}
