"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Activity,
  ArrowDownLeft,
  ArrowUpRight,
  ChevronDown,
  ExternalLink,
  Fingerprint,
  Globe,
  Layers,
  PiggyBank,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Wallet,
} from "lucide-react";
import {
  DEFAULT_VIRTUAL_ACCOUNT_PRESETS,
  type VirtualAccount,
  createVirtualAccount,
  formatAge,
  formatBpsPercent,
  formatHealthFactor,
  formatNavPrice,
  formatUnits,
  formatUsdFromToken,
  shortenAddress,
} from "@tenor/sdk";
import type { TenorStatePayload } from "@/lib/types";
import { connectOrCreatePasskeyWallet } from "@/lib/passkey";
import { CliDrawer } from "./CliDrawer";
import { GuardBadge } from "./GuardBadge";
import { LtvGauge } from "./LtvGauge";
import { OracleSimulator } from "./OracleSimulator";
import { VirtualPass } from "./VirtualPass";
import { YieldTicker } from "./YieldTicker";

type TabId = "home" | "receive" | "save" | "spend" | "oracle";

const NAV_ITEMS: Array<{ id: TabId; label: string; icon: typeof Layers }> = [
  { id: "home", label: "Overview", icon: Layers },
  { id: "receive", label: "Receive", icon: ArrowDownLeft },
  { id: "save", label: "Save", icon: PiggyBank },
  { id: "spend", label: "Credit", icon: ArrowUpRight },
  { id: "oracle", label: "Oracle", icon: Activity },
];

const SCENARIO_LABELS: Record<string, string> = {
  depositAndCollateralize: "Save & Collateralize (Blend v2)",
  normalBorrowAndPay: "Borrow-to-Pay Merchant (30% LTV)",
  staleWeekendReject70Ltv: "Stale Weekend Guard · 70% LTV Blocked",
  staleWeekendAllow50Ltv: "Stale Weekend Guard · 50% LTV Passed",
  divergencePauseRejectBorrow: "Feed Divergence (-5%) · Borrows Paused",
  divergenceRepayStillOpen: "Paused State · Repay Kept Open",
  navShockAtomicDeleverage: "NAV Shock (-30%) · 1-Tx Atomic Deleverage",
};

export function TenorApp() {
  const [tab, setTab] = useState<TabId>("home");
  const [accountInput, setAccountInput] = useState<string>("");
  const [activeAccount, setActiveAccount] = useState<string>("");
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);

  const [data, setData] = useState<TenorStatePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Passkey wallet state
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const [passkeyMsg, setPasskeyMsg] = useState<string | null>(null);
  const [passkeyContractId, setPasskeyContractId] = useState<string | null>(null);

  // Virtual deposit pockets (CAP-0084)
  const [customPockets, setCustomPockets] = useState<Array<{ id: bigint; label: string }>>([]);
  const [selectedPocketId, setSelectedPocketId] = useState<bigint>(1n);

  // Save / Credit / Repay interactive inputs + CLI drawers
  const [saveAmount, setSaveAmount] = useState("250");
  const [saveDrawerOpen, setSaveDrawerOpen] = useState(false);
  const [borrowAmount, setBorrowAmount] = useState("150");
  const [borrowDrawerOpen, setBorrowDrawerOpen] = useState(false);
  const [recipient, setRecipient] = useState("");
  const [repayAmount, setRepayAmount] = useState("100");
  const [deleverageShares, setDeleverageShares] = useState("100");

  const fetchState = useCallback(async (acct?: string, isManual = false) => {
    try {
      if (isManual) setRefreshing(true);
      const q = acct ? `?account=${encodeURIComponent(acct)}` : "";
      const res = await fetch(`/api/state${q}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`API error ${res.status}`);
      const json = (await res.json()) as TenorStatePayload;
      setData(json);
      setActiveAccount(json.account);
      setAccountInput((prev) => prev || json.account);
      setRecipient((prev) => prev || json.manifest.accounts.merchant);
      setError(null);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void fetchState();
    const timer = setInterval(() => void fetchState(activeAccount || undefined), 20_000);
    return () => clearInterval(timer);
  }, [fetchState, activeAccount]);

  const handlePasskey = async (action: "create" | "connect") => {
    if (!data) return;
    setPasskeyBusy(true);
    setPasskeyMsg(null);
    try {
      const res = await connectOrCreatePasskeyWallet(action, {
        accountWasmHash: data.manifest.external.smartAccountKit.accountWasmHash,
        webauthnVerifier: data.manifest.external.smartAccountKit.webauthnVerifier,
      });
      setPasskeyContractId(res.contractId);
      setAccountInput(res.contractId);
      setAccountMenuOpen(false);
      await fetchState(res.contractId, true);
      setPasskeyMsg(
        res.mode === "created"
          ? `Passkey vault created: ${shortenAddress(res.contractId)}`
          : `Connected passkey vault: ${shortenAddress(res.contractId)}`,
      );
    } catch (e) {
      setPasskeyMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setPasskeyBusy(false);
    }
  };

  const virtualBaseContract = useMemo(() => {
    if (passkeyContractId?.startsWith("C")) return passkeyContractId;
    if (activeAccount.startsWith("C")) return activeAccount;
    return data?.manifest.contracts.creditRouter ?? "";
  }, [passkeyContractId, activeAccount, data]);

  const virtualAccounts: VirtualAccount[] = useMemo(() => {
    if (!virtualBaseContract.startsWith("C")) return [];
    const all = [...DEFAULT_VIRTUAL_ACCOUNT_PRESETS, ...customPockets];
    return all.map((p) => createVirtualAccount(virtualBaseContract, p.id, p.label));
  }, [virtualBaseContract, customPockets]);

  const handleAddPocket = (label: string) => {
    const nextId = BigInt(DEFAULT_VIRTUAL_ACCOUNT_PRESETS.length + customPockets.length + 1);
    setCustomPockets((prev) => [...prev, { id: nextId, label }]);
    setSelectedPocketId(nextId);
  };

  const metrics = useMemo(() => {
    const colShares = BigInt(data?.position?.collateral_shares ?? "0");
    const debtUsdc = BigInt(data?.position?.debt_usdc ?? "0");
    const maxAddBorrow = BigInt(data?.position?.max_additional_borrow_usdc ?? "0");
    const walletUsdc = BigInt(data?.usdcBalance ?? "0");
    const nav14 = BigInt(data?.rwaPrice14 ?? "100000000000000");
    const usdc14 = BigInt(data?.usdcPrice14 ?? "100000000000000");
    const ltvBps = data?.position?.current_ltv_bps ?? 0;
    const maxLtvBps = data?.guardReport?.effective_max_ltv_bps ?? 8000;
    const hfBps = data?.position?.health_factor_bps ?? 0xffffffff;

    const colUsd7 = (colShares * nav14) / 100_000_000_000_000n;
    const netEquity7 = colUsd7 > debtUsdc ? colUsd7 - debtUsdc : 0n;

    const borrowNum = Math.max(0, Number.parseFloat(borrowAmount) || 0);
    const borrow7 = BigInt(Math.round(borrowNum * 1e7));
    const postDebt7 = debtUsdc + borrow7;
    const postLtvBps =
      colUsd7 > 0n ? Number((postDebt7 * 10_000n + colUsd7 - 1n) / colUsd7) : 0;
    const borrowBlocked =
      data?.guardReport?.status === "Paused" || (borrow7 > 0n && postLtvBps > maxLtvBps);

    const saveNum = Math.max(0, Number.parseFloat(saveAmount) || 0);
    const save7 = BigInt(Math.round(saveNum * 1e7));
    const estShares7 = nav14 > 0n ? (save7 * 100_000_000_000_000n) / nav14 : 0n;
    const estAnnualYieldUsd = saveNum * 0.045;

    return {
      colShares,
      debtUsdc,
      maxAddBorrow,
      walletUsdc,
      nav14,
      usdc14,
      ltvBps,
      maxLtvBps,
      hfBps,
      colUsd7,
      netEquity7,
      borrow7,
      postDebt7,
      postLtvBps,
      borrowBlocked,
      save7,
      estShares7,
      estAnnualYieldUsd,
    };
  }, [data, borrowAmount, saveAmount]);

  if (loading) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-canvas">
        <motion.div
          animate={{ scale: [0.96, 1.04, 0.96], opacity: [0.7, 1, 0.7] }}
          transition={{ duration: 1.8, repeat: Infinity, ease: "easeInOut" }}
          className="flex h-12 w-12 items-center justify-center rounded-2xl bg-obsidian font-serif text-2xl text-white shadow-float"
        >
          T
        </motion.div>
        <p className="text-xs font-medium tracking-wide text-muted">
          Syncing Stellar Protocol 30 Testnet &amp; Mainnet oracles...
        </p>
      </div>
    );
  }

  const c = data?.manifest.contracts;

  return (
    <div className="min-h-screen pb-20">
      {/* Floating Glass Top Navigation */}
      <header className="sticky top-0 z-30 border-b border-hairline/80 bg-canvas/80 backdrop-blur-xl">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          {/* Brand */}
          <button
            type="button"
            onClick={() => setTab("home")}
            className="flex items-center gap-2.5 text-left group"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-obsidian font-serif text-xl text-white shadow-sm transition group-hover:scale-105">
              T
            </span>
            <div className="leading-none">
              <span className="font-serif text-2xl tracking-tight text-ink">Tenor</span>
              <span className="ml-2 hidden rounded-full border border-hairline bg-surface px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-muted sm:inline-block">
                Protocol 30
              </span>
            </div>
          </button>

          {/* Center Floating Pill Nav (Desktop) */}
          <nav className="hidden items-center gap-1 rounded-full border border-hairline bg-surface/90 p-1 shadow-card md:flex">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`relative flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                    active ? "text-white" : "text-muted hover:text-ink"
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="navPill"
                      className="absolute inset-0 rounded-full bg-obsidian shadow-sm"
                      transition={{ type: "spring", stiffness: 420, damping: 32 }}
                    />
                  )}
                  <Icon className="relative z-10 h-3.5 w-3.5" />
                  <span className="relative z-10">{item.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Right Controls: Account Popover + Refresh */}
          <div className="relative flex items-center gap-2">
            <div className="hidden sm:block">
              <GuardBadge status={data?.guardReport?.status} />
            </div>

            <button
              type="button"
              onClick={() => setAccountMenuOpen((o) => !o)}
              className="inline-flex items-center gap-2 rounded-full border border-hairline bg-surface px-3 py-1.5 text-xs font-medium text-ink shadow-card transition hover:border-ink/30"
            >
              <span className="h-2 w-2 rounded-full bg-emerald-500" />
              <span className="font-mono">{shortenAddress(activeAccount, 4, 4)}</span>
              <ChevronDown
                className={`h-3.5 w-3.5 text-muted transition ${accountMenuOpen ? "rotate-180" : ""}`}
              />
            </button>

            <button
              type="button"
              onClick={() => void fetchState(activeAccount, true)}
              className="flex h-8 w-8 items-center justify-center rounded-full border border-hairline bg-surface text-muted shadow-card transition hover:border-ink/30 hover:text-ink"
              title="Refresh live RPC state"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            </button>

            {/* Account & Passkey Popover */}
            <AnimatePresence>
              {accountMenuOpen && (
                <motion.div
                  initial={{ opacity: 0, y: 8, scale: 0.97 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 6, scale: 0.97 }}
                  transition={{ duration: 0.16 }}
                  className="absolute right-0 top-12 z-40 w-80 rounded-2xl border border-hairline bg-surface p-4 shadow-float space-y-3.5"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                      Vault Identity
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        data?.isAllowedHolder
                          ? "bg-sage-50 text-sage-700"
                          : "bg-amber-50 text-amber-800"
                      }`}
                    >
                      {data?.isAllowedHolder ? "Allowlisted" : "Not Listed"}
                    </span>
                  </div>

                  <div className="rounded-xl border border-hairline bg-canvas p-2.5 font-mono text-[11px] break-all text-ink">
                    {activeAccount}
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={passkeyBusy}
                      onClick={() => void handlePasskey("create")}
                      className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-obsidian px-3 py-2 text-xs font-semibold text-white transition hover:bg-obsidian/90 disabled:opacity-50"
                    >
                      <Fingerprint className="h-3.5 w-3.5" />
                      {passkeyBusy ? "Prompt..." : "New Passkey"}
                    </button>
                    <button
                      type="button"
                      disabled={passkeyBusy}
                      onClick={() => void handlePasskey("connect")}
                      className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-hairline bg-surface px-3 py-2 text-xs font-semibold text-ink transition hover:bg-canvas disabled:opacity-50"
                    >
                      <Wallet className="h-3.5 w-3.5" />
                      Connect
                    </button>
                  </div>

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (accountInput.trim()) {
                        void fetchState(accountInput.trim(), true);
                        setAccountMenuOpen(false);
                      }
                    }}
                    className="space-y-1.5 border-t border-hairline pt-3"
                  >
                    <label className="text-[11px] font-medium text-muted">
                      Inspect any Testnet G... or C... address
                    </label>
                    <div className="flex gap-1.5">
                      <input
                        value={accountInput}
                        onChange={(e) => setAccountInput(e.target.value)}
                        placeholder="G... or C..."
                        className="w-full rounded-lg border border-hairline bg-canvas px-2.5 py-1.5 font-mono text-xs focus:border-ink focus:bg-surface focus:outline-none"
                      />
                      <button
                        type="submit"
                        className="rounded-lg bg-ink px-3 py-1.5 text-xs font-medium text-white"
                      >
                        Go
                      </button>
                    </div>
                  </form>

                  {data && activeAccount !== data.manifest.accounts.user && (
                    <button
                      type="button"
                      onClick={() => {
                        setAccountInput(data.manifest.accounts.user);
                        void fetchState(data.manifest.accounts.user, true);
                        setAccountMenuOpen(false);
                      }}
                      className="w-full text-center text-xs font-medium text-muted underline hover:text-ink"
                    >
                      Reset to live funded demo user
                    </button>
                  )}

                  {passkeyMsg && (
                    <p className="rounded-lg border border-hairline bg-canvas p-2 text-[11px] text-muted">
                      {passkeyMsg}
                    </p>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>

        {/* Mobile Pill Nav */}
        <div className="flex gap-1 overflow-x-auto px-4 pb-2.5 md:hidden">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition ${
                  active
                    ? "bg-obsidian text-white"
                    : "border border-hairline bg-surface text-muted"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </button>
            );
          })}
        </div>
      </header>

      {/* Main Centered Container */}
      <main className="mx-auto max-w-5xl px-4 pt-7 sm:px-6">
        {error && (
          <div className="mb-5 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            {error}
          </div>
        )}

        <AnimatePresence mode="wait">
          {/* ============================================================== */}
          {/* TAB 1: OVERVIEW                                                */}
          {/* ============================================================== */}
          {tab === "home" && (
            <motion.div
              key="home"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.22, ease: "easeOut" }}
              className="space-y-6"
            >
              {/* Signature Obsidian Treasury Vault Hero */}
              <section className="obsidian-vault vault-grid relative overflow-hidden rounded-[28px] p-6 text-white shadow-obsidian sm:p-8">
                <div className="grid grid-cols-1 items-center gap-8 md:grid-cols-12">
                  <div className="space-y-5 md:col-span-7">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/25 bg-emerald-400/10 px-3 py-1 text-[11px] font-semibold text-emerald-300">
                        <Sparkles className="h-3 w-3" /> 4.50% APY · U.S. T-Bill Collateral
                      </span>
                      <GuardBadge status={data?.guardReport?.status} dark />
                    </div>

                    <div>
                      <p className="text-xs font-medium uppercase tracking-[0.18em] text-white/50">
                        Treasury Savings Balance
                      </p>
                      <div className="mt-1.5">
                        <YieldTicker baseUsd7={metrics.colUsd7} aprBps={450} />
                      </div>
                      <p className="mt-2 font-mono text-xs text-white/60 tabular-nums">
                        {formatUnits(metrics.colShares, 7)} tTBILL · NAV{" "}
                        {formatNavPrice(metrics.nav14)} · Blend v2 Pool
                      </p>
                    </div>

                    {/* Quick Action Pills */}
                    <div className="flex flex-wrap gap-2.5 pt-1">
                      <motion.button
                        whileTap={{ scale: 0.97 }}
                        type="button"
                        onClick={() => setTab("spend")}
                        className="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-xs font-semibold text-obsidian shadow-sm transition hover:bg-white/90"
                      >
                        <ArrowUpRight className="h-3.5 w-3.5" />
                        Borrow-to-Pay
                      </motion.button>
                      <motion.button
                        whileTap={{ scale: 0.97 }}
                        type="button"
                        onClick={() => setTab("save")}
                        className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-4 py-2 text-xs font-semibold text-white backdrop-blur-sm transition hover:bg-white/15"
                      >
                        <PiggyBank className="h-3.5 w-3.5" />
                        Save USDC
                      </motion.button>
                      <motion.button
                        whileTap={{ scale: 0.97 }}
                        type="button"
                        onClick={() => setTab("receive")}
                        className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-4 py-2 text-xs font-medium text-white/85 transition hover:bg-white/15"
                      >
                        <ArrowDownLeft className="h-3.5 w-3.5" />
                        Virtual W-Pass
                      </motion.button>
                    </div>
                  </div>

                  {/* Right: Animated Semicircular LTV & Health Gauge */}
                  <div className="flex flex-col items-center justify-center rounded-2xl border border-white/10 bg-white/[0.04] p-5 backdrop-blur-sm md:col-span-5">
                    <LtvGauge
                      ltvBps={metrics.ltvBps}
                      maxLtvBps={metrics.maxLtvBps}
                      healthFactorBps={metrics.hfBps}
                      dark
                      size={225}
                    />
                    <div className="mt-4 grid w-full grid-cols-2 gap-2 border-t border-white/10 pt-3 text-center">
                      <div>
                        <span className="block text-[10px] uppercase tracking-wider text-white/45">
                          Debt
                        </span>
                        <span className="font-mono text-sm font-semibold tabular-nums text-white">
                          {formatUsdFromToken(metrics.debtUsdc, 7)}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[10px] uppercase tracking-wider text-white/45">
                          Credit Left
                        </span>
                        <span className="font-mono text-sm font-semibold tabular-nums text-emerald-300">
                          {formatUsdFromToken(metrics.maxAddBorrow, 7)}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </section>

              {/* Compact Secondary Balance Sheet Strip */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                {[
                  {
                    label: "Net Equity",
                    value: formatUsdFromToken(metrics.netEquity7, 7),
                    sub: "Collateral minus Blend debt",
                  },
                  {
                    label: "Wallet USDC",
                    value: `${formatUnits(metrics.walletUsdc, 7)} USDC`,
                    sub: `Live Reflector price ${formatNavPrice(metrics.usdc14, 14, 4)}`,
                  },
                  {
                    label: "Active Guard Limit",
                    value: `${formatBpsPercent(metrics.maxLtvBps, 0)} LTV`,
                    sub: "80% Normal · 60% Stale · 85% Blend",
                  },
                ].map((stat, idx) => (
                  <motion.div
                    key={stat.label}
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: 0.05 * idx, duration: 0.22 }}
                    className="rounded-2xl border border-hairline bg-surface p-5 shadow-card"
                  >
                    <p className="text-xs font-medium text-muted">{stat.label}</p>
                    <p className="mt-1.5 font-mono text-2xl font-semibold tracking-tight tabular-nums text-ink">
                      {stat.value}
                    </p>
                    <p className="mt-1 text-[11px] text-muted">{stat.sub}</p>
                  </motion.div>
                ))}
              </div>

              {/* Risk Architecture Row: Compliance + Delegated Auto-Protect */}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="rounded-2xl border border-hairline bg-surface p-5 shadow-card space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-50 text-amber-700 border border-amber-200/80">
                        <ShieldAlert className="h-4 w-4" />
                      </span>
                      <div>
                        <h3 className="text-sm font-semibold">Regulated Asset Guardrails</h3>
                        <p className="text-[11px] text-muted">
                          {data?.compliance?.issuer_name ?? "Tenor Mock Treasury Issuer"}
                        </p>
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2 text-xs">
                    <span className="rounded-full border border-hairline bg-canvas px-2.5 py-0.5 font-medium">
                      Allowlist: {data?.compliance?.allowlist_enabled ? "Enforced" : "Open"}
                    </span>
                    <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 font-medium text-amber-800">
                      Clawback: {data?.compliance?.clawback_enabled ? "Enabled" : "Off"}
                    </span>
                  </div>
                  <p className="text-xs leading-relaxed text-muted">
                    Mirrors institutional Stellar RWAs (<span className="font-mono">SAFO</span>,{" "}
                    <span className="font-mono">BENJI</span>, <span className="font-mono">YLDS</span>
                    ). Deposits verify holder allowlist pre-flight; issuer clawback risk is disclosed
                    and backstopped by Blend.
                  </p>
                </div>

                <div className="rounded-2xl border border-hairline bg-surface p-5 shadow-card space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-sage-50 text-sage-700 border border-emerald-200/80">
                        <ShieldCheck className="h-4 w-4" />
                      </span>
                      <div>
                        <h3 className="text-sm font-semibold">Delegated Auto-Protect (P27)</h3>
                        <p className="text-[11px] text-muted">
                          OpenZeppelin v0.8 <span className="font-mono">protect-policy</span>
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setTab("spend")}
                      className="text-xs font-medium text-ink underline hover:text-muted"
                    >
                      Configure
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className="rounded-xl border border-hairline bg-canvas px-3 py-2">
                      <span className="block text-[10px] uppercase tracking-wider text-muted">
                        Health Trigger
                      </span>
                      <span className="font-mono text-sm font-semibold">1.15x</span>
                    </div>
                    <div className="rounded-xl border border-hairline bg-canvas px-3 py-2">
                      <span className="block text-[10px] uppercase tracking-wider text-muted">
                        Rolling Cap
                      </span>
                      <span className="font-mono text-sm font-semibold">25% / day</span>
                    </div>
                  </div>
                  <p className="text-xs leading-relaxed text-muted">
                    Keeper can only call <span className="font-mono">atomic_deleverage</span> when
                    on-chain health falls below 1.15x—preventing Blend liquidation automatically.
                  </p>
                </div>
              </div>

              {/* Verified Live Testnet Proof Timeline */}
              <div className="rounded-2xl border border-hairline bg-surface p-6 shadow-card space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-serif text-2xl tracking-tight">
                      On-Chain Proof of Execution
                    </h2>
                    <p className="text-xs text-muted">
                      Every core flow verified on Protocol 30 Testnet against our live Blend v2 pool
                    </p>
                  </div>
                  <a
                    href={
                      data?.manifest.contracts.blendPool
                        ? `https://stellar.expert/explorer/testnet/contract/${data.manifest.contracts.blendPool}`
                        : "#"
                    }
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 rounded-full border border-hairline bg-canvas px-3 py-1 text-xs font-medium text-ink transition hover:border-ink/40"
                  >
                    Inspect Blend Pool
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>

                <div className="divide-y divide-hairline">
                  {Object.entries(data?.scenarios ?? {}).map(([key, entry]) => {
                    const isReject = entry.status.includes("REJECTED");
                    return (
                      <div
                        key={key}
                        className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs"
                      >
                        <div className="flex items-start gap-3">
                          <span
                            className={`mt-1 h-2 w-2 shrink-0 rounded-full ${
                              isReject ? "bg-amber-500" : "bg-emerald-500"
                            }`}
                          />
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold text-ink">
                                {SCENARIO_LABELS[key] ?? key}
                              </span>
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                  isReject
                                    ? "bg-amber-50 text-amber-800 border border-amber-200"
                                    : "bg-sage-50 text-sage-700 border border-emerald-200"
                                }`}
                              >
                                {isReject ? "Blocked On-Chain" : "Confirmed"}
                              </span>
                            </div>
                            <p className="mt-0.5 text-muted">{entry.detail}</p>
                          </div>
                        </div>
                        {entry.txHash && entry.url && (
                          <a
                            href={entry.url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 rounded-lg border border-hairline bg-canvas px-2.5 py-1 font-mono text-[11px] text-ink transition hover:border-ink/40"
                          >
                            {entry.txHash.slice(0, 8)}...
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </motion.div>
          )}

          {/* ============================================================== */}
          {/* TAB 2: RECEIVE (PROTOCOL 30 BELL W VIRTUAL PASS)               */}
          {/* ============================================================== */}
          {tab === "receive" && (
            <motion.div
              key="receive"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.22, ease: "easeOut" }}
            >
              <VirtualPass
                accounts={virtualAccounts}
                selectedId={selectedPocketId}
                onSelect={setSelectedPocketId}
                onAddPocket={handleAddPocket}
                isClassicPreview={!activeAccount.startsWith("C") && !passkeyContractId}
              />
            </motion.div>
          )}

          {/* ============================================================== */}
          {/* TAB 3: SAVE & EARN                                             */}
          {/* ============================================================== */}
          {tab === "save" && c && (
            <motion.div
              key="save"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.22, ease: "easeOut" }}
              className="mx-auto max-w-2xl"
            >
              <div className="rounded-3xl border border-hairline bg-surface p-6 shadow-card sm:p-8 space-y-6">
                <div>
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-sage-50 px-2.5 py-0.5 text-[11px] font-semibold text-sage-700">
                    4.50% Stated APY · 1-Tx Atomic Deposit
                  </span>
                  <h2 className="mt-2 font-serif text-3xl tracking-tight">
                    Deposit into Treasury Savings
                  </h2>
                  <p className="mt-1 text-xs text-muted">
                    Converts USDC into <span className="font-mono text-ink">tTBILL</span> at the
                    live <span className="font-mono text-ink">nav-oracle</span> price and supplies it
                    directly into Blend v2 as collateral.
                  </p>
                </div>

                {/* Big Fintech Amount Input */}
                <div className="rounded-2xl border border-hairline bg-canvas p-5 space-y-3">
                  <div className="flex items-center justify-between text-xs text-muted">
                    <span>Amount to save</span>
                    <span className="font-mono tabular-nums">
                      Balance: {formatUnits(metrics.walletUsdc, 7)} USDC
                    </span>
                  </div>
                  <div className="flex items-baseline gap-2">
                    <span className="font-serif text-4xl text-muted">$</span>
                    <input
                      type="number"
                      min="0"
                      step="10"
                      value={saveAmount}
                      onChange={(e) => setSaveAmount(e.target.value)}
                      className="w-full bg-transparent font-mono text-4xl font-semibold tracking-tight tabular-nums text-ink focus:outline-none"
                    />
                    <span className="rounded-full border border-hairline bg-surface px-3 py-1 text-xs font-semibold">
                      USDC
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2 pt-1">
                    {["100", "250", "500", "1000"].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setSaveAmount(preset)}
                        className={`rounded-full border px-3 py-1 font-mono text-xs transition ${
                          saveAmount === preset
                            ? "border-ink bg-ink text-white"
                            : "border-hairline bg-surface text-muted hover:border-ink/40 hover:text-ink"
                        }`}
                      >
                        ${preset}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Quote Breakdown */}
                <div className="rounded-2xl border border-hairline bg-surface p-4 space-y-2.5 text-xs">
                  <div className="flex justify-between">
                    <span className="text-muted">Live Accrued NAV</span>
                    <span className="font-mono font-medium tabular-nums">
                      {formatNavPrice(metrics.nav14)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted">Estimated Shares Supplied</span>
                    <span className="font-mono font-semibold tabular-nums">
                      {formatUnits(metrics.estShares7, 7)} tTBILL
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted">Projected Annual Yield (4.50%)</span>
                    <span className="font-mono font-semibold text-sage-700 tabular-nums">
                      +${metrics.estAnnualYieldUsd.toFixed(2)} / yr
                    </span>
                  </div>
                  <div className="flex justify-between border-t border-hairline pt-2.5">
                    <span className="text-muted">Regulated Holder Allowlist</span>
                    <span
                      className={
                        data?.isAllowedHolder
                          ? "font-semibold text-sage-700"
                          : "font-semibold text-red-700"
                      }
                    >
                      {data?.isAllowedHolder ? "Approved" : "Blocked (Not Allowlisted)"}
                    </span>
                  </div>
                </div>

                <motion.button
                  whileTap={{ scale: 0.985 }}
                  type="button"
                  onClick={() => setSaveDrawerOpen((v) => !v)}
                  className="w-full rounded-2xl bg-obsidian py-3.5 text-sm font-semibold text-white shadow-float transition hover:bg-obsidian/90"
                >
                  Deposit ${saveAmount || "0"} &amp; Earn 4.50% APY
                </motion.button>

                <CliDrawer
                  title="Testnet Execution Command (Stellar CLI)"
                  open={saveDrawerOpen}
                  onToggle={() => setSaveDrawerOpen((v) => !v)}
                  command={`stellar contract invoke --network testnet --source-account tenor-user --send=yes \\\n  --id ${c.creditRouter} \\\n  -- deposit_and_collateralize --user ${activeAccount} --usdc_amount ${metrics.save7.toString()}`}
                />
              </div>
            </motion.div>
          )}

          {/* ============================================================== */}
          {/* TAB 4: CREDIT (BORROW-TO-PAY, REPAY, AUTO-PROTECT)             */}
          {/* ============================================================== */}
          {tab === "spend" && c && (
            <motion.div
              key="spend"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.22, ease: "easeOut" }}
              className="space-y-6"
            >
              {/* Borrow-to-Pay Interactive Studio */}
              <div className="rounded-3xl border border-hairline bg-surface p-6 shadow-card sm:p-7 space-y-6">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="font-serif text-3xl tracking-tight">
                      Borrow-to-Pay Without Selling
                    </h2>
                    <p className="mt-1 text-xs text-muted">
                      Draws USDC from Blend v2 straight to your recipient (
                      <span className="font-mono text-ink">from: vault → to: payee</span>) while
                      your T-bill savings keep compounding.
                    </p>
                  </div>
                  <GuardBadge status={data?.guardReport?.status} />
                </div>

                <div className="grid grid-cols-1 items-center gap-6 md:grid-cols-12">
                  <div className="space-y-4 md:col-span-7">
                    <div>
                      <label className="text-xs font-medium text-muted">
                        Recipient (Stellar G..., C..., or Bell W...)
                      </label>
                      <input
                        value={recipient}
                        onChange={(e) => setRecipient(e.target.value)}
                        className="mt-1.5 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2.5 font-mono text-xs focus:border-ink focus:bg-surface focus:outline-none"
                      />
                    </div>

                    <div className="rounded-2xl border border-hairline bg-canvas p-4 space-y-2.5">
                      <div className="flex items-center justify-between text-xs text-muted">
                        <span>Payment Amount</span>
                        <span className="font-mono tabular-nums">
                          Max safe: {formatUsdFromToken(metrics.maxAddBorrow, 7)}
                        </span>
                      </div>
                      <div className="flex items-baseline gap-2">
                        <span className="font-serif text-3xl text-muted">$</span>
                        <input
                          type="number"
                          min="0"
                          step="10"
                          value={borrowAmount}
                          onChange={(e) => setBorrowAmount(e.target.value)}
                          className="w-full bg-transparent font-mono text-3xl font-semibold tabular-nums text-ink focus:outline-none"
                        />
                        <span className="text-xs font-semibold text-muted">USDC</span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {[
                          { label: "$50", val: "50" },
                          { label: "$150", val: "150" },
                          { label: "$300", val: "300" },
                          {
                            label: "Max Safe",
                            val: (Number(metrics.maxAddBorrow) / 1e7).toFixed(0),
                          },
                        ].map((chip) => (
                          <button
                            key={chip.label}
                            type="button"
                            onClick={() => setBorrowAmount(chip.val)}
                            className="rounded-full border border-hairline bg-surface px-2.5 py-1 text-[11px] font-medium text-muted transition hover:border-ink/40 hover:text-ink"
                          >
                            {chip.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {metrics.borrowBlocked && (
                      <motion.div
                        initial={{ opacity: 0, y: 4 }}
                        animate={{ opacity: 1, y: 0 }}
                        className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800"
                      >
                        {data?.guardReport?.status === "Paused"
                          ? "On-chain guard Paused: new borrows revert with RouterError::BorrowsPaused (#3)."
                          : `Exceeds active ${formatBpsPercent(metrics.maxLtvBps, 0)} guarded LTV cap: reverts with RouterError::ExceedsGuardedLtv (#4).`}
                      </motion.div>
                    )}

                    <motion.button
                      whileTap={{ scale: 0.985 }}
                      type="button"
                      disabled={metrics.borrowBlocked}
                      onClick={() => setBorrowDrawerOpen((v) => !v)}
                      className="w-full rounded-2xl bg-obsidian py-3 text-sm font-semibold text-white shadow-float transition hover:bg-obsidian/90 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      {metrics.borrowBlocked
                        ? "Blocked by NAV Oracle Guard"
                        : `Pay $${borrowAmount || "0"} USDC from Credit Line`}
                    </motion.button>
                  </div>

                  {/* Live Animated Projected LTV Gauge */}
                  <div className="flex flex-col items-center justify-center rounded-2xl border border-hairline bg-canvas/70 p-5 md:col-span-5">
                    <LtvGauge
                      ltvBps={metrics.ltvBps}
                      previewLtvBps={metrics.postLtvBps}
                      maxLtvBps={metrics.maxLtvBps}
                      healthFactorBps={metrics.hfBps}
                      size={220}
                    />
                    <div className="mt-4 w-full space-y-1.5 border-t border-hairline pt-3 text-xs">
                      <div className="flex justify-between">
                        <span className="text-muted">Post-Payment Debt</span>
                        <span className="font-mono font-semibold tabular-nums">
                          {formatUsdFromToken(metrics.postDebt7, 7)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted">Collateral Untouched</span>
                        <span className="font-mono font-medium text-sage-700 tabular-nums">
                          {formatUnits(metrics.colShares, 7)} tTBILL
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                <CliDrawer
                  title="Borrow-to-Pay Execution Command (Stellar CLI)"
                  open={borrowDrawerOpen}
                  onToggle={() => setBorrowDrawerOpen((v) => !v)}
                  command={`stellar contract invoke --network testnet --source-account tenor-user --send=yes \\\n  --id ${c.creditRouter} \\\n  -- borrow_and_pay --user ${activeAccount} --borrow_amount ${metrics.borrow7.toString()} --recipient ${recipient}`}
                />
              </div>

              {/* Repay & Atomic Deleverage */}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="rounded-2xl border border-hairline bg-surface p-5 shadow-card space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="text-sm font-semibold">Repay Debt</h3>
                      <p className="text-xs text-muted">Never blocked—open even when Paused</p>
                    </div>
                    <span className="rounded-full border border-emerald-200 bg-sage-50 px-2.5 py-0.5 text-[10px] font-semibold uppercase text-sage-700">
                      Always Open
                    </span>
                  </div>
                  <input
                    type="number"
                    min="0"
                    value={repayAmount}
                    onChange={(e) => setRepayAmount(e.target.value)}
                    className="w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2.5 font-mono text-base font-semibold tabular-nums focus:border-ink focus:bg-surface focus:outline-none"
                  />
                  <CliDrawer
                    title="Show Repay CLI Command"
                    command={`stellar contract invoke --network testnet --source-account tenor-user --send=yes \\\n  --id ${c.creditRouter} \\\n  -- repay_debt --user ${activeAccount} --amount ${BigInt(Math.round((Number.parseFloat(repayAmount) || 0) * 1e7)).toString()}`}
                  />
                </div>

                <div className="rounded-2xl border border-hairline bg-surface p-5 shadow-card space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="text-sm font-semibold">1-Tx Atomic Deleverage</h3>
                      <p className="text-xs text-muted">
                        Withdraw tTBILL → redeem at NAV → repay Blend
                      </p>
                    </div>
                    <span className="rounded-full border border-hairline bg-canvas px-2.5 py-0.5 text-[10px] font-semibold uppercase text-muted">
                      Auto-Protect Path
                    </span>
                  </div>
                  <input
                    type="number"
                    min="0"
                    value={deleverageShares}
                    onChange={(e) => setDeleverageShares(e.target.value)}
                    className="w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2.5 font-mono text-base font-semibold tabular-nums focus:border-ink focus:bg-surface focus:outline-none"
                  />
                  <CliDrawer
                    title="Show Atomic Deleverage CLI Command"
                    command={`stellar contract invoke --network testnet --source-account tenor-user --send=yes \\\n  --id ${c.creditRouter} \\\n  -- atomic_deleverage --user ${activeAccount} --shares_to_redeem ${BigInt(Math.round((Number.parseFloat(deleverageShares) || 0) * 1e7)).toString()}`}
                  />
                </div>
              </div>
            </motion.div>
          )}

          {/* ============================================================== */}
          {/* TAB 5: ORACLE & GUARD (SIMULATOR + LIVE TESTNET + LIVE MAINNET)*/}
          {/* ============================================================== */}
          {tab === "oracle" && (
            <motion.div
              key="oracle"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.22, ease: "easeOut" }}
              className="space-y-6"
            >
              {/* Interactive Weekend & Divergence Simulator */}
              <OracleSimulator currentLtvBps={metrics.ltvBps} />

              {/* Live Testnet SEP-40 NAV Oracle Telemetry */}
              <div className="rounded-2xl border border-hairline bg-surface p-6 shadow-card space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-serif text-2xl tracking-tight">
                      Live Testnet <span className="font-mono text-lg">nav-oracle</span> (SEP-40)
                    </h2>
                    <p className="font-mono text-xs text-muted">
                      {data?.manifest.contracts.navOracle}
                    </p>
                  </div>
                  <GuardBadge status={data?.guardReport?.status} />
                </div>

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {[
                    {
                      label: "Accrued NAV (tTBILL)",
                      val: formatNavPrice(BigInt(data?.guardReport?.accrued_price ?? "0")),
                    },
                    {
                      label: "External Median",
                      val: data?.guardReport?.external_median
                        ? formatNavPrice(BigInt(data.guardReport.external_median))
                        : "—",
                    },
                    {
                      label: "Source Deviation",
                      val: `${data?.guardReport?.deviation_bps ?? 0} bps`,
                    },
                    {
                      label: "NAV Age · Feeds",
                      val: `${formatAge(BigInt(data?.guardReport?.nav_age_secs ?? "0"))} · ${data?.guardReport?.fresh_sources ?? 0}/${data?.guardReport?.total_sources ?? 0}`,
                    },
                  ].map((item) => (
                    <div
                      key={item.label}
                      className="rounded-xl border border-hairline bg-canvas p-3.5"
                    >
                      <span className="block text-[11px] text-muted">{item.label}</span>
                      <span className="mt-1 block font-mono text-sm font-semibold tabular-nums text-ink">
                        {item.val}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Live Stellar Mainnet Proof Table */}
              <div className="obsidian-vault vault-grid rounded-3xl p-6 text-white shadow-obsidian space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <Globe className="h-4 w-4 text-emerald-400" />
                      <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-emerald-300">
                        Live Stellar Mainnet Telemetry
                      </span>
                    </div>
                    <h2 className="mt-1 font-serif text-2xl tracking-tight text-white">
                      Why Daily RWA NAVs Break DeFi Lending
                    </h2>
                    <p className="mt-1 text-xs text-white/65">
                      Queried directly from <span className="font-mono">mainnet.sorobanrpc.com</span>
                      . Notice how institutional T-bills (<span className="font-mono">USDY</span>,{" "}
                      <span className="font-mono">deJTRSY</span>) sit hours stale between daily
                      publishes while <span className="font-mono">USDC</span> updates every few
                      minutes.
                    </p>
                  </div>
                </div>

                {data?.mainnetError ? (
                  <p className="rounded-xl border border-amber-400/30 bg-amber-500/15 p-3 text-xs text-amber-200">
                    Mainnet RPC temporarily unavailable: {data.mainnetError}
                  </p>
                ) : (
                  <div className="overflow-x-auto rounded-2xl border border-white/10 bg-black/25">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-white/10 text-white/50">
                          <th className="px-4 py-3 font-medium">Asset</th>
                          <th className="px-4 py-3 font-medium">Oracle</th>
                          <th className="px-4 py-3 font-medium">Scale</th>
                          <th className="px-4 py-3 font-medium">Live Price</th>
                          <th className="px-4 py-3 font-medium">Freshness</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/10">
                        {(data?.mainnetReadings ?? []).map((r, i) => {
                          const isStale = r.ageSecs > 3600;
                          return (
                            <tr key={`${r.symbol}-${r.provider}-${i}`}>
                              <td className="px-4 py-3 font-mono font-semibold text-white">
                                {r.symbol}
                              </td>
                              <td className="px-4 py-3 text-white/70">{r.provider}</td>
                              <td className="px-4 py-3 font-mono text-white/55">
                                {r.decimals} dec
                              </td>
                              <td className="px-4 py-3 font-mono font-medium tabular-nums text-white">
                                ${formatUnits(BigInt(r.price), r.decimals, 6)}
                              </td>
                              <td className="px-4 py-3">
                                <span
                                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-mono text-[11px] ${
                                    isStale
                                      ? "border border-amber-400/30 bg-amber-500/15 text-amber-200"
                                      : "border border-emerald-400/30 bg-emerald-500/15 text-emerald-200"
                                  }`}
                                >
                                  <span
                                    className={`h-1.5 w-1.5 rounded-full ${
                                      isStale ? "bg-amber-400" : "bg-emerald-400"
                                    }`}
                                  />
                                  {formatAge(r.ageSecs)}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </main>
    </div>
  );
}
