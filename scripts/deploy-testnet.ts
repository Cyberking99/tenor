import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  NETWORK,
  deriveContractId,
  deployWasm,
  deployWasmHash,
  ensureFundedIdentity,
  ensureTrustline,
  invoke,
  randomSaltHex,
  simulate,
  stellarExec,
  stellarExpertContract,
} from "./helpers.js";

// Official Blend v2 WASM hashes already uploaded on Stellar Testnet
// Source: https://github.com/blend-capital/blend-utils/blob/main/testnet.contracts.json
const BLEND_WASM = {
  comet: "8abc28913035c07411ed5d134e6bfeab4723d97ddd4d1a22a0605d35c94d1a36",
  oraclemock: "66c0b87b5eb481be594175d59e66ec9a9ac8945be0fec4e09f6c28bf7a1708be",
  emitter: "438a5528cff17ede6fe515f095c43c5f15727af17d006971485e52462e7e7b89",
  poolFactoryV2: "31328050548831f63d2b72e37bcfd0bb7371b7907135755dbe09ed434d755ca9",
  backstopV2: "c1f4502a757e25c611f5a159bc1ab0eef64085adac6c68123dca66e87faffbc2",
  lendingPoolV2: "a41fc53d6753b6c04eb15b021c55052366a4c8e0e21bc72700f461264ec1350e",
};

// Live external Reflector Testnet SEP-40 oracle (External CEX/DEX, 14 decimals)
const REFLECTOR_TESTNET_EXTERNAL = "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63";

// Pre-deployed OpenZeppelin v0.8.0 Smart Account Kit artifacts on Testnet
const SMART_ACCOUNT_KIT_TESTNET = {
  accountWasmHash: "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1",
  webauthnVerifier: "CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F",
  ed25519Verifier: "CAAVTMCBXEIBPR64EAASKFXERVPYFZA2JYP5A3BG6PESWEFUJX5IHKN4",
};

const ONE_14 = "100000000000000"; // $1.00 scaled to 14 decimals

function deployOrGetSac(adminAlias: string, assetCode: string, issuerG: string): string {
  const assetSpec = `${assetCode}:${issuerG}`;
  const res = stellarExec(
    ["contract", "asset", "deploy", "--network", NETWORK, "--source-account", adminAlias, "--asset", assetSpec],
    true,
  );
  if (res.status === 0) {
    const lines = res.stdout.split(/\r?\n/).filter((l) => l.trim().startsWith("C"));
    return lines[lines.length - 1] ?? res.stdout;
  }
  const idRes = stellarExec(["contract", "id", "asset", "--network", NETWORK, "--asset", assetSpec]);
  return idRes.stdout;
}

async function main() {
  console.log("=== Tenor Testnet Deployment (Protocol 30 Bell + Blend v2) ===\n");

  const admin = ensureFundedIdentity("tenor-admin");
  const lp = ensureFundedIdentity("tenor-lp");
  const user = ensureFundedIdentity("tenor-user");
  const merchant = ensureFundedIdentity("tenor-merchant");
  console.log(`Accounts:\n  admin:    ${admin}\n  lp:       ${lp}\n  user:     ${user}\n  merchant: ${merchant}\n`);

  // 1. Deploy classic SAC tokens (USDC, BLND) owned by tenor-admin
  console.log("1. Deploying testnet USDC & BLND Stellar Asset Contracts (SAC)...");
  const usdc = deployOrGetSac("tenor-admin", "USDC", admin);
  const blnd = deployOrGetSac("tenor-admin", "BLND", admin);
  console.log(`  USDC SAC: ${usdc}`);
  console.log(`  BLND SAC: ${blnd}`);

  // Setup trustlines for G-accounts
  await ensureTrustline("tenor-lp", "USDC", admin);
  await ensureTrustline("tenor-lp", "BLND", admin);
  await ensureTrustline("tenor-user", "USDC", admin);
  await ensureTrustline("tenor-merchant", "USDC", admin);

  // Mint testnet liquidity
  console.log("  Minting initial testnet USDC & BLND...");
  invoke("tenor-admin", blnd, ["mint", "--to", lp, "--amount", "20000000000000"]); // 2M BLND
  invoke("tenor-admin", usdc, ["mint", "--to", lp, "--amount", "5000000000000"]); // 500K USDC
  invoke("tenor-admin", usdc, ["mint", "--to", user, "--amount", "50000000000"]); // 5K USDC

  // 2. Deploy self-bootstrapped official Blend v2 infrastructure (Comet, Emitter, PoolFactoryV2, BackstopV2)
  console.log("\n2. Bootstrapping official Blend v2 infrastructure from verified WASM hashes...");
  const comet = deployWasmHash("tenor-admin", BLEND_WASM.comet, [], randomSaltHex()).contractId;
  console.log(`  Comet LP pool: ${comet}`);

  // Init 80/20 BLND:USDC Comet pool (1M BLND + 25K USDC -> k ≈ 478,176 >= 100,000 backstop threshold)
  invoke("tenor-lp", comet, [
    "init",
    "--controller",
    lp,
    "--tokens",
    JSON.stringify([blnd, usdc]),
    "--weights",
    JSON.stringify(["8000000", "2000000"]),
    "--balances",
    JSON.stringify(["10000000000000", "250000000000"]),
    "--swap_fee",
    "30000",
  ]);
  const lpBalanceRaw = simulate("tenor-lp", comet, ["balance", "--id", lp]).stdout.replace(/"/g, "");
  console.log(`  LP Comet balance minted: ${lpBalanceRaw}`);

  const factorySalt = randomSaltHex();
  const backstopSalt = randomSaltHex();
  const factoryAddr = deriveContractId(admin, factorySalt);
  const backstopAddr = deriveContractId(admin, backstopSalt);

  const emitter = deployWasmHash("tenor-admin", BLEND_WASM.emitter, [], randomSaltHex()).contractId;
  invoke("tenor-admin", emitter, [
    "initialize",
    "--blnd_token",
    blnd,
    "--backstop",
    backstopAddr,
    "--backstop_token",
    comet,
  ]);
  console.log(`  Emitter: ${emitter}`);

  const poolFactory = deployWasmHash(
    "tenor-admin",
    BLEND_WASM.poolFactoryV2,
    [
      "--pool_init_meta",
      JSON.stringify({
        backstop: backstopAddr,
        blnd_id: blnd,
        pool_hash: BLEND_WASM.lendingPoolV2,
      }),
    ],
    factorySalt,
  ).contractId;
  if (poolFactory !== factoryAddr) {
    throw new Error(`Derived factory mismatch: ${factoryAddr} vs ${poolFactory}`);
  }
  console.log(`  PoolFactoryV2: ${poolFactory}`);

  const backstop = deployWasmHash(
    "tenor-admin",
    BLEND_WASM.backstopV2,
    [
      "--backstop_token",
      comet,
      "--emitter",
      emitter,
      "--blnd_token",
      blnd,
      "--usdc_token",
      usdc,
      "--pool_factory",
      poolFactory,
      "--drop_list",
      "[]",
    ],
    backstopSalt,
  ).contractId;
  if (backstop !== backstopAddr) {
    throw new Error(`Derived backstop mismatch: ${backstopAddr} vs ${backstop}`);
  }
  console.log(`  BackstopV2: ${backstop}`);

  // 3. Deploy Tenor core contracts
  console.log("\n3. Deploying Tenor Soroban contracts...");
  const nowSec = Math.floor(Date.now() / 1000);

  const mockRwa = deployWasm(
    "tenor-admin",
    "target/wasm32v1-none/release/mock_rwa_token.wasm",
    [
      "--admin",
      admin,
      "--minter",
      admin,
      "--metadata",
      JSON.stringify({
        decimals: 7,
        name: "Tenor Testnet T-Bill",
        symbol: "tTBILL",
      }),
      "--compliance",
      JSON.stringify({
        allowlist_enabled: true,
        clawback_enabled: true,
        issuer_name: "Tenor Mock Treasury Issuer (Testnet)",
      }),
    ],
    randomSaltHex(),
  );
  console.log(`  mock-rwa-token (tTBILL): ${mockRwa.contractId}`);

  // Deploy 2 demo SEP-40 oraclemock feeds for tTBILL external cross-check
  const feedA = deployWasmHash("tenor-admin", BLEND_WASM.oraclemock, [], randomSaltHex()).contractId;
  const feedB = deployWasmHash("tenor-admin", BLEND_WASM.oraclemock, [], randomSaltHex()).contractId;
  for (const feed of [feedA, feedB]) {
    invoke("tenor-admin", feed, [
      "set_data",
      "--admin",
      admin,
      "--base",
      JSON.stringify({ Other: "USD" }),
      "--assets",
      JSON.stringify([{ Stellar: mockRwa.contractId }]),
      "--decimals",
      "14",
      "--resolution",
      "300",
    ]);
    invoke("tenor-admin", feed, [
      "set_price",
      "--prices",
      JSON.stringify([ONE_14]),
      "--timestamp",
      String(nowSec),
    ]);
  }
  console.log(`  Demo SEP-40 Feed A: ${feedA}`);
  console.log(`  Demo SEP-40 Feed B: ${feedB}`);

  const navOracle = deployWasm(
    "tenor-admin",
    "target/wasm32v1-none/release/nav_oracle.wasm",
    [
      "--admin",
      admin,
      "--base",
      JSON.stringify({ Other: "USD" }),
      "--decimals",
      "14",
      "--resolution",
      "300",
    ],
    randomSaltHex(),
  );
  console.log(`  nav-oracle: ${navOracle.contractId}`);

  // Configure tTBILL NAV feed (4.50% APR, 2% jump clamp, 1.5% max dev, 30h warn / 84h max age, 80% / 60% LTV)
  invoke("tenor-admin", navOracle.contractId, [
    "set_nav_config",
    "--asset",
    JSON.stringify({ Stellar: mockRwa.contractId }),
    "--config",
    JSON.stringify({
      publisher: admin,
      base_nav: ONE_14,
      base_timestamp: nowSec,
      apr_bps: 450,
      max_jump_bps: 200,
      max_dev_bps: 150,
      warn_age_secs: 108000,
      max_age_secs: 302400,
      base_max_ltv_bps: 8000,
      stale_max_ltv_bps: 6000,
      external_feeds: [
        { oracle: feedA, asset: { Stellar: mockRwa.contractId }, max_feed_age_secs: 604800 },
        { oracle: feedB, asset: { Stellar: mockRwa.contractId }, max_feed_age_secs: 604800 },
      ],
      require_external: false,
    }),
  ]);

  // Configure USDC proxy feed pointing to LIVE Reflector Testnet SEP-40 + $1.00 fallback
  invoke("tenor-admin", navOracle.contractId, [
    "set_proxy_config",
    "--asset",
    JSON.stringify({ Stellar: usdc }),
    "--config",
    JSON.stringify({
      external_feeds: [
        { oracle: REFLECTOR_TESTNET_EXTERNAL, asset: { Other: "USDC" }, max_feed_age_secs: 86400 },
      ],
      max_dev_bps: 150,
      fallback_price: ONE_14,
    }),
  ]);

  const rwaVault = deployWasm(
    "tenor-admin",
    "target/wasm32v1-none/release/rwa_vault.wasm",
    [
      "--admin",
      admin,
      "--usdc",
      usdc,
      "--rwa_token",
      mockRwa.contractId,
      "--oracle",
      navOracle.contractId,
    ],
    randomSaltHex(),
  );
  console.log(`  rwa-vault: ${rwaVault.contractId}`);

  // Grant rwa-vault minter rights on tTBILL and fund 50K USDC yield reserve
  invoke("tenor-admin", mockRwa.contractId, ["set_minter", "--new_minter", rwaVault.contractId]);
  invoke("tenor-lp", rwaVault.contractId, [
    "fund_yield_reserve",
    "--funder",
    lp,
    "--usdc_amount",
    "500000000000", // 50K USDC
  ]);

  // 4. Deploy genuine Blend v2 RWA Pool using our nav-oracle!
  console.log("\n4. Deploying & activating Blend v2 Tenor RWA Pool...");
  const poolSalt = randomSaltHex();
  const poolDeploy = invoke("tenor-admin", poolFactory, [
    "deploy",
    "--admin",
    admin,
    "--name",
    "Tenor RWA Pool",
    "--salt",
    poolSalt,
    "--oracle",
    navOracle.contractId,
    "--backstop_take_rate",
    "1000000",
    "--max_positions",
    "4",
    "--min_collateral",
    "0",
  ]);
  const pool = poolDeploy.stdout.replace(/"/g, "");
  console.log(`  Blend v2 Tenor Pool: ${pool}`);

  // Allowlist pool and demo user to hold regulated tTBILL shares
  invoke("tenor-admin", mockRwa.contractId, ["set_allowed", "--account", pool, "--allowed", "true"]);
  invoke("tenor-admin", mockRwa.contractId, ["set_allowed", "--account", user, "--allowed", "true"]);

  const rwaReserveCfg = {
    c_factor: 8500000,
    decimals: 7,
    enabled: true,
    index: 0,
    l_factor: 9500000,
    max_util: 9500000,
    r_base: 50000,
    r_one: 300000,
    r_three: 5000000,
    r_two: 800000,
    reactivity: 20,
    supply_cap: "170141183460469231731687303715884105727",
    util: 8000000,
  };
  const usdcReserveCfg = {
    ...rwaReserveCfg,
    c_factor: 9000000,
  };

  invoke("tenor-admin", pool, [
    "queue_set_reserve",
    "--asset",
    mockRwa.contractId,
    "--metadata",
    JSON.stringify(rwaReserveCfg),
  ]);
  invoke("tenor-admin", pool, ["set_reserve", "--asset", mockRwa.contractId]);

  invoke("tenor-admin", pool, [
    "queue_set_reserve",
    "--asset",
    usdc,
    "--metadata",
    JSON.stringify(usdcReserveCfg),
  ]);
  invoke("tenor-admin", pool, ["set_reserve", "--asset", usdc]);
  console.log("  Reserves configured: tTBILL (85% c_factor) & USDC (90% c_factor)");

  // Deposit Comet LP tokens into BackstopV2 to activate pool
  invoke("tenor-lp", backstop, [
    "deposit",
    "--from",
    lp,
    "--pool_address",
    pool,
    "--amount",
    lpBalanceRaw,
  ]);
  // Move pool from Setup (6) -> Active (0)
  invoke("tenor-admin", pool, ["set_status", "--pool_status", "2"]); // OnIce -> check threshold
  invoke("tenor-admin", pool, ["update_status"]);
  invoke("tenor-admin", pool, ["set_status", "--pool_status", "0"]);
  console.log("  Backstop funded & pool activated!");

  // Seed 200K USDC borrowable liquidity into Blend pool
  invoke("tenor-lp", pool, [
    "submit",
    "--from",
    lp,
    "--spender",
    lp,
    "--to",
    lp,
    "--requests",
    JSON.stringify([{ address: usdc, amount: "2000000000000", request_type: 0 }]),
  ]);
  console.log("  Supplied 200,000 USDC liquidity into Blend pool.");

  // 5. Deploy credit-router & protect-policy
  const creditRouter = deployWasm(
    "tenor-admin",
    "target/wasm32v1-none/release/credit_router.wasm",
    [
      "--config",
      JSON.stringify({
        admin,
        pool,
        oracle: navOracle.contractId,
        vault: rwaVault.contractId,
        rwa_token: mockRwa.contractId,
        usdc,
      }),
    ],
    randomSaltHex(),
  );
  console.log(`  credit-router: ${creditRouter.contractId}`);

  const protectPolicy = deployWasm(
    "tenor-admin",
    "target/wasm32v1-none/release/protect_policy.wasm",
    [],
    randomSaltHex(),
  );
  console.log(`  protect-policy: ${protectPolicy.contractId}`);

  // 6. Save deployment manifest (public IDs only, zero secrets)
  const manifest = {
    network: NETWORK,
    deployedAt: new Date().toISOString(),
    protocolVersion: 30,
    accounts: { admin, lp, user, merchant },
    contracts: {
      navOracle: navOracle.contractId,
      mockRwaToken: mockRwa.contractId,
      rwaVault: rwaVault.contractId,
      creditRouter: creditRouter.contractId,
      protectPolicy: protectPolicy.contractId,
      blendPool: pool,
      blendPoolFactory: poolFactory,
      blendBackstop: backstop,
      blendEmitter: emitter,
      cometLp: comet,
      usdc,
      blnd,
      demoFeedA: feedA,
      demoFeedB: feedB,
    },
    external: {
      reflectorTestnetExternal: REFLECTOR_TESTNET_EXTERNAL,
      smartAccountKit: SMART_ACCOUNT_KIT_TESTNET,
      blendWasmHashes: BLEND_WASM,
    },
    explorer: {
      navOracle: stellarExpertContract(navOracle.contractId),
      creditRouter: stellarExpertContract(creditRouter.contractId),
      blendPool: stellarExpertContract(pool),
      protectPolicy: stellarExpertContract(protectPolicy.contractId),
      rwaVault: stellarExpertContract(rwaVault.contractId),
      mockRwaToken: stellarExpertContract(mockRwa.contractId),
    },
  };

  mkdirSync(resolve("deployments"), { recursive: true });
  writeFileSync(resolve("deployments/testnet.json"), JSON.stringify(manifest, null, 2) + "\n");
  console.log("\n✅ Deployment complete! Saved to deployments/testnet.json");
}

main().catch((err) => {
  console.error("\n❌ Deployment failed:", err);
  process.exit(1);
});
