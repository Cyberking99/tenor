import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { NextResponse } from "next/server";
import { Address, Networks, xdr } from "@stellar/stellar-sdk";
import {
  TESTNET_RPC_URL,
  type TenorManifest,
  fetchMainnetLiveReadings,
  simulateRead,
} from "@tenor/sdk";
import type { ScenarioEntry, TenorStatePayload } from "@/lib/types";

export const dynamic = "force-dynamic";

function loadManifest(): TenorManifest {
  const candidates = [
    resolve(process.cwd(), "../../deployments/testnet.json"),
    resolve(process.cwd(), "deployments/testnet.json"),
  ];
  for (const p of candidates) {
    try {
      return JSON.parse(readFileSync(p, "utf8")) as TenorManifest;
    } catch {
      // try next candidate
    }
  }
  throw new Error("deployments/testnet.json not found. Run `pnpm deploy:testnet` first.");
}

function loadScenarios(): Record<string, ScenarioEntry> {
  const candidates = [
    resolve(process.cwd(), "../../deployments/testnet-scenarios.json"),
    resolve(process.cwd(), "deployments/testnet-scenarios.json"),
  ];
  for (const p of candidates) {
    try {
      const parsed = JSON.parse(readFileSync(p, "utf8")) as {
        results?: Record<string, ScenarioEntry>;
      };
      return parsed.results ?? {};
    } catch {
      // ignore
    }
  }
  return {};
}

function stellarAssetScVal(contractId: string): xdr.ScVal {
  return xdr.ScVal.scvVec([
    xdr.ScVal.scvSymbol("Stellar"),
    Address.fromString(contractId).toScVal(),
  ]);
}

function toStr(v: unknown): string {
  if (typeof v === "bigint") return v.toString();
  if (typeof v === "number") return Math.trunc(v).toString();
  if (typeof v === "string") return v;
  return "0";
}

function normalizeGuardStatus(v: unknown): "Normal" | "StaleTightened" | "Paused" {
  const raw = Array.isArray(v) ? String(v[0]) : String(v);
  if (raw === "StaleTightened" || raw === "Paused") return raw;
  return "Normal";
}

export async function GET(request: Request) {
  try {
    const manifest = loadManifest();
    const scenarios = loadScenarios();
    const url = new URL(request.url);
    const requestedAccount = url.searchParams.get("account")?.trim();
    const account =
      requestedAccount && (requestedAccount.startsWith("G") || requestedAccount.startsWith("C"))
        ? requestedAccount
        : manifest.accounts.user;

    const { navOracle, creditRouter, mockRwaToken, usdc } = manifest.contracts;
    const accVal = Address.fromString(account).toScVal();
    const rwaAssetVal = stellarAssetScVal(mockRwaToken);
    const usdcAssetVal = stellarAssetScVal(usdc);

    let testnetError: string | null = null;
    let mainnetError: string | null = null;

    const [
      guardRes,
      posRes,
      usdcBalRes,
      rwaBalRes,
      allowedRes,
      compRes,
      usdcPriceRes,
      mainnetRes,
    ] = await Promise.allSettled([
      simulateRead<Record<string, unknown>>(TESTNET_RPC_URL, Networks.TESTNET, navOracle, "guard_report", [rwaAssetVal]),
      simulateRead<Record<string, unknown>>(TESTNET_RPC_URL, Networks.TESTNET, creditRouter, "position_summary", [accVal]),
      simulateRead<bigint>(TESTNET_RPC_URL, Networks.TESTNET, usdc, "balance", [accVal]),
      simulateRead<bigint>(TESTNET_RPC_URL, Networks.TESTNET, mockRwaToken, "balance", [accVal]),
      simulateRead<boolean>(TESTNET_RPC_URL, Networks.TESTNET, mockRwaToken, "is_allowed", [accVal]),
      simulateRead<Record<string, unknown>>(TESTNET_RPC_URL, Networks.TESTNET, mockRwaToken, "compliance_info", []),
      simulateRead<{ price: bigint; timestamp: bigint } | null>(TESTNET_RPC_URL, Networks.TESTNET, navOracle, "lastprice", [usdcAssetVal]),
      fetchMainnetLiveReadings(),
    ]);

    if (guardRes.status === "rejected") {
      testnetError = String(guardRes.reason);
    }

    const guardReport =
      guardRes.status === "fulfilled"
        ? {
            status: normalizeGuardStatus(guardRes.value.status),
            accrued_price: toStr(guardRes.value.accrued_price),
            external_median:
              guardRes.value.external_median !== null &&
              guardRes.value.external_median !== undefined
                ? toStr(guardRes.value.external_median)
                : null,
            fresh_sources: Number(guardRes.value.fresh_sources ?? 0),
            total_sources: Number(guardRes.value.total_sources ?? 0),
            deviation_bps: Number(guardRes.value.deviation_bps ?? 0),
            effective_max_ltv_bps: Number(guardRes.value.effective_max_ltv_bps ?? 0),
            nav_age_secs: toStr(guardRes.value.nav_age_secs),
          }
        : null;

    const position =
      posRes.status === "fulfilled"
        ? {
            collateral_shares: toStr(posRes.value.collateral_shares),
            collateral_usd: toStr(posRes.value.collateral_usd),
            debt_usdc: toStr(posRes.value.debt_usdc),
            debt_usd: toStr(posRes.value.debt_usd),
            current_ltv_bps: Number(posRes.value.current_ltv_bps ?? 0),
            health_factor_bps: Number(posRes.value.health_factor_bps ?? 0xffffffff),
            effective_max_ltv_bps: Number(posRes.value.effective_max_ltv_bps ?? 0),
            max_additional_borrow_usdc: toStr(posRes.value.max_additional_borrow_usdc),
            guard_status: normalizeGuardStatus(posRes.value.guard_status),
          }
        : null;

    const nowSec = Math.floor(Date.now() / 1000);
    const mainnetReadings =
      mainnetRes.status === "fulfilled"
        ? mainnetRes.value.map((r) => ({
            symbol: r.symbol,
            provider: r.provider,
            price: r.price.toString(),
            decimals: r.decimals,
            timestamp: r.timestamp.toString(),
            ageSecs: Math.max(0, nowSec - Number(r.timestamp)),
          }))
        : [];
    if (mainnetRes.status === "rejected") {
      mainnetError = String(mainnetRes.reason);
    }

    const payload: TenorStatePayload = {
      fetchedAt: new Date().toISOString(),
      account,
      manifest,
      usdcBalance: usdcBalRes.status === "fulfilled" ? toStr(usdcBalRes.value) : null,
      rwaBalance: rwaBalRes.status === "fulfilled" ? toStr(rwaBalRes.value) : null,
      isAllowedHolder: allowedRes.status === "fulfilled" ? Boolean(allowedRes.value) : null,
      compliance:
        compRes.status === "fulfilled"
          ? {
              allowlist_enabled: Boolean(compRes.value.allowlist_enabled),
              clawback_enabled: Boolean(compRes.value.clawback_enabled),
              issuer_name: String(compRes.value.issuer_name ?? ""),
            }
          : null,
      guardReport,
      position,
      usdcPrice14:
        usdcPriceRes.status === "fulfilled" && usdcPriceRes.value
          ? toStr(usdcPriceRes.value.price)
          : null,
      rwaPrice14: guardReport?.accrued_price ?? null,
      mainnetReadings,
      mainnetError,
      testnetError,
      scenarios,
    };

    return NextResponse.json(payload);
  } catch (err) {
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
