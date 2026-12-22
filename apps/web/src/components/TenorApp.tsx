"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, MotionConfig, motion } from "framer-motion";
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
import { YieldSparkline } from "./YieldSparkline";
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

function LoadingSkeleton() {
  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 pt-8 sm:px-6" aria-busy="true" aria-label="Loading vault data">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="h-[340px] animate-pulse rounded-2xl border border-hairline bg-surface lg:col-span-7" />
        <div className="h-[340px] animate-pulse rounded-2xl border border-hairline bg-surface lg:col-span-5" />
      </div>
      <div className="h-[220px] animate-pulse rounded-2xl border border-hairline bg-surface" />
    </div>
  );
}

export function TenorApp() {
  const [tab, setTab] = useState<TabId>("home");
  const [accountInput, setAccountInput] = useState<string>("");
  const [activeAccount, setActiveAccount] = useState<string>("");
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  const [data, setData] = useState<TenorStatePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Passkey wallet state
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const [passkeyMsg, setPasskeyMsg] = useState<string | null>(null);
  const [passkeyContractId, setPasskeyContractId] = useState<string | null>(null);

  // Virtual deposit pockets
  const [customPockets, setCustomPockets] = useState<Array<{ id: bigint; label: string }>>([]);
  const [selectedPocketId, setSelectedPocketId] = useState<bigint>(1n);

  // Interactive Save / Credit / Repay inputs
  const [saveAmount, setSaveAmount] = useState("250");
  const [saveDrawerOpen, setSaveDrawerOpen] = useState(false);
  const [borrowAmount, setBorrowAmount] = useState("150");
  const [borrowDrawerOpen, setBorrowDrawerOpen] = useState(false);
  const [recipient, setRecipient] = useState("");
  const [repayAmount, setRepayAmount] = useState("100");
  const [deleverageShares, setDeleverageShares] = useState("100");

  // Escape & outside-click dismissal for Account popover
  useEffect(() => {
    if (!accountMenuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setAccountMenuOpen(false);
    };
    const onClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setAccountMenuOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onClick);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onClick);
    };
  }, [accountMenuOpen]);

  const fetchState = useCallback(async (acct?: string, isManual = false) => {
    try {
      if (isManual) setRefreshing(true);
      const q = acct ? `?account=${encodeURIComponent(acct)}` : "";
      const res = await fetch(`/api/state${q}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`Unable to reach state API (HTTP ${res.status})`);
      const json = (await res.json()) as TenorStatePayload;
      setData(json);
      setActiveAccount(json.account);
      setAccountInput((prev) => prev || json.account);
      setRecipient((prev) => prev || json.manifest.accounts.merchant);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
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
          ? `Passkey vault ready: ${shortenAddress(res.contractId)}`
          : `Connected passkey vault: ${shortenAddress(res.contractId)}`,
      );
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg.toLowerCase().includes("abort") || msg.toLowerCase().includes("cancel")) {
        // User declined prompt — return to idle cleanly
        setPasskeyMsg(null);
      } else {
        setPasskeyMsg(msg);
      }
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

  const c = data?.manifest.contracts;

  return (
    <MotionConfig reducedMotion="user">
      <div className="relative min-h-screen bg-base pb-20 text-ink">
        {/* Subtle top atmospheric glow on a dedicated non-interactive layer */}
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-x-0 top-0 h-[420px] bg-[radial-gradient(ellipse_60%_50%_at_50%_-10%,rgba(16,185,129,0.11),transparent)]"
        />

        {/* Slim Sticky Navigation Header */}
        <header className="sticky top-0 z-30 border-b border-hairline bg-base/85 backdrop-blur-xl">
          <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
            {/* Brand Mark */}
            <button
              type="button"
              onClick={() => setTab("home")}
              className="flex min-h-[40px] shrink-0 items-center gap-2.5 rounded-lg pr-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-hairline-strong bg-surface font-serif text-xl text-ink">
                T
              </span>
              <span className="font-serif text-2xl tracking-tight text-ink">Tenor</span>
              <span className="hidden whitespace-nowrap rounded-full border border-hairline bg-surface px-2 py-0.5 text-[11px] font-medium text-muted sm:inline-block">
                Protocol 30
              </span>
            </button>

            {/* Centered Segmented Navigation (Desktop) */}
            <nav
              aria-label="Primary"
              className="hidden items-center gap-1 rounded-full border border-hairline bg-surface p-1 md:flex"
            >
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTab(item.id)}
                    aria-current={active ? "page" : undefined}
                    className={`relative flex min-h-[34px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-xs font-medium transition-colors duration-100 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                      active ? "text-base" : "text-muted hover:text-ink"
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="tenorNavPill"
                        className="absolute inset-0 rounded-full bg-ink"
                        transition={{ type: "spring", stiffness: 450, damping: 34 }}
                      />
                    )}
                    <Icon className="relative z-10 h-3.5 w-3.5 -translate-y-px" aria-hidden="true" />
                    <span className="relative z-10">{item.label}</span>
                  </button>
                );
              })}
            </nav>

            {/* Right Controls */}
            <div ref={menuRef} className="relative flex shrink-0 items-center gap-2">
              <div className="hidden lg:block">
                <GuardBadge status={data?.guardReport?.status} />
              </div>

              <button
                type="button"
                aria-expanded={accountMenuOpen}
                aria-haspopup="dialog"
                onClick={() => setAccountMenuOpen((o) => !o)}
                className="inline-flex min-h-[40px] shrink-0 items-center gap-2 whitespace-nowrap rounded-full border border-hairline bg-surface px-3.5 text-xs font-medium text-ink transition-colors duration-100 ease-out hover:border-hairline-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
              >
                <span className="h-2 w-2 rounded-full bg-emerald-400" aria-hidden="true" />
                <span className="font-mono">
                  {activeAccount ? shortenAddress(activeAccount, 4, 4) : "Loading..."}
                </span>
                <ChevronDown
                  aria-hidden="true"
                  className={`h-3.5 w-3.5 text-muted transition-transform duration-150 ease-out ${
                    accountMenuOpen ? "rotate-180" : ""
                  }`}
                />
              </button>

              <button
                type="button"
                onClick={() => void fetchState(activeAccount, true)}
                aria-label="Refresh live Stellar RPC state"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-hairline bg-surface text-muted transition-colors duration-100 ease-out hover:border-hairline-strong hover:text-ink active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
              >
                <RefreshCw
                  aria-hidden="true"
                  className={`h-4 w-4 ${refreshing ? "animate-spin text-emerald-400" : ""}`}
                />
              </button>

              {/* Account & Passkey Popover */}
              <AnimatePresence>
                {accountMenuOpen && (
                  <motion.div
                    role="dialog"
                    aria-label="Vault identity settings"
                    initial={{ opacity: 0, y: 6, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 4, scale: 0.98 }}
                    transition={{ duration: 0.15, ease: [0, 0, 0.2, 1] }}
                    className="card-specular absolute right-0 top-12 z-40 w-80 rounded-2xl border border-hairline-strong bg-elevated p-4 shadow-2xl space-y-4"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium uppercase tracking-wider text-muted">
                        Vault Identity
                      </span>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                          data?.isAllowedHolder
                            ? "bg-emerald-500/15 text-emerald-300"
                            : "bg-amber-500/15 text-amber-300"
                        }`}
                      >
                        {data?.isAllowedHolder ? "Allowlisted" : "Not Listed"}
                      </span>
                    </div>

                    <div className="rounded-xl border border-hairline bg-base p-3 font-mono text-xs break-all text-ink">
                      {activeAccount}
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={passkeyBusy}
                        aria-busy={passkeyBusy}
                        onClick={() => void handlePasskey("create")}
                        className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-ink px-3 text-xs font-semibold text-base transition-transform duration-100 ease-out hover:opacity-90 active:scale-95 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                      >
                        <Fingerprint className="h-3.5 w-3.5" aria-hidden="true" />
                        {passkeyBusy ? "Prompting..." : "New Passkey"}
                      </button>
                      <button
                        type="button"
                        disabled={passkeyBusy}
                        onClick={() => void handlePasskey("connect")}
                        className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-hairline bg-surface px-3 text-xs font-semibold text-ink transition-colors duration-100 ease-out hover:border-hairline-strong active:scale-95 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                      >
                        <Wallet className="h-3.5 w-3.5" aria-hidden="true" />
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
                      className="space-y-2 border-t border-hairline pt-3"
                    >
                      <label htmlFor="inspect-account" className="block text-xs text-muted">
                        Inspect any Testnet G... or C... address
                      </label>
                      <div className="flex gap-2">
                        <input
                          id="inspect-account"
                          type="text"
                          autoComplete="off"
                          value={accountInput}
                          onChange={(e) => setAccountInput(e.target.value)}
                          placeholder="G... or C..."
                          className="min-h-[40px] w-full rounded-xl border border-hairline bg-base px-3 font-mono text-xs text-ink placeholder:text-subtle focus-visible:border-emerald-400 focus-visible:outline-none"
                        />
                        <button
                          type="submit"
                          className="min-h-[40px] rounded-xl bg-surface border border-hairline px-3.5 text-xs font-semibold text-ink hover:border-hairline-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                        >
                          Load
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
                        className="w-full text-center text-xs font-medium text-emerald-300 underline hover:text-emerald-200"
                      >
                        Reset to live funded demo account
                      </button>
                    )}

                    {passkeyMsg && (
                      <p className="rounded-xl border border-hairline bg-base p-2.5 text-xs text-muted">
                        {passkeyMsg}
                      </p>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>

          {/* Mobile Horizontal Nav */}
          <nav
            aria-label="Mobile navigation"
            className="no-scrollbar flex gap-1.5 overflow-x-auto px-4 pb-3 md:hidden"
          >
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  aria-current={active ? "page" : undefined}
                  className={`flex min-h-[38px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-xs font-medium transition-colors duration-100 ease-out ${
                    active
                      ? "bg-ink text-base"
                      : "border border-hairline bg-surface text-muted"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  {item.label}
                </button>
              );
            })}
          </nav>
        </header>

        {/* Main Content */}
        {loading ? (
          <LoadingSkeleton />
        ) : (
          <main className="relative z-10 mx-auto max-w-6xl px-4 pt-8 sm:px-6">
            {error && (
              <div
                role="alert"
                className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-200"
              >
                <span>{error}</span>
                <button
                  type="button"
                  onClick={() => void fetchState(activeAccount || undefined, true)}
                  className="rounded-lg border border-red-400/30 bg-red-500/20 px-3 py-1.5 text-xs font-semibold text-red-100 hover:bg-red-500/30"
                >
                  Retry
                </button>
              </div>
            )}

            <AnimatePresence mode="wait">
              {/* ============================================================ */}
              {/* TAB 1: OVERVIEW (Asymmetric 7/5 Private Treasury Bento)      */}
              {/* ============================================================ */}
              {tab === "home" && (
                <motion.div
                  key="home"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.2, ease: [0, 0, 0.2, 1] }}
                  className="space-y-6"
                >
                  <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                    {/* Left 7 Cols: Primary Treasury Balance Sheet + Sparkline */}
                    <section className="card-specular relative overflow-hidden rounded-2xl border border-hairline bg-surface p-6 sm:p-7 lg:col-span-7 flex flex-col justify-between gap-6">
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-emerald-500/10 blur-3xl"
                      />

                      <div className="relative z-10 space-y-5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-300">
                            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                            4.50% APY · Tokenized U.S. T-Bills
                          </span>
                          <span className="font-mono text-xs text-muted tabular-nums">
                            NAV {formatNavPrice(metrics.nav14)}
                          </span>
                        </div>

                        <div>
                          <p className="text-xs font-medium uppercase tracking-[0.16em] text-muted">
                            Treasury Savings Collateral
                          </p>
                          <div className="mt-1.5">
                            <YieldTicker baseUsd7={metrics.colUsd7} aprBps={450} />
                          </div>
                          <p className="mt-1.5 font-mono text-xs text-muted tabular-nums">
                            {formatUnits(metrics.colShares, 7)} tTBILL supplied in Blend v2 · Wallet{" "}
                            {formatUnits(metrics.walletUsdc, 7)} USDC
                          </p>
                        </div>

                        {/* Interactive Yield Trajectory Sparkline */}
                        <YieldSparkline principalUsd={Number(metrics.colUsd7) / 1e7} aprBps={450} />
                      </div>

                      {/* Hairline-divided KPI strip + Actions */}
                      <div className="relative z-10 space-y-5 border-t border-hairline pt-5">
                        <div className="grid grid-cols-3 divide-x divide-hairline">
                          <div className="pr-3 sm:pr-4">
                            <span className="block whitespace-nowrap text-xs text-muted">
                              Net Equity
                            </span>
                            <span className="mt-0.5 block font-mono text-base font-semibold tabular-nums text-ink sm:text-lg">
                              {formatUsdFromToken(metrics.netEquity7, 7)}
                            </span>
                          </div>
                          <div className="px-3 sm:px-4">
                            <span className="block whitespace-nowrap text-xs text-muted">
                              Debt
                            </span>
                            <span className="mt-0.5 block font-mono text-base font-semibold tabular-nums text-ink sm:text-lg">
                              {formatUsdFromToken(metrics.debtUsdc, 7)}
                            </span>
                          </div>
                          <div className="pl-3 sm:pl-4">
                            <span className="block whitespace-nowrap text-xs text-muted">
                              Credit Left
                            </span>
                            <span className="mt-0.5 block font-mono text-base font-semibold tabular-nums text-emerald-300 sm:text-lg">
                              {formatUsdFromToken(metrics.maxAddBorrow, 7)}
                            </span>
                          </div>
                        </div>

                        <div className="flex flex-wrap gap-2.5">
                          <button
                            type="button"
                            onClick={() => setTab("spend")}
                            className="inline-flex min-h-[42px] items-center gap-2 rounded-full bg-ink px-5 text-xs font-semibold text-base transition-transform duration-100 ease-out hover:opacity-90 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
                          >
                            <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                            Borrow-to-Pay
                          </button>
                          <button
                            type="button"
                            onClick={() => setTab("save")}
                            className="inline-flex min-h-[42px] items-center gap-2 rounded-full border border-hairline-strong bg-elevated px-5 text-xs font-semibold text-ink transition-colors duration-100 ease-out hover:bg-white/[0.08] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                          >
                            <PiggyBank className="h-4 w-4" aria-hidden="true" />
                            Save USDC
                          </button>
                          <button
                            type="button"
                            onClick={() => setTab("receive")}
                            className="inline-flex min-h-[42px] items-center gap-2 rounded-full border border-hairline bg-base px-4 text-xs font-medium text-muted transition-colors duration-100 ease-out hover:border-hairline-strong hover:text-ink active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                          >
                            <ArrowDownLeft className="h-4 w-4" aria-hidden="true" />
                            Virtual W-Pass
                          </button>
                        </div>
                      </div>
                    </section>

                    {/* Right 5 Cols: Live Credit & Risk Instrument Panel */}
                    <section className="card-specular flex flex-col justify-between rounded-2xl border border-hairline bg-surface p-6 lg:col-span-5 space-y-5">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <h2 className="text-sm font-semibold text-ink">Credit Line &amp; Risk</h2>
                          <p className="text-xs text-muted">Guarded by SEP-40 nav-oracle</p>
                        </div>
                        <GuardBadge status={data?.guardReport?.status} />
                      </div>

                      <div className="flex justify-center rounded-xl border border-hairline bg-base py-5">
                        <LtvGauge
                          ltvBps={metrics.ltvBps}
                          maxLtvBps={metrics.maxLtvBps}
                          healthFactorBps={metrics.hfBps}
                          size={232}
                        />
                      </div>

                      {/* Dense Guardrails Summary Rows (Bloomberg/Mercury density) */}
                      <div className="divide-y divide-hairline rounded-xl border border-hairline bg-elevated/60 text-xs">
                        <div className="flex items-center justify-between px-4 py-3">
                          <span className="inline-flex items-center gap-2 text-muted">
                            <ShieldCheck className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                            Delegated Auto-Protect (P27)
                          </span>
                          <span className="font-mono font-medium text-ink">
                            &lt;1.15x · 25%/day
                          </span>
                        </div>
                        <div className="flex items-center justify-between px-4 py-3">
                          <span className="inline-flex items-center gap-2 text-muted">
                            <ShieldAlert className="h-4 w-4 text-amber-400" aria-hidden="true" />
                            Regulated RWA Flags
                          </span>
                          <span className="font-mono text-amber-300">
                            Allowlist · Clawback
                          </span>
                        </div>
                        <div className="flex items-center justify-between px-4 py-3">
                          <span className="text-muted">USDC Feed (Reflector Testnet)</span>
                          <span className="font-mono font-medium tabular-nums text-ink">
                            {formatNavPrice(metrics.usdc14, 14, 4)}
                          </span>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => setTab("oracle")}
                        className="inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl border border-hairline bg-base text-xs font-medium text-muted transition-colors duration-100 ease-out hover:border-hairline-strong hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                      >
                        <Activity className="h-3.5 w-3.5" aria-hidden="true" />
                        Open Oracle Telemetry &amp; Weekend Simulator
                      </button>
                    </section>
                  </div>

                  {/* Bottom Full-Width: Crisp Financial Ledger of Verified Testnet Proof */}
                  <section className="card-specular rounded-2xl border border-hairline bg-surface p-6 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h2 className="font-serif text-2xl tracking-tight text-ink">
                          Verified Testnet Execution Ledger
                        </h2>
                        <p className="text-xs text-muted">
                          Every guard transition &amp; atomic flow confirmed on Protocol 30 Testnet
                        </p>
                      </div>
                      {c && (
                        <a
                          href={`https://stellar.expert/explorer/testnet/contract/${c.blendPool}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-hairline bg-elevated px-3.5 text-xs font-medium text-ink transition-colors duration-100 ease-out hover:border-hairline-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                        >
                          Blend v2 Pool
                          <ExternalLink className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
                        </a>
                      )}
                    </div>

                    {Object.keys(data?.scenarios ?? {}).length === 0 ? (
                      <div className="rounded-xl border border-hairline bg-base p-6 text-center text-xs text-muted">
                        No scenario runs logged yet. Run{" "}
                        <span className="font-mono text-ink">pnpm scenarios</span> to replay all 5
                        on-chain flows.
                      </div>
                    ) : (
                      <div className="divide-y divide-hairline overflow-x-auto">
                        {Object.entries(data?.scenarios ?? {}).map(([key, entry]) => {
                          const isReject = entry.status.includes("REJECTED");
                          return (
                            <div
                              key={key}
                              className="flex flex-wrap items-center justify-between gap-3 py-3.5 text-xs"
                            >
                              <div className="flex min-w-0 items-start gap-3">
                                <span
                                  aria-hidden="true"
                                  className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${
                                    isReject ? "bg-amber-400" : "bg-emerald-400"
                                  }`}
                                />
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-semibold text-ink">
                                      {SCENARIO_LABELS[key] ?? key}
                                    </span>
                                    <span
                                      className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ${
                                        isReject
                                          ? "border border-amber-500/30 bg-amber-500/10 text-amber-300"
                                          : "border border-emerald-500/25 bg-emerald-500/10 text-emerald-300"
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
                                  className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-lg border border-hairline bg-base px-3 font-mono text-xs text-ink transition-colors duration-100 ease-out hover:border-hairline-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                                >
                                  {entry.txHash.slice(0, 8)}...
                                  <ExternalLink className="h-3 w-3 text-muted" aria-hidden="true" />
                                </a>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                </motion.div>
              )}

              {/* ============================================================ */}
              {/* TAB 2: RECEIVE (PROTOCOL 30 BELL W VIRTUAL PASS)             */}
              {/* ============================================================ */}
              {tab === "receive" && (
                <motion.div
                  key="receive"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.2, ease: [0, 0, 0.2, 1] }}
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

              {/* ============================================================ */}
              {/* TAB 3: SAVE & EARN                                           */}
              {/* ============================================================ */}
              {tab === "save" && c && (
                <motion.div
                  key="save"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.2, ease: [0, 0, 0.2, 1] }}
                  className="mx-auto max-w-2xl"
                >
                  <div className="card-specular rounded-2xl border border-hairline bg-surface p-6 sm:p-8 space-y-6">
                    <div>
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-3 py-0.5 text-xs font-medium text-emerald-300">
                        4.50% Stated APY · 1-Tx Atomic Deposit
                      </span>
                      <h2 className="mt-2.5 font-serif text-3xl tracking-tight text-ink">
                        Save into Treasury Collateral
                      </h2>
                      <p className="mt-1 text-sm text-muted">
                        Converts USDC into <span className="font-mono text-ink">tTBILL</span> at
                        live <span className="font-mono text-ink">nav-oracle</span> pricing and
                        supplies it into Blend v2 in one transaction.
                      </p>
                    </div>

                    <div className="rounded-xl border border-hairline bg-base p-5 space-y-3">
                      <div className="flex items-center justify-between text-xs text-muted">
                        <label htmlFor="save-amount-input" className="font-medium">
                          Amount to deposit
                        </label>
                        <span className="font-mono tabular-nums">
                          Wallet: {formatUnits(metrics.walletUsdc, 7)} USDC
                        </span>
                      </div>
                      <div className="flex items-baseline gap-2">
                        <span className="font-serif text-4xl text-muted" aria-hidden="true">
                          $
                        </span>
                        <input
                          id="save-amount-input"
                          type="number"
                          inputMode="decimal"
                          min="0"
                          step="10"
                          value={saveAmount}
                          onChange={(e) => setSaveAmount(e.target.value)}
                          className="w-full bg-transparent font-mono text-4xl font-semibold tracking-tight tabular-nums text-ink focus:outline-none"
                        />
                        <span className="shrink-0 rounded-full border border-hairline bg-elevated px-3 py-1 text-xs font-semibold text-ink">
                          USDC
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-2 pt-1">
                        {["100", "250", "500", "1000"].map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => setSaveAmount(preset)}
                            className={`min-h-[34px] rounded-full border px-3.5 font-mono text-xs transition-colors duration-100 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                              saveAmount === preset
                                ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-200"
                                : "border-hairline bg-surface text-muted hover:border-hairline-strong hover:text-ink"
                            }`}
                          >
                            ${preset}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="divide-y divide-hairline rounded-xl border border-hairline bg-elevated/50 text-xs">
                      <div className="flex justify-between px-4 py-3">
                        <span className="text-muted">Live Accrued NAV</span>
                        <span className="font-mono font-medium tabular-nums text-ink">
                          {formatNavPrice(metrics.nav14)}
                        </span>
                      </div>
                      <div className="flex justify-between px-4 py-3">
                        <span className="text-muted">Estimated Shares Minted</span>
                        <span className="font-mono font-semibold tabular-nums text-ink">
                          {formatUnits(metrics.estShares7, 7)} tTBILL
                        </span>
                      </div>
                      <div className="flex justify-between px-4 py-3">
                        <span className="text-muted">Projected Annual Yield (4.50%)</span>
                        <span className="font-mono font-semibold tabular-nums text-emerald-300">
                          +${metrics.estAnnualYieldUsd.toFixed(2)} / yr
                        </span>
                      </div>
                      <div className="flex justify-between px-4 py-3">
                        <span className="text-muted">Holder Allowlist Gate</span>
                        <span
                          className={
                            data?.isAllowedHolder
                              ? "font-semibold text-emerald-300"
                              : "font-semibold text-red-300"
                          }
                        >
                          {data?.isAllowedHolder ? "Approved" : "Blocked (Not Allowlisted)"}
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => setSaveDrawerOpen((v) => !v)}
                      className="min-h-[48px] w-full rounded-full bg-ink text-sm font-semibold text-base transition-transform duration-100 ease-out hover:opacity-90 active:scale-[0.985] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
                    >
                      Deposit ${saveAmount || "0"} &amp; Earn 4.50% APY
                    </button>

                    <CliDrawer
                      title="Testnet Execution Command (Stellar CLI)"
                      open={saveDrawerOpen}
                      onToggle={() => setSaveDrawerOpen((v) => !v)}
                      command={`stellar contract invoke --network testnet --source-account tenor-user --send=yes \\\n  --id ${c.creditRouter} \\\n  -- deposit_and_collateralize --user ${activeAccount} --usdc_amount ${metrics.save7.toString()}`}
                    />
                  </div>
                </motion.div>
              )}

              {/* ============================================================ */}
              {/* TAB 4: CREDIT (BORROW-TO-PAY, REPAY, AUTO-PROTECT)           */}
              {/* ============================================================ */}
              {tab === "spend" && c && (
                <motion.div
                  key="spend"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.2, ease: [0, 0, 0.2, 1] }}
                  className="space-y-6"
                >
                  <div className="card-specular rounded-2xl border border-hairline bg-surface p-6 sm:p-7 space-y-6">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h2 className="font-serif text-3xl tracking-tight text-ink">
                          Borrow-to-Pay Without Selling
                        </h2>
                        <p className="mt-1 text-sm text-muted">
                          Draws USDC from Blend v2 directly to the payee while your T-bill
                          collateral keeps earning yield.
                        </p>
                      </div>
                      <GuardBadge status={data?.guardReport?.status} />
                    </div>

                    <div className="grid grid-cols-1 items-center gap-6 lg:grid-cols-12">
                      <div className="space-y-4 lg:col-span-7">
                        <div className="space-y-1.5">
                          <label htmlFor="recipient-input" className="block text-xs font-medium text-muted">
                            Recipient Stellar address (G..., C..., or Bell W...)
                          </label>
                          <input
                            id="recipient-input"
                            type="text"
                            autoComplete="off"
                            value={recipient}
                            onChange={(e) => setRecipient(e.target.value)}
                            className="min-h-[44px] w-full rounded-xl border border-hairline bg-base px-3.5 font-mono text-xs text-ink focus-visible:border-emerald-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/30"
                          />
                        </div>

                        <div className="rounded-xl border border-hairline bg-base p-4 space-y-3">
                          <div className="flex items-center justify-between text-xs text-muted">
                            <label htmlFor="borrow-amount-input" className="font-medium">
                              Payment amount
                            </label>
                            <span className="font-mono tabular-nums">
                              Max safe: {formatUsdFromToken(metrics.maxAddBorrow, 7)}
                            </span>
                          </div>
                          <div className="flex items-baseline gap-2">
                            <span className="font-serif text-3xl text-muted" aria-hidden="true">
                              $
                            </span>
                            <input
                              id="borrow-amount-input"
                              type="number"
                              inputMode="decimal"
                              min="0"
                              step="10"
                              value={borrowAmount}
                              onChange={(e) => setBorrowAmount(e.target.value)}
                              className="w-full bg-transparent font-mono text-3xl font-semibold tabular-nums text-ink focus:outline-none"
                            />
                            <span className="text-xs font-semibold text-muted">USDC</span>
                          </div>
                          <div className="flex flex-wrap gap-2">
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
                                className="min-h-[32px] rounded-full border border-hairline bg-surface px-3 text-xs font-medium text-muted transition-colors duration-100 ease-out hover:border-hairline-strong hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                              >
                                {chip.label}
                              </button>
                            ))}
                          </div>
                        </div>

                        {metrics.borrowBlocked && (
                          <div
                            role="alert"
                            className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs font-medium text-red-200"
                          >
                            {data?.guardReport?.status === "Paused"
                              ? "On-chain guard Paused: new borrows revert with RouterError::BorrowsPaused (#3)."
                              : `Exceeds active ${formatBpsPercent(metrics.maxLtvBps, 0)} guarded LTV cap: reverts with RouterError::ExceedsGuardedLtv (#4).`}
                          </div>
                        )}

                        <button
                          type="button"
                          disabled={metrics.borrowBlocked}
                          onClick={() => setBorrowDrawerOpen((v) => !v)}
                          className="min-h-[46px] w-full rounded-full bg-ink text-sm font-semibold text-base transition-transform duration-100 ease-out hover:opacity-90 active:scale-[0.985] disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
                        >
                          {metrics.borrowBlocked
                            ? "Blocked by NAV Oracle Guard"
                            : `Pay $${borrowAmount || "0"} USDC from Credit Line`}
                        </button>
                      </div>

                      <div className="flex flex-col items-center justify-center rounded-xl border border-hairline bg-base p-5 lg:col-span-5">
                        <LtvGauge
                          ltvBps={metrics.ltvBps}
                          previewLtvBps={metrics.postLtvBps}
                          maxLtvBps={metrics.maxLtvBps}
                          healthFactorBps={metrics.hfBps}
                          size={224}
                        />
                        <div className="mt-4 w-full space-y-2 border-t border-hairline pt-3 text-xs">
                          <div className="flex justify-between">
                            <span className="text-muted">Post-Payment Debt</span>
                            <span className="font-mono font-semibold tabular-nums text-ink">
                              {formatUsdFromToken(metrics.postDebt7, 7)}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-muted">Collateral Untouched</span>
                            <span className="font-mono font-medium tabular-nums text-emerald-300">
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
                  <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                    <div className="card-specular rounded-2xl border border-hairline bg-surface p-6 space-y-4">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <h3 className="text-sm font-semibold text-ink">Repay Debt</h3>
                          <p className="text-xs text-muted">Always open—never blocked by oracle pause</p>
                        </div>
                        <span className="whitespace-nowrap rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-0.5 text-xs font-medium text-emerald-300">
                          Always Open
                        </span>
                      </div>
                      <div className="space-y-1.5">
                        <label htmlFor="repay-amount" className="block text-xs text-muted">
                          USDC amount to repay
                        </label>
                        <input
                          id="repay-amount"
                          type="number"
                          inputMode="decimal"
                          min="0"
                          value={repayAmount}
                          onChange={(e) => setRepayAmount(e.target.value)}
                          className="min-h-[44px] w-full rounded-xl border border-hairline bg-base px-3.5 font-mono text-base font-semibold tabular-nums text-ink focus-visible:border-emerald-400 focus-visible:outline-none"
                        />
                      </div>
                      <CliDrawer
                        title="Show Repay CLI Command"
                        command={`stellar contract invoke --network testnet --source-account tenor-user --send=yes \\\n  --id ${c.creditRouter} \\\n  -- repay_debt --user ${activeAccount} --amount ${BigInt(Math.round((Number.parseFloat(repayAmount) || 0) * 1e7)).toString()}`}
                      />
                    </div>

                    <div className="card-specular rounded-2xl border border-hairline bg-surface p-6 space-y-4">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <h3 className="text-sm font-semibold text-ink">1-Tx Atomic Deleverage</h3>
                          <p className="text-xs text-muted">
                            Withdraw tTBILL → redeem at NAV → repay Blend
                          </p>
                        </div>
                        <span className="whitespace-nowrap rounded-full border border-hairline bg-elevated px-2.5 py-0.5 text-xs font-medium text-muted">
                          Auto-Protect Path
                        </span>
                      </div>
                      <div className="space-y-1.5">
                        <label htmlFor="deleverage-shares" className="block text-xs text-muted">
                          tTBILL shares to redeem
                        </label>
                        <input
                          id="deleverage-shares"
                          type="number"
                          inputMode="decimal"
                          min="0"
                          value={deleverageShares}
                          onChange={(e) => setDeleverageShares(e.target.value)}
                          className="min-h-[44px] w-full rounded-xl border border-hairline bg-base px-3.5 font-mono text-base font-semibold tabular-nums text-ink focus-visible:border-emerald-400 focus-visible:outline-none"
                        />
                      </div>
                      <CliDrawer
                        title="Show Atomic Deleverage CLI Command"
                        command={`stellar contract invoke --network testnet --source-account tenor-user --send=yes \\\n  --id ${c.creditRouter} \\\n  -- atomic_deleverage --user ${activeAccount} --shares_to_redeem ${BigInt(Math.round((Number.parseFloat(deleverageShares) || 0) * 1e7)).toString()}`}
                      />
                    </div>
                  </div>
                </motion.div>
              )}

              {/* ============================================================ */}
              {/* TAB 5: ORACLE & GUARD                                        */}
              {/* ============================================================ */}
              {tab === "oracle" && (
                <motion.div
                  key="oracle"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.2, ease: [0, 0, 0.2, 1] }}
                  className="space-y-6"
                >
                  <OracleSimulator currentLtvBps={metrics.ltvBps} />

                  {/* Live Testnet nav-oracle telemetry */}
                  <section className="card-specular rounded-2xl border border-hairline bg-surface p-6 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="font-serif text-2xl tracking-tight text-ink">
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
                          className="rounded-xl border border-hairline bg-base p-4"
                        >
                          <span className="block text-xs text-muted">{item.label}</span>
                          <span className="mt-1 block font-mono text-sm font-semibold tabular-nums text-ink">
                            {item.val}
                          </span>
                        </div>
                      ))}
                    </div>
                  </section>

                  {/* Live Stellar Mainnet Verification */}
                  <section className="card-specular rounded-2xl border border-hairline bg-surface p-6 space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-emerald-300">
                          <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                          Live Stellar Mainnet Feeds
                        </div>
                        <h2 className="mt-1 font-serif text-2xl tracking-tight text-ink">
                          Why Daily RWA NAVs Break DeFi Lending
                        </h2>
                        <p className="mt-1 text-xs leading-relaxed text-muted max-w-prose">
                          Queried directly from{" "}
                          <span className="font-mono text-ink">mainnet.sorobanrpc.com</span>.
                          Institutional T-bills (<span className="font-mono text-ink">USDY</span>,{" "}
                          <span className="font-mono text-ink">deJTRSY</span>) sit hours stale
                          between daily publishes while{" "}
                          <span className="font-mono text-ink">USDC</span> updates continuously.
                        </p>
                      </div>
                    </div>

                    {data?.mainnetError ? (
                      <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs text-amber-200">
                        Mainnet RPC temporarily unavailable: {data.mainnetError}
                      </p>
                    ) : (
                      <div className="overflow-x-auto rounded-xl border border-hairline bg-base">
                        <table className="w-full text-left text-xs">
                          <thead>
                            <tr className="border-b border-hairline text-muted">
                              <th className="px-4 py-3 font-medium">Asset</th>
                              <th className="px-4 py-3 font-medium">Oracle</th>
                              <th className="px-4 py-3 font-medium">Decimals</th>
                              <th className="px-4 py-3 font-medium">Live Price</th>
                              <th className="px-4 py-3 font-medium">Last Updated</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-hairline">
                            {(data?.mainnetReadings ?? []).map((r, i) => {
                              const isStale = r.ageSecs > 3600;
                              return (
                                <tr key={`${r.symbol}-${r.provider}-${i}`}>
                                  <td className="px-4 py-3 font-mono font-semibold text-ink">
                                    {r.symbol}
                                  </td>
                                  <td className="px-4 py-3 text-muted">{r.provider}</td>
                                  <td className="px-4 py-3 font-mono text-muted">
                                    {r.decimals} dec
                                  </td>
                                  <td className="px-4 py-3 font-mono font-medium tabular-nums text-ink">
                                    ${formatUnits(BigInt(r.price), r.decimals, 6)}
                                  </td>
                                  <td className="px-4 py-3">
                                    <span
                                      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 font-mono text-xs ${
                                        isStale
                                          ? "border border-amber-500/30 bg-amber-500/10 text-amber-300"
                                          : "border border-emerald-500/25 bg-emerald-500/10 text-emerald-300"
                                      }`}
                                    >
                                      <span
                                        aria-hidden="true"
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
                  </section>
                </motion.div>
              )}
            </AnimatePresence>
          </main>
        )}
      </div>
    </MotionConfig>
  );
}
