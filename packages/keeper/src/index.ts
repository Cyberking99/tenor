import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Address, Networks } from "@stellar/stellar-sdk";
import {
  TESTNET_RPC_URL,
  type PositionSummary,
  type TenorManifest,
  formatHealthFactor,
  formatUnits,
  simulateRead,
} from "@tenor/sdk";
import { computeSafeDeleverageSlice } from "./strategy.js";

const DEFAULT_TRIGGER_BPS = 11_500; // 1.15x
const DEFAULT_DAILY_CAP_SHARES = 2_500_000_000n; // 250 tTBILL
const POLL_INTERVAL_MS = 15_000;

async function checkAccount(manifest: TenorManifest, account: string, dryRun: boolean) {
  const raw = await simulateRead<Record<string, unknown>>(
    TESTNET_RPC_URL,
    Networks.TESTNET,
    manifest.contracts.creditRouter,
    "position_summary",
    [Address.fromString(account).toScVal()],
  );

  const summary: PositionSummary = {
    collateral_shares: BigInt(raw.collateral_shares as string | number | bigint),
    collateral_usd: BigInt(raw.collateral_usd as string | number | bigint),
    debt_usdc: BigInt(raw.debt_usdc as string | number | bigint),
    debt_usd: BigInt(raw.debt_usd as string | number | bigint),
    current_ltv_bps: Number(raw.current_ltv_bps),
    health_factor_bps: Number(raw.health_factor_bps),
    effective_max_ltv_bps: Number(raw.effective_max_ltv_bps),
    max_additional_borrow_usdc: BigInt(raw.max_additional_borrow_usdc as string | number | bigint),
    guard_status: String(raw.guard_status) as PositionSummary["guard_status"],
  };

  const decision = computeSafeDeleverageSlice({
    collateralShares: summary.collateral_shares,
    collateralUsd: summary.collateral_usd,
    debtUsd: summary.debt_usd,
    cFactor7: 8_500_000n,
    lFactor7: 9_500_000n,
    triggerHealthBps: DEFAULT_TRIGGER_BPS,
    maxDailyCapShares: DEFAULT_DAILY_CAP_SHARES,
  });

  console.log(
    `[${new Date().toISOString()}] ${account.slice(0, 6)}...${account.slice(-4)} | ` +
      `Collateral: ${formatUnits(summary.collateral_shares, 7)} tTBILL | ` +
      `Debt: ${formatUnits(summary.debt_usdc, 7)} USDC | ` +
      `HF: ${formatHealthFactor(summary.health_factor_bps)} | ` +
      `Guard: ${summary.guard_status} | ` +
      `Decision: ${decision.shouldAct ? `DELEVERAGE ${formatUnits(decision.sharesToRedeem, 7)} tTBILL` : `OK (${decision.reason})`}`,
  );

  if (decision.shouldAct) {
    if (dryRun) {
      console.log(
        `  [dry-run] Would invoke credit-router.atomic_deleverage(${account}, ${decision.sharesToRedeem}) via protect-policy delegated auth.`,
      );
    } else {
      console.log(
        "  [live] Set KEEPER_SECRET_KEY in env and run delegated submission via Smart Account Kit (see AGENTS.md).",
      );
    }
  }
}

async function main() {
  const dryRun = !process.argv.includes("--live");
  const once = process.argv.includes("--once");
  const manifestPath = resolve(process.cwd(), "../../deployments/testnet.json");
  const manifest: TenorManifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const accounts = (process.env.WATCH_ACCOUNTS ?? manifest.accounts.user)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  console.log(
    `Tenor Auto-Protect Keeper started (mode=${dryRun ? "dry-run" : "live"}, watching ${accounts.length} account(s))`,
  );

  do {
    for (const acc of accounts) {
      try {
        await checkAccount(manifest, acc, dryRun);
      } catch (err) {
        console.error(`Error checking ${acc}:`, err);
      }
    }
    if (!once) {
      await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
    }
  } while (!once);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
