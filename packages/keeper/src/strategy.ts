/**
 * Computes a safe single-step `shares_to_redeem` slice for `credit-router::atomic_deleverage`.
 *
 * Because Blend v2 checks health factor at the end of `WithdrawCollateral` *before* the
 * subsequent `Repay` call in the same transaction, the slice must:
 *   1. Restore health factor toward `targetHealthBps` (e.g. 13,500 = 1.35x).
 *   2. Never reduce intermediate `eff_col` below `eff_liab * 1.02` (2% safety buffer above 1.0x).
 *   3. Never exceed `maxDailyCapShares` configured in `protect-policy`.
 */
export interface DeleverageInput {
  collateralShares: bigint;
  collateralUsd: bigint;
  debtUsd: bigint;
  cFactor7: bigint; // Blend reserve c_factor (7 dec, e.g. 8_500_000 = 0.85)
  lFactor7: bigint; // Blend reserve l_factor (7 dec, e.g. 9_500_000 = 0.95)
  triggerHealthBps: number; // e.g. 11_500 (1.15x)
  maxDailyCapShares: bigint;
}

const SCALAR_7 = 10_000_000n;
const BPS = 10_000n;

export function computeSafeDeleverageSlice(input: DeleverageInput): {
  shouldAct: boolean;
  sharesToRedeem: bigint;
  currentHealthBps: number;
  reason: string;
} {
  const {
    collateralShares,
    collateralUsd,
    debtUsd,
    cFactor7,
    lFactor7,
    triggerHealthBps,
    maxDailyCapShares,
  } = input;

  if (debtUsd <= 0n || collateralShares <= 0n || collateralUsd <= 0n) {
    return {
      shouldAct: false,
      sharesToRedeem: 0n,
      currentHealthBps: 999_999,
      reason: "No active debt or collateral",
    };
  }

  const effCol = (collateralUsd * cFactor7) / SCALAR_7;
  const effLiab = (debtUsd * SCALAR_7) / lFactor7;
  const currentHealthBps = Number((effCol * BPS) / effLiab);

  if (currentHealthBps >= triggerHealthBps) {
    return {
      shouldAct: false,
      sharesToRedeem: 0n,
      currentHealthBps,
      reason: `Healthy (${(currentHealthBps / 10000).toFixed(2)}x >= ${(triggerHealthBps / 10000).toFixed(2)}x)`,
    };
  }

  // Max withdrawable collateral USD while keeping intermediate effCol >= effLiab * 1.02
  const minEffCol = (effLiab * 10_200n) / BPS;
  const surplusEffCol = effCol > minEffCol ? effCol - minEffCol : 0n;
  if (surplusEffCol <= 0n) {
    return {
      shouldAct: false,
      sharesToRedeem: 0n,
      currentHealthBps,
      reason: "No intermediate withdraw headroom; requires flash-loan or external USDC repay",
    };
  }

  const maxWithdrawUsd = (surplusEffCol * SCALAR_7) / cFactor7;
  // Convert USD slice to shares, capped at 25% of collateral and policy daily cap
  const maxWithdrawShares = (maxWithdrawUsd * collateralShares) / collateralUsd;
  const quarterCollateral = collateralShares / 4n;
  let slice = maxWithdrawShares < quarterCollateral ? maxWithdrawShares : quarterCollateral;
  if (slice > maxDailyCapShares) slice = maxDailyCapShares;

  if (slice <= 0n) {
    return {
      shouldAct: false,
      sharesToRedeem: 0n,
      currentHealthBps,
      reason: "Remaining daily cap is zero",
    };
  }

  return {
    shouldAct: true,
    sharesToRedeem: slice,
    currentHealthBps,
    reason: `Below trigger (${(currentHealthBps / 10000).toFixed(2)}x < ${(triggerHealthBps / 10000).toFixed(2)}x)`,
  };
}
