import { describe, expect, it } from "vitest";
import { computeSafeDeleverageSlice } from "../strategy.js";

const ONE_14 = 100_000_000_000_000n;

describe("Auto-Protect keeper deleverage strategy", () => {
  it("does nothing when position is healthy", () => {
    const res = computeSafeDeleverageSlice({
      collateralShares: 10_000_000_000n, // 1,000 tTBILL
      collateralUsd: 1_000n * ONE_14,
      debtUsd: 300n * ONE_14,
      cFactor7: 8_500_000n,
      lFactor7: 9_500_000n,
      triggerHealthBps: 11_500,
      maxDailyCapShares: 2_500_000_000n,
    });
    expect(res.shouldAct).toBe(false);
    expect(res.sharesToRedeem).toBe(0n);
  });

  it("computes a safe slice keeping intermediate Blend HF > 1.02x when below trigger", () => {
    // 1,000 tTBILL @ $0.70 = $700, debt = $500 -> effCol = 595, effLiab = 526.3 -> HF ≈ 1.13x < 1.15x
    const res = computeSafeDeleverageSlice({
      collateralShares: 10_000_000_000n,
      collateralUsd: 700n * ONE_14,
      debtUsd: 500n * ONE_14,
      cFactor7: 8_500_000n,
      lFactor7: 9_500_000n,
      triggerHealthBps: 11_500,
      maxDailyCapShares: 2_500_000_000n,
    });
    expect(res.shouldAct).toBe(true);
    expect(res.sharesToRedeem).toBeGreaterThan(0n);
    expect(res.sharesToRedeem).toBeLessThanOrEqual(2_500_000_000n);
    // Verify remaining collateral keeps intermediate effCol >= effLiab
    const remUsd = (700n * ONE_14 * (10_000_000_000n - res.sharesToRedeem)) / 10_000_000_000n;
    const remEffCol = (remUsd * 8_500_000n) / 10_000_000n;
    const effLiab = (500n * ONE_14 * 10_000_000n) / 9_500_000n;
    expect(remEffCol).toBeGreaterThan(effLiab);
  });

  it("respects the daily policy cap", () => {
    const res = computeSafeDeleverageSlice({
      collateralShares: 10_000_000_000n,
      collateralUsd: 700n * ONE_14,
      debtUsd: 500n * ONE_14,
      cFactor7: 8_500_000n,
      lFactor7: 9_500_000n,
      triggerHealthBps: 11_500,
      maxDailyCapShares: 100_000_000n, // tiny 10 tTBILL cap
    });
    expect(res.shouldAct).toBe(true);
    expect(res.sharesToRedeem).toBe(100_000_000n);
  });
});
