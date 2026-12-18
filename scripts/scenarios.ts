import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { invoke, simulate, stellarExpertTx } from "./helpers.js";

const ONE_14 = "100000000000000"; // $1.00 (14 dec)
const USDC_1000 = "10000000000"; // 1,000 (7 dec)
const USDC_400 = "4000000000";
const USDC_300 = "3000000000";
const USDC_200 = "2000000000";
const USDC_100 = "1000000000";
const USDC_10 = "100000000";

interface Manifest {
  accounts: { admin: string; lp: string; user: string; merchant: string };
  contracts: {
    navOracle: string;
    mockRwaToken: string;
    rwaVault: string;
    creditRouter: string;
    blendPool: string;
    usdc: string;
    demoFeedA: string;
    demoFeedB: string;
  };
}

function setDemoFeeds(manifest: Manifest, price14: string, timestamp: number) {
  for (const feed of [manifest.contracts.demoFeedA, manifest.contracts.demoFeedB]) {
    invoke("tenor-admin", feed, [
      "set_price",
      "--prices",
      JSON.stringify([price14]),
      "--timestamp",
      String(timestamp),
    ]);
  }
}

function setNavBase(manifest: Manifest, baseNav14: string, baseTimestamp: number) {
  invoke("tenor-admin", manifest.contracts.navOracle, [
    "set_nav_config",
    "--asset",
    JSON.stringify({ Stellar: manifest.contracts.mockRwaToken }),
    "--config",
    JSON.stringify({
      publisher: manifest.accounts.admin,
      base_nav: baseNav14,
      base_timestamp: baseTimestamp,
      apr_bps: 450,
      max_jump_bps: 200,
      max_dev_bps: 150,
      warn_age_secs: 108000,
      max_age_secs: 302400,
      base_max_ltv_bps: 8000,
      stale_max_ltv_bps: 6000,
      external_feeds: [
        {
          oracle: manifest.contracts.demoFeedA,
          asset: { Stellar: manifest.contracts.mockRwaToken },
          max_feed_age_secs: 604800,
        },
        {
          oracle: manifest.contracts.demoFeedB,
          asset: { Stellar: manifest.contracts.mockRwaToken },
          max_feed_age_secs: 604800,
        },
      ],
      require_external: false,
    }),
  ]);
}

async function main() {
  const manifest: Manifest = JSON.parse(
    readFileSync(resolve("deployments/testnet.json"), "utf8"),
  );
  const { user, merchant } = manifest.accounts;
  const { creditRouter, navOracle, mockRwaToken, usdc } = manifest.contracts;
  const nowSec = Math.floor(Date.now() / 1000);
  const results: Record<string, { status: string; txHash?: string | null; url?: string; detail?: string }> = {};

  console.log("=== Tenor Live Testnet Scenario Replay ===\n");

  // Scenario 1: Deposit 1,000 USDC -> Subscribe tTBILL -> Supply Collateral on Blend v2
  console.log("1. Save & Earn: deposit_and_collateralize(1,000 USDC)...");
  const s1 = invoke("tenor-user", creditRouter, [
    "deposit_and_collateralize",
    "--user",
    user,
    "--usdc_amount",
    USDC_1000,
  ]);
  results.depositAndCollateralize = {
    status: "PASS",
    txHash: s1.txHash,
    url: stellarExpertTx(s1.txHash),
    detail: `shares=${s1.stdout}`,
  };
  console.log(`   ✅ ${results.depositAndCollateralize.detail} | ${results.depositAndCollateralize.url}`);

  // Scenario 2: Normal Borrow-to-Pay (300 USDC directly to merchant)
  console.log("\n2. Normal Borrow-to-Pay: borrow_and_pay(300 USDC -> merchant)...");
  const s2 = invoke("tenor-user", creditRouter, [
    "borrow_and_pay",
    "--user",
    user,
    "--borrow_amount",
    USDC_300,
    "--recipient",
    merchant,
  ]);
  const merchantBal = simulate("tenor-user", usdc, ["balance", "--id", merchant]).stdout;
  results.normalBorrowAndPay = {
    status: "PASS",
    txHash: s2.txHash,
    url: stellarExpertTx(s2.txHash),
    detail: `merchant_usdc_balance=${merchantBal}`,
  };
  console.log(`   ✅ ${results.normalBorrowAndPay.detail} | ${results.normalBorrowAndPay.url}`);

  // Scenario 3: Stale Weekend (NAV 40h old -> LTV tightens 80% -> 60%)
  console.log("\n3. Stale Weekend (40h old NAV): LTV tightens 80% -> 60%...");
  setNavBase(manifest, ONE_14, nowSec - 40 * 3600);
  const guardStale = simulate("tenor-user", navOracle, [
    "guard_report",
    "--asset",
    JSON.stringify({ Stellar: mockRwaToken }),
  ]).stdout;
  console.log(`   GuardReport: ${guardStale}`);

  // 70% LTV borrow (300 + 400 = 700 / 1000) MUST FAIL with ExceedsGuardedLtv (#4)
  const s3Fail = invoke(
    "tenor-user",
    creditRouter,
    [
      "borrow_and_pay",
      "--user",
      user,
      "--borrow_amount",
      USDC_400,
      "--recipient",
      merchant,
    ],
    true,
  );
  if (s3Fail.status === 0 || !s3Fail.stderr.includes("#4")) {
    throw new Error(`Expected ExceedsGuardedLtv (#4), got status=${s3Fail.status} stderr=${s3Fail.stderr}`);
  }
  results.staleWeekendReject70Ltv = {
    status: "PASS_REJECTED_AS_EXPECTED",
    detail: "Rejected with RouterError::ExceedsGuardedLtv (#4) under StaleTightened (60% LTV)",
  };
  console.log("   ✅ 70% LTV borrow rejected on-chain (Error #4: ExceedsGuardedLtv)");

  // 50% LTV borrow (300 + 200 = 500 / 1000) MUST SUCCEED
  const s3Ok = invoke("tenor-user", creditRouter, [
    "borrow_and_pay",
    "--user",
    user,
    "--borrow_amount",
    USDC_200,
    "--recipient",
    merchant,
  ]);
  results.staleWeekendAllow50Ltv = {
    status: "PASS",
    txHash: s3Ok.txHash,
    url: stellarExpertTx(s3Ok.txHash),
    detail: "50% LTV borrow allowed under StaleTightened (60% LTV)",
  };
  console.log(`   ✅ 50% LTV borrow succeeded | ${results.staleWeekendAllow50Ltv.url}`);

  // Scenario 4: External Feed Divergence (-5%) -> Paused (borrows blocked, repay stays open)
  console.log("\n4. External Feed Divergence (-5%): Borrows paused, Repay stays open...");
  const tNow2 = Math.floor(Date.now() / 1000);
  setNavBase(manifest, ONE_14, tNow2);
  setDemoFeeds(manifest, "95000000000000", tNow2); // $0.95 (-5%)

  const s4Fail = invoke(
    "tenor-user",
    creditRouter,
    [
      "borrow_and_pay",
      "--user",
      user,
      "--borrow_amount",
      USDC_10,
      "--recipient",
      merchant,
    ],
    true,
  );
  if (s4Fail.status === 0 || !s4Fail.stderr.includes("#3")) {
    throw new Error(`Expected BorrowsPaused (#3), got status=${s4Fail.status} stderr=${s4Fail.stderr}`);
  }
  results.divergencePauseRejectBorrow = {
    status: "PASS_REJECTED_AS_EXPECTED",
    detail: "Rejected with RouterError::BorrowsPaused (#3) when external median diverged by -5%",
  };
  console.log("   ✅ Borrow rejected on-chain (Error #3: BorrowsPaused)");

  const s4Repay = invoke("tenor-user", creditRouter, [
    "repay_debt",
    "--user",
    user,
    "--amount",
    USDC_100,
  ]);
  results.divergenceRepayStillOpen = {
    status: "PASS",
    txHash: s4Repay.txHash,
    url: stellarExpertTx(s4Repay.txHash),
    detail: "Repaid 100 USDC while GuardStatus == Paused",
  };
  console.log(`   ✅ Repay 100 USDC succeeded while Paused | ${results.divergenceRepayStillOpen.url}`);

  // Scenario 5: NAV Shock (-30%) -> Atomic Deleverage restores health factor
  // Withdraw 200 tTBILL (keeps intermediate Blend HF > 1.0 during withdraw-before-repay)
  console.log("\n5. NAV Shock (-30% to $0.70): atomic_deleverage(200 tTBILL)...");
  const tNow3 = Math.floor(Date.now() / 1000);
  invoke("tenor-admin", navOracle, [
    "force_publish_nav",
    "--asset",
    JSON.stringify({ Stellar: mockRwaToken }),
    "--new_nav",
    "70000000000000", // $0.70
    "--publish_timestamp",
    String(tNow3),
  ]);
  setDemoFeeds(manifest, "70000000000000", tNow3);

  const beforeSummary = JSON.parse(
    simulate("tenor-user", creditRouter, ["position_summary", "--user", user]).stdout,
  );
  const s5 = invoke("tenor-user", creditRouter, [
    "atomic_deleverage",
    "--user",
    user,
    "--shares_to_redeem",
    USDC_200,
  ]);
  const afterSummary = JSON.parse(
    simulate("tenor-user", creditRouter, ["position_summary", "--user", user]).stdout,
  );
  results.navShockAtomicDeleverage = {
    status: "PASS",
    txHash: s5.txHash,
    url: stellarExpertTx(s5.txHash),
    detail: `health_bps ${beforeSummary.health_factor_bps} -> ${afterSummary.health_factor_bps}, usdc_repaid=${s5.stdout}`,
  };
  console.log(`   ✅ ${results.navShockAtomicDeleverage.detail} | ${results.navShockAtomicDeleverage.url}`);

  // Reset oracle to clean $1.00 fresh state for interactive UI testing
  console.log("\n6. Resetting oracle to fresh $1.00 state...");
  const tReset = Math.floor(Date.now() / 1000);
  setNavBase(manifest, ONE_14, tReset);
  setDemoFeeds(manifest, ONE_14, tReset);

  writeFileSync(
    resolve("deployments/testnet-scenarios.json"),
    JSON.stringify({ runAt: new Date().toISOString(), results }, null, 2) + "\n",
  );
  console.log("\n✅ All 5 scenarios passed! Saved to deployments/testnet-scenarios.json");
}

main().catch((err) => {
  console.error("\n❌ Scenario failed:", err);
  process.exit(1);
});
