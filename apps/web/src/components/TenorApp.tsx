"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  Copy,
  ExternalLink,
  Fingerprint,
  Home,
  Info,
  PiggyBank,
  Plus,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Wallet,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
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
import { GuardBadge } from "./GuardBadge";

type TabId = "home" | "receive" | "save" | "spend" | "oracle";

function CopyButton({ value, label }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const onCopy = async () => {
    await navigator.clipboard.writeText(value);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };
  return (
    <button
      type="button"
      onClick={onCopy}
      className="inline-flex items-center gap-1 rounded-md border border-hairline bg-surface px-2 py-1 text-xs font-medium text-muted transition hover:border-ink/30 hover:text-ink"
    >
      {copied ? <Check className="h-3.5 w-3.5 text-emerald-700" /> : <Copy className="h-3.5 w-3.5" />}
      {label ?? (copied ? "Copied" : "Copy")}
    </button>
  );
}

export function TenorApp() {
  const [tab, setTab] = useState<TabId>("home");
  const [accountInput, setAccountInput] = useState<string>("");
  const [activeAccount, setActiveAccount] = useState<string>("");
  const [data, setData] = useState<TenorStatePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Passkey wallet state
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const [passkeyMsg, setPasskeyMsg] = useState<string | null>(null);
  const [passkeyContractId, setPasskeyContractId] = useState<string | null>(null);

  // Receive (Bell W virtual accounts)
  const [customPockets, setCustomPockets] = useState<Array<{ id: bigint; label: string }>>([]);
  const [newPocketLabel, setNewPocketLabel] = useState("");
  const [selectedPocketId, setSelectedPocketId] = useState<bigint>(1n);

  // Save / Spend / Repay inputs
  const [saveAmount, setSaveAmount] = useState("250");
  const [borrowAmount, setBorrowAmount] = useState("150");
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
      await fetchState(res.contractId, true);
      setPasskeyMsg(
        res.mode === "created"
          ? `Passkey smart account created: ${shortenAddress(res.contractId)}`
          : `Connected passkey smart account: ${shortenAddress(res.contractId)}`,
      );
    } catch (e) {
      setPasskeyMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setPasskeyBusy(false);
    }
  };

  // Virtual accounts derived via Protocol 30 Bell CAP-0084 (W...)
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

  const selectedVirtual =
    virtualAccounts.find((v) => v.id === selectedPocketId) ?? virtualAccounts[0] ?? null;

  const addPocket = () => {
    const trimmed = newPocketLabel.trim();
    if (!trimmed) return;
    const nextId = BigInt(DEFAULT_VIRTUAL_ACCOUNT_PRESETS.length + customPockets.length + 1);
    setCustomPockets((prev) => [...prev, { id: nextId, label: trimmed }]);
    setSelectedPocketId(nextId);
    setNewPocketLabel("");
  };

  // Derived numeric metrics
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

    // Post-borrow preview
    const borrowNum = Math.max(0, Number.parseFloat(borrowAmount) || 0);
    const borrow7 = BigInt(Math.round(borrowNum * 1e7));
    const postDebt7 = debtUsdc + borrow7;
    const postLtvBps =
      colUsd7 > 0n ? Number((postDebt7 * 10_000n + colUsd7 - 1n) / colUsd7) : 0;
    const borrowBlocked =
      data?.guardReport?.status === "Paused" || (borrow7 > 0n && postLtvBps > maxLtvBps);

    // Save preview
    const saveNum = Math.max(0, Number.parseFloat(saveAmount) || 0);
    const save7 = BigInt(Math.round(saveNum * 1e7));
    const estShares7 = nav14 > 0n ? (save7 * 100_000_000_000_000n) / nav14 : 0n;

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
    };
  }, [data, borrowAmount, saveAmount]);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas">
        <div className="flex items-center gap-3 rounded-xl border border-hairline bg-surface px-5 py-3 text-sm text-muted shadow-sm">
          <RefreshCw className="h-4 w-4 animate-spin text-ink" />
          Loading live Stellar Testnet &amp; Mainnet state...
        </div>
      </div>
    );
  }

  const navItems: Array<{ id: TabId; label: string; icon: typeof Home }> = [
    { id: "home", label: "Home", icon: Home },
    { id: "receive", label: "Receive (W-addr)", icon: ArrowDownLeft },
    { id: "save", label: "Save & Earn", icon: PiggyBank },
    { id: "spend", label: "Spend & Repay", icon: ArrowUpRight },
    { id: "oracle", label: "Oracle & Guard", icon: Activity },
  ];

  const c = data?.manifest.contracts;

  return (
    <div className="min-h-screen bg-canvas text-ink">
      {/* Top Bar */}
      <header className="sticky top-0 z-20 border-b border-hairline bg-surface/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-ink text-sm font-semibold text-white">
              T
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-base font-semibold tracking-tight">Tenor</span>
                <span className="rounded bg-canvas px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider text-muted border border-hairline">
                  Protocol 30 · Testnet
                </span>
              </div>
              <p className="text-[11px] text-muted">Spend Treasury savings without selling</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <GuardBadge status={data?.guardReport?.status} />
            <button
              type="button"
              disabled={passkeyBusy}
              onClick={() => void handlePasskey("create")}
              className="inline-flex items-center gap-1.5 rounded-lg bg-ink px-3 py-1.5 text-xs font-medium text-white transition hover:bg-ink/90 disabled:opacity-50"
            >
              <Fingerprint className="h-3.5 w-3.5" />
              {passkeyBusy ? "Prompting..." : "Create Passkey Vault"}
            </button>
            <button
              type="button"
              onClick={() => void fetchState(activeAccount, true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-surface px-2.5 py-1.5 text-xs font-medium text-muted hover:text-ink"
              title="Refresh live RPC state"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
              Refresh
            </button>
          </div>
        </div>
      </header>

      <div className="mx-auto grid max-w-6xl grid-cols-1 gap-6 px-4 py-6 sm:px-6 lg:grid-cols-12">
        {/* Sidebar */}
        <aside className="space-y-4 lg:col-span-3">
          <nav className="flex gap-1 overflow-x-auto rounded-xl border border-hairline bg-surface p-1.5 lg:flex-col">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`flex shrink-0 items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition ${
                    active
                      ? "bg-ink text-white"
                      : "text-muted hover:bg-canvas hover:text-ink"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Active Account Inspector */}
          <div className="rounded-xl border border-hairline bg-surface p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-muted">
                Active Account
              </span>
              <Wallet className="h-3.5 w-3.5 text-muted" />
            </div>
            <div className="font-mono text-xs break-all text-ink">
              {shortenAddress(activeAccount, 8, 6)}
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (accountInput.trim()) void fetchState(accountInput.trim(), true);
              }}
              className="flex gap-1.5"
            >
              <input
                value={accountInput}
                onChange={(e) => setAccountInput(e.target.value)}
                placeholder="G... or C... address"
                className="w-full rounded-md border border-hairline bg-canvas px-2 py-1 text-xs font-mono focus:border-ink focus:outline-none"
              />
              <button
                type="submit"
                className="rounded-md border border-hairline bg-surface px-2.5 py-1 text-xs font-medium hover:bg-canvas"
              >
                Load
              </button>
            </form>
            {data && activeAccount !== data.manifest.accounts.user && (
              <button
                type="button"
                onClick={() => {
                  setAccountInput(data.manifest.accounts.user);
                  void fetchState(data.manifest.accounts.user, true);
                }}
                className="text-xs text-muted underline hover:text-ink"
              >
                Switch back to live demo user
              </button>
            )}
            <div className="border-t border-hairline pt-2.5 text-[11px] text-muted space-y-1">
              <div className="flex justify-between">
                <span>Wallet USDC</span>
                <span className="font-mono tabular-nums text-ink">
                  {formatUnits(metrics.walletUsdc, 7)}
                </span>
              </div>
              <div className="flex justify-between">
                <span>Allowlist Status</span>
                <span
                  className={
                    data?.isAllowedHolder ? "font-medium text-emerald-700" : "font-medium text-amber-700"
                  }
                >
                  {data?.isAllowedHolder ? "Approved" : "Not Listed"}
                </span>
              </div>
            </div>
            {passkeyMsg && (
              <p className="rounded-md border border-hairline bg-canvas p-2 text-[11px] text-muted">
                {passkeyMsg}
              </p>
            )}
          </div>
        </aside>

        {/* Main Content */}
        <main className="space-y-5 lg:col-span-9">
          {error && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
              {error}
            </div>
          )}

          {/* TAB 1: HOME */}
          {tab === "home" && (
            <>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="rounded-xl border border-hairline bg-surface p-5">
                  <p className="text-xs font-medium text-muted">RWA Savings (Blend Collateral)</p>
                  <p className="mt-2 text-2xl font-semibold tabular-nums tracking-tight">
                    {formatUsdFromToken(metrics.colUsd7, 7)}
                  </p>
                  <p className="mt-1 text-xs text-emerald-700 tabular-nums">
                    {formatUnits(metrics.colShares, 7)} tTBILL · 4.50% APY
                  </p>
                </div>

                <div className="rounded-xl border border-hairline bg-surface p-5">
                  <p className="text-xs font-medium text-muted">Available Credit Line</p>
                  <p className="mt-2 text-2xl font-semibold tabular-nums tracking-tight">
                    {formatUsdFromToken(metrics.maxAddBorrow, 7)}
                  </p>
                  <p className="mt-1 text-xs text-muted tabular-nums">
                    Guard limit: {formatBpsPercent(metrics.maxLtvBps, 0)} LTV
                  </p>
                </div>

                <div className="rounded-xl border border-hairline bg-surface p-5">
                  <p className="text-xs font-medium text-muted">Current Debt · Health</p>
                  <div className="mt-2 flex items-baseline justify-between">
                    <p className="text-2xl font-semibold tabular-nums tracking-tight">
                      {formatUsdFromToken(metrics.debtUsdc, 7)}
                    </p>
                    <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-sm font-semibold tabular-nums text-emerald-800 border border-emerald-200">
                      {formatHealthFactor(metrics.hfBps)}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-muted tabular-nums">
                    Net equity: {formatUsdFromToken(metrics.netEquity7, 7)}
                  </p>
                </div>
              </div>

              {/* LTV & Oracle Guard Bar */}
              <div className="rounded-xl border border-hairline bg-surface p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold">Credit Line Utilization</h2>
                    <p className="text-xs text-muted">
                      Enforced on-chain by <span className="font-mono">credit-router</span> &amp;{" "}
                      <span className="font-mono">nav-oracle</span> (Blend pool liquidation at 85% c_factor)
                    </p>
                  </div>
                  <div className="text-right font-mono text-sm font-semibold tabular-nums">
                    {formatBpsPercent(metrics.ltvBps)} / {formatBpsPercent(metrics.maxLtvBps, 0)}
                  </div>
                </div>
                <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-canvas border border-hairline">
                  <div
                    className={`h-full transition-all ${
                      metrics.ltvBps >= metrics.maxLtvBps
                        ? "bg-red-600"
                        : metrics.ltvBps >= 5500
                          ? "bg-amber-500"
                          : "bg-ink"
                    }`}
                    style={{ width: `${Math.min(100, metrics.ltvBps / 100)}%` }}
                  />
                  {/* Guard cap marker */}
                  <div
                    className="absolute top-0 h-full w-0.5 bg-emerald-700"
                    style={{ left: `${Math.min(100, metrics.maxLtvBps / 100)}%` }}
                    title={`Active guard max LTV: ${formatBpsPercent(metrics.maxLtvBps, 0)}`}
                  />
                </div>
                <div className="flex flex-wrap justify-between text-[11px] text-muted">
                  <span>0%</span>
                  <span>Stale cap: 60%</span>
                  <span>Normal cap: 80%</span>
                  <span>Blend c_factor: 85%</span>
                </div>
              </div>

              {/* Regulated Asset Compliance & Auto-Protect */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="rounded-xl border border-hairline bg-surface p-5 space-y-2.5">
                  <div className="flex items-center gap-2">
                    <ShieldAlert className="h-4 w-4 text-amber-700" />
                    <h3 className="text-sm font-semibold">Regulated Asset Disclosures</h3>
                  </div>
                  <p className="text-xs text-muted">
                    Issuer: {data?.compliance?.issuer_name ?? "Tenor Mock Treasury Issuer"}
                  </p>
                  <div className="flex flex-wrap gap-2 pt-1 text-xs">
                    <span className="rounded-md border border-hairline bg-canvas px-2 py-1 font-medium">
                      Allowlist: {data?.compliance?.allowlist_enabled ? "Required" : "Open"}
                    </span>
                    <span className="rounded-md border border-amber-200 bg-amber-50 px-2 py-1 font-medium text-amber-800">
                      Clawback: {data?.compliance?.clawback_enabled ? "Enabled" : "Disabled"}
                    </span>
                  </div>
                  <p className="text-[11px] leading-relaxed text-muted">
                    Testnet <span className="font-mono">tTBILL</span> mirrors real regulated Stellar RWAs
                    (SAFO, BENJI, YLDS). If an issuer executes clawback on pool-held collateral,
                    bad debt is absorbed by the Blend backstop.
                  </p>
                </div>

                <div className="rounded-xl border border-hairline bg-surface p-5 space-y-2.5">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="h-4 w-4 text-emerald-700" />
                    <h3 className="text-sm font-semibold">Delegated Auto-Protect (P27)</h3>
                  </div>
                  <p className="text-xs text-muted">
                    Backed by OpenZeppelin v0.8 <span className="font-mono">protect-policy</span>.
                  </p>
                  <div className="grid grid-cols-2 gap-2 pt-1 text-xs">
                    <div className="rounded-md border border-hairline bg-canvas p-2">
                      <span className="block text-[10px] text-muted">Trigger Health</span>
                      <span className="font-mono font-semibold">1.15x</span>
                    </div>
                    <div className="rounded-md border border-hairline bg-canvas p-2">
                      <span className="block text-[10px] text-muted">Rolling Daily Cap</span>
                      <span className="font-mono font-semibold">25% / 17,280 ledgers</span>
                    </div>
                  </div>
                  <p className="text-[11px] leading-relaxed text-muted">
                    Keeper can only invoke <span className="font-mono">atomic_deleverage</span>{" "}
                    when on-chain health drops below trigger. Funds strictly repay your own debt.
                  </p>
                </div>
              </div>

              {/* Verified Live Testnet Activity */}
              <div className="rounded-xl border border-hairline bg-surface p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold">Verified Testnet Transactions</h2>
                  <span className="text-xs text-muted">Live on Stellar Expert</span>
                </div>
                <div className="divide-y divide-hairline">
                  {Object.entries(data?.scenarios ?? {}).map(([key, entry]) => (
                    <div key={key} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-ink">{key}</span>
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                              entry.status.includes("REJECTED")
                                ? "bg-amber-50 text-amber-800 border border-amber-200"
                                : "bg-emerald-50 text-emerald-800 border border-emerald-200"
                            }`}
                          >
                            {entry.status}
                          </span>
                        </div>
                        <p className="text-muted">{entry.detail}</p>
                      </div>
                      {entry.txHash && entry.url && (
                        <a
                          href={entry.url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 font-mono text-xs text-ink underline hover:text-muted"
                        >
                          {entry.txHash.slice(0, 8)}...
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}

          {/* TAB 2: RECEIVE (BELL W VIRTUAL ACCOUNTS) */}
          {tab === "receive" && (
            <div className="space-y-5">
              <div className="rounded-xl border border-hairline bg-surface p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-base font-semibold">Virtual Deposit Addresses</h2>
                      <span className="rounded bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-800 border border-emerald-200">
                        Protocol 30 Bell · CAP-0084
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-muted">
                      One Soroban smart account generates unlimited labelled{" "}
                      <span className="font-mono">W...</span> muxed contract addresses. Incoming
                      SAC USDC transfers land in your unified balance and attribute by 64-bit ID.
                    </p>
                  </div>
                </div>

                {!activeAccount.startsWith("C") && !passkeyContractId && (
                  <div className="flex items-start gap-2 rounded-lg border border-hairline bg-canvas p-3 text-xs text-muted">
                    <Info className="mt-0.5 h-4 w-4 shrink-0 text-ink" />
                    <span>
                      You are currently inspecting a classic <span className="font-mono">G...</span>{" "}
                      account. Click <strong>Create Passkey Vault</strong> above to generate{" "}
                      <span className="font-mono">W...</span> addresses for your own{" "}
                      <span className="font-mono">C...</span> smart account. Previewing real{" "}
                      <span className="font-mono">W...</span> encoding below for{" "}
                      <span className="font-mono">{shortenAddress(virtualBaseContract)}</span>.
                    </span>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-5 md:grid-cols-12">
                  <div className="space-y-2 md:col-span-7">
                    {virtualAccounts.map((va) => {
                      const selected = selectedVirtual?.id === va.id;
                      return (
                        <div
                          key={va.id.toString()}
                          onClick={() => setSelectedPocketId(va.id)}
                          className={`cursor-pointer rounded-lg border p-3 transition ${
                            selected
                              ? "border-ink bg-canvas"
                              : "border-hairline bg-surface hover:border-ink/40"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div>
                              <span className="text-sm font-medium">{va.label}</span>
                              <span className="ml-2 font-mono text-[11px] text-muted">
                                ID #{va.id.toString()}
                              </span>
                            </div>
                            <CopyButton value={va.address} />
                          </div>
                          <p className="mt-1.5 break-all font-mono text-[11px] text-muted">
                            {va.address}
                          </p>
                        </div>
                      );
                    })}

                    <div className="flex gap-2 pt-2">
                      <input
                        value={newPocketLabel}
                        onChange={(e) => setNewPocketLabel(e.target.value)}
                        placeholder="New pocket label (e.g. Invoice #42)"
                        className="w-full rounded-lg border border-hairline bg-canvas px-3 py-2 text-xs focus:border-ink focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={addPocket}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-ink px-3 py-2 text-xs font-medium text-white hover:bg-ink/90"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Add
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-col items-center justify-center rounded-xl border border-hairline bg-canvas p-5 text-center md:col-span-5">
                    {selectedVirtual ? (
                      <>
                        <div className="rounded-xl border border-hairline bg-white p-3">
                          <QRCodeSVG value={selectedVirtual.address} size={172} />
                        </div>
                        <p className="mt-3 text-sm font-semibold">{selectedVirtual.label}</p>
                        <p className="mt-1 break-all font-mono text-[10px] text-muted">
                          {selectedVirtual.address}
                        </p>
                        <p className="mt-2 text-[11px] text-muted">
                          Routes to base{" "}
                          <span className="font-mono">
                            {shortenAddress(selectedVirtual.baseContractId)}
                          </span>
                        </p>
                      </>
                    ) : null}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: SAVE & EARN */}
          {tab === "save" && c && (
            <div className="rounded-xl border border-hairline bg-surface p-5 space-y-4">
              <div>
                <h2 className="text-base font-semibold">Save &amp; Earn Treasury Yield</h2>
                <p className="mt-1 text-xs text-muted">
                  1-tx atomic <span className="font-mono">deposit_and_collateralize</span>: converts
                  USDC into <span className="font-mono">tTBILL</span> at the live{" "}
                  <span className="font-mono">nav-oracle</span> price and supplies it as collateral
                  into Blend v2.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <label className="text-xs font-medium text-muted">Deposit Amount (USDC)</label>
                  <input
                    type="number"
                    min="0"
                    step="10"
                    value={saveAmount}
                    onChange={(e) => setSaveAmount(e.target.value)}
                    className="w-full rounded-lg border border-hairline bg-canvas px-3 py-2.5 font-mono text-lg font-semibold tabular-nums focus:border-ink focus:outline-none"
                  />
                  <p className="text-xs text-muted tabular-nums">
                    Available wallet balance: {formatUnits(metrics.walletUsdc, 7)} USDC
                  </p>
                </div>

                <div className="rounded-xl border border-hairline bg-canvas p-4 space-y-2 text-xs">
                  <div className="flex justify-between">
                    <span className="text-muted">Live Accrued NAV</span>
                    <span className="font-mono font-medium tabular-nums">
                      {formatNavPrice(metrics.nav14)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted">Estimated Shares Minted</span>
                    <span className="font-mono font-semibold tabular-nums">
                      {formatUnits(metrics.estShares7, 7)} tTBILL
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted">Stated Yield</span>
                    <span className="font-medium text-emerald-700">4.50% APY</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted">Allowlist Gate</span>
                    <span
                      className={
                        data?.isAllowedHolder ? "font-medium text-emerald-700" : "font-medium text-red-700"
                      }
                    >
                      {data?.isAllowedHolder ? "Pass" : "Blocked (not allowlisted)"}
                    </span>
                  </div>
                </div>
              </div>

              <div className="rounded-lg border border-hairline bg-canvas p-3 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                    Execute on Testnet (Stellar CLI)
                  </span>
                  <CopyButton
                    value={`stellar contract invoke --network testnet --source-account tenor-user --send=yes --id ${c.creditRouter} -- deposit_and_collateralize --user ${activeAccount} --usdc_amount ${metrics.save7.toString()}`}
                  />
                </div>
                <pre className="overflow-x-auto font-mono text-[11px] text-ink">
                  {`stellar contract invoke --network testnet --source-account tenor-user --send=yes \\\n  --id ${c.creditRouter} \\\n  -- deposit_and_collateralize --user ${activeAccount} --usdc_amount ${metrics.save7.toString()}`}
                </pre>
              </div>
            </div>
          )}

          {/* TAB 4: SPEND & REPAY */}
          {tab === "spend" && c && (
            <div className="space-y-5">
              <div className="rounded-xl border border-hairline bg-surface p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-semibold">Borrow-to-Pay (Never Sell Collateral)</h2>
                    <p className="mt-1 text-xs text-muted">
                      Borrows USDC from Blend v2 directly to the recipient (
                      <span className="font-mono">from: you → to: recipient</span>) in 1 atomic tx,
                      gated by <span className="font-mono">nav-oracle</span>.
                    </p>
                  </div>
                  <GuardBadge status={data?.guardReport?.status} />
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-3">
                    <div>
                      <label className="text-xs font-medium text-muted">Recipient (G... / C... / W...)</label>
                      <input
                        value={recipient}
                        onChange={(e) => setRecipient(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-hairline bg-canvas px-3 py-2 font-mono text-xs focus:border-ink focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-medium text-muted">Amount (USDC)</label>
                      <input
                        type="number"
                        min="0"
                        step="10"
                        value={borrowAmount}
                        onChange={(e) => setBorrowAmount(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-hairline bg-canvas px-3 py-2 font-mono text-lg font-semibold tabular-nums focus:border-ink focus:outline-none"
                      />
                    </div>
                  </div>

                  <div
                    className={`rounded-xl border p-4 space-y-2 text-xs ${
                      metrics.borrowBlocked
                        ? "border-red-200 bg-red-50"
                        : "border-hairline bg-canvas"
                    }`}
                  >
                    <div className="flex justify-between">
                      <span className="text-muted">Post-Borrow Debt</span>
                      <span className="font-mono font-medium tabular-nums">
                        {formatUsdFromToken(metrics.postDebt7, 7)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted">Projected LTV</span>
                      <span
                        className={`font-mono font-semibold tabular-nums ${
                          metrics.borrowBlocked ? "text-red-700" : "text-ink"
                        }`}
                      >
                        {formatBpsPercent(metrics.postLtvBps)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted">Active Guard Max LTV</span>
                      <span className="font-mono font-medium tabular-nums">
                        {formatBpsPercent(metrics.maxLtvBps, 0)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted">Max Additional Borrow</span>
                      <span className="font-mono font-medium tabular-nums">
                        {formatUsdFromToken(metrics.maxAddBorrow, 7)}
                      </span>
                    </div>
                    {metrics.borrowBlocked && (
                      <p className="pt-1 font-medium text-red-700">
                        {data?.guardReport?.status === "Paused"
                          ? "Blocked: nav-oracle guard is Paused (Error #3)."
                          : "Blocked: exceeds active guarded LTV cap (Error #4)."}
                      </p>
                    )}
                  </div>
                </div>

                <div className="rounded-lg border border-hairline bg-canvas p-3 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                      Execute Borrow-to-Pay (Stellar CLI)
                    </span>
                    <CopyButton
                      value={`stellar contract invoke --network testnet --source-account tenor-user --send=yes --id ${c.creditRouter} -- borrow_and_pay --user ${activeAccount} --borrow_amount ${metrics.borrow7.toString()} --recipient ${recipient}`}
                    />
                  </div>
                  <pre className="overflow-x-auto font-mono text-[11px] text-ink">
                    {`stellar contract invoke --network testnet --source-account tenor-user --send=yes \\\n  --id ${c.creditRouter} \\\n  -- borrow_and_pay --user ${activeAccount} --borrow_amount ${metrics.borrow7.toString()} --recipient ${recipient}`}
                  </pre>
                </div>
              </div>

              {/* Repay & Atomic Deleverage */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="rounded-xl border border-hairline bg-surface p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold">Repay Debt</h3>
                    <span className="text-[10px] font-semibold text-emerald-700 uppercase">
                      Always Open
                    </span>
                  </div>
                  <input
                    type="number"
                    min="0"
                    value={repayAmount}
                    onChange={(e) => setRepayAmount(e.target.value)}
                    className="w-full rounded-lg border border-hairline bg-canvas px-3 py-2 font-mono text-sm tabular-nums"
                  />
                  <CopyButton
                    label="Copy Repay CLI"
                    value={`stellar contract invoke --network testnet --source-account tenor-user --send=yes --id ${c.creditRouter} -- repay_debt --user ${activeAccount} --amount ${BigInt(Math.round((Number.parseFloat(repayAmount) || 0) * 1e7)).toString()}`}
                  />
                </div>

                <div className="rounded-xl border border-hairline bg-surface p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold">Atomic Deleverage</h3>
                    <Sparkles className="h-4 w-4 text-muted" />
                  </div>
                  <p className="text-xs text-muted">
                    Withdraw <span className="font-mono">tTBILL</span> → redeem → repay Blend in 1 tx.
                  </p>
                  <input
                    type="number"
                    min="0"
                    value={deleverageShares}
                    onChange={(e) => setDeleverageShares(e.target.value)}
                    className="w-full rounded-lg border border-hairline bg-canvas px-3 py-2 font-mono text-sm tabular-nums"
                  />
                  <CopyButton
                    label="Copy Deleverage CLI"
                    value={`stellar contract invoke --network testnet --source-account tenor-user --send=yes --id ${c.creditRouter} -- atomic_deleverage --user ${activeAccount} --shares_to_redeem ${BigInt(Math.round((Number.parseFloat(deleverageShares) || 0) * 1e7)).toString()}`}
                  />
                </div>
              </div>
            </div>
          )}

          {/* TAB 5: ORACLE & GUARD STATUS */}
          {tab === "oracle" && (
            <div className="space-y-5">
              {/* Testnet nav-oracle telemetry */}
              <div className="rounded-xl border border-hairline bg-surface p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-semibold">Testnet NAV Oracle (SEP-40)</h2>
                    <p className="font-mono text-xs text-muted">
                      {data?.manifest.contracts.navOracle}
                    </p>
                  </div>
                  <GuardBadge status={data?.guardReport?.status} />
                </div>

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="rounded-lg border border-hairline bg-canvas p-3">
                    <span className="block text-[11px] text-muted">Accrued NAV (tTBILL)</span>
                    <span className="mt-1 block font-mono text-sm font-semibold tabular-nums">
                      {formatNavPrice(BigInt(data?.guardReport?.accrued_price ?? "0"))}
                    </span>
                  </div>
                  <div className="rounded-lg border border-hairline bg-canvas p-3">
                    <span className="block text-[11px] text-muted">External Median</span>
                    <span className="mt-1 block font-mono text-sm font-semibold tabular-nums">
                      {data?.guardReport?.external_median
                        ? formatNavPrice(BigInt(data.guardReport.external_median))
                        : "—"}
                    </span>
                  </div>
                  <div className="rounded-lg border border-hairline bg-canvas p-3">
                    <span className="block text-[11px] text-muted">Deviation</span>
                    <span className="mt-1 block font-mono text-sm font-semibold tabular-nums">
                      {data?.guardReport?.deviation_bps ?? 0} bps (max 150)
                    </span>
                  </div>
                  <div className="rounded-lg border border-hairline bg-canvas p-3">
                    <span className="block text-[11px] text-muted">NAV Age · Sources</span>
                    <span className="mt-1 block font-mono text-sm font-semibold tabular-nums">
                      {formatAge(BigInt(data?.guardReport?.nav_age_secs ?? "0"))} ·{" "}
                      {data?.guardReport?.fresh_sources ?? 0}/{data?.guardReport?.total_sources ?? 0}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs">
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3">
                    <div className="font-semibold text-emerald-900">1. Normal (≤ 30h)</div>
                    <p className="mt-1 text-emerald-800">
                      New borrows allowed up to <strong>80% LTV</strong>. Smooth accrual every 300s.
                    </p>
                  </div>
                  <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3">
                    <div className="font-semibold text-amber-900">2. StaleTightened (30h–84h)</div>
                    <p className="mt-1 text-amber-800">
                      Weekend mode: new borrows capped at <strong>60% LTV</strong>. No false Blend
                      liquidations.
                    </p>
                  </div>
                  <div className="rounded-lg border border-red-200 bg-red-50/70 p-3">
                    <div className="font-semibold text-red-900">3. Paused (&gt; 84h or &gt; 1.5% dev)</div>
                    <p className="mt-1 text-red-800">
                      New borrows <strong>halted (0% LTV)</strong>. Repay &amp; Auto-Protect stay open.
                    </p>
                  </div>
                </div>
              </div>

              {/* LIVE STELLAR MAINNET VERIFICATION */}
              <div className="rounded-xl border border-hairline bg-surface p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <Shield className="h-4 w-4 text-ink" />
                      <h2 className="text-base font-semibold">Live Stellar Mainnet Oracle Feeds</h2>
                    </div>
                    <p className="mt-1 text-xs text-muted">
                      Queried directly from <span className="font-mono">mainnet.sorobanrpc.com</span>{" "}
                      — demonstrating real-world daily NAV staleness on Ondo{" "}
                      <span className="font-mono">USDY</span> &amp; Centrifuge{" "}
                      <span className="font-mono">deJTRSY</span> vs continuous{" "}
                      <span className="font-mono">USDC</span> feeds.
                    </p>
                  </div>
                  <span className="rounded bg-ink px-2 py-0.5 text-[10px] font-semibold text-white">
                    LIVE MAINNET
                  </span>
                </div>

                {data?.mainnetError ? (
                  <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                    Mainnet RPC temporarily unavailable: {data.mainnetError}
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-hairline text-muted">
                          <th className="py-2 font-medium">Asset</th>
                          <th className="py-2 font-medium">Provider</th>
                          <th className="py-2 font-medium">Decimals</th>
                          <th className="py-2 font-medium">Live Price</th>
                          <th className="py-2 font-medium">Last Published</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-hairline">
                        {(data?.mainnetReadings ?? []).map((r, i) => (
                          <tr key={`${r.symbol}-${r.provider}-${i}`}>
                            <td className="py-2.5 font-mono font-semibold">{r.symbol}</td>
                            <td className="py-2.5 text-muted">{r.provider}</td>
                            <td className="py-2.5 font-mono text-muted">{r.decimals}</td>
                            <td className="py-2.5 font-mono font-medium tabular-nums">
                              ${formatUnits(BigInt(r.price), r.decimals, 6)}
                            </td>
                            <td className="py-2.5">
                              <span
                                className={`rounded px-1.5 py-0.5 font-mono text-[11px] ${
                                  r.ageSecs > 3600
                                    ? "bg-amber-50 text-amber-800 border border-amber-200"
                                    : "bg-emerald-50 text-emerald-800 border border-emerald-200"
                                }`}
                              >
                                {formatAge(r.ageSecs)}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
