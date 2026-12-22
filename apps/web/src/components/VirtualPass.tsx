"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowRight, Check, Copy, Plus, Sparkles } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { type VirtualAccount, shortenAddress } from "@tenor/sdk";

interface VirtualPassProps {
  accounts: VirtualAccount[];
  selectedId: bigint;
  onSelect: (id: bigint) => void;
  onAddPocket: (label: string) => void;
  isClassicPreview: boolean;
}

export function VirtualPass({
  accounts,
  selectedId,
  onSelect,
  onAddPocket,
  isClassicPreview,
}: VirtualPassProps) {
  const [labelInput, setLabelInput] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const selected = accounts.find((a) => a.id === selectedId) ?? accounts[0] ?? null;

  const copyAddr = async (addr: string) => {
    await navigator.clipboard.writeText(addr);
    setCopiedId(addr);
    setTimeout(() => setCopiedId(null), 1600);
  };

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      {/* Left: Pocket List & Creator */}
      <div className="space-y-4 lg:col-span-6">
        <div className="rounded-2xl border border-hairline bg-surface p-5 shadow-card space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-sage-50 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-sage-700">
                <Sparkles className="h-3 w-3" /> Protocol 30 Bell · CAP-0084
              </span>
              <h2 className="mt-2 font-serif text-2xl tracking-tight">
                Virtual Deposit Accounts
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-muted">
                Every pocket is a unique <span className="font-mono text-ink">W...</span> muxed
                contract address encoding a 64-bit ID. All incoming USDC routes into your single
                smart account with automatic payer attribution.
              </p>
            </div>
          </div>

          {isClassicPreview && (
            <div className="rounded-xl border border-amber-200/80 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-900">
              Previewing live CAP-0084 <span className="font-mono">W...</span> encoding on a contract
              vault. Create a <strong>Passkey Vault</strong> in the top bar to generate{" "}
              <span className="font-mono">W...</span> addresses for your personal{" "}
              <span className="font-mono">C...</span> smart account.
            </div>
          )}

          <div className="space-y-2">
            {accounts.map((acc) => {
              const active = selected?.id === acc.id;
              return (
                <button
                  key={acc.id.toString()}
                  type="button"
                  onClick={() => onSelect(acc.id)}
                  className={`relative flex w-full items-center justify-between rounded-xl border p-3.5 text-left transition ${
                    active
                      ? "border-ink bg-canvas/80"
                      : "border-hairline bg-surface hover:border-ink/30 hover:bg-canvas/40"
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="activePocketIndicator"
                      className="absolute inset-y-2.5 left-1 w-1 rounded-full bg-ink"
                      transition={{ type: "spring", stiffness: 420, damping: 32 }}
                    />
                  )}
                  <div className="min-w-0 pl-2">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-ink">{acc.label}</span>
                      <span className="rounded bg-surface px-1.5 py-0.5 font-mono text-[10px] text-muted border border-hairline">
                        #{acc.id.toString()}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate font-mono text-[11px] text-muted">
                      {shortenAddress(acc.address, 12, 8)}
                    </p>
                  </div>
                  <span
                    onClick={(e) => {
                      e.stopPropagation();
                      void copyAddr(acc.address);
                    }}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-hairline bg-surface px-2.5 py-1.5 text-xs font-medium text-muted transition hover:border-ink/30 hover:text-ink"
                  >
                    {copiedId === acc.address ? (
                      <Check className="h-3.5 w-3.5 text-sage-600" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    {copiedId === acc.address ? "Copied" : "Copy"}
                  </span>
                </button>
              );
            })}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!labelInput.trim()) return;
              onAddPocket(labelInput.trim());
              setLabelInput("");
            }}
            className="flex gap-2 pt-1"
          >
            <input
              value={labelInput}
              onChange={(e) => setLabelInput(e.target.value)}
              placeholder="New pocket (e.g. Client Invoice #42)"
              className="w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2.5 text-xs focus:border-ink focus:bg-surface focus:outline-none"
            />
            <button
              type="submit"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-ink px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-ink/90 active:scale-[0.98]"
            >
              <Plus className="h-3.5 w-3.5" />
              Issue
            </button>
          </form>
        </div>
      </div>

      {/* Right: Tactile Obsidian Virtual Deposit Pass */}
      <div className="lg:col-span-6">
        <AnimatePresence mode="wait">
          {selected && (
            <motion.div
              key={selected.address}
              initial={{ opacity: 0, y: 10, scale: 0.985 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -10, scale: 0.985 }}
              transition={{ duration: 0.22, ease: "easeOut" }}
              className="obsidian-vault vault-grid relative overflow-hidden rounded-3xl p-6 text-white shadow-obsidian sm:p-7"
            >
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-white/50">
                    Tenor Virtual Pass · CAP-0084
                  </p>
                  <h3 className="mt-1 font-serif text-3xl tracking-tight text-white">
                    {selected.label}
                  </h3>
                </div>
                <span className="rounded-full border border-white/15 bg-white/10 px-2.5 py-1 font-mono text-[11px] text-emerald-300">
                  ID #{selected.id.toString()}
                </span>
              </div>

              <div className="my-6 flex justify-center">
                <motion.div
                  whileHover={{ scale: 1.03 }}
                  transition={{ type: "spring", stiffness: 300, damping: 20 }}
                  className="rounded-2xl bg-white p-4 shadow-float"
                >
                  <QRCodeSVG value={selected.address} size={184} level="M" />
                </motion.div>
              </div>

              <div className="rounded-2xl border border-white/10 bg-white/[0.05] p-3.5 backdrop-blur-sm">
                <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-white/50">
                  <span>Muxed Contract Address (W...)</span>
                  <button
                    type="button"
                    onClick={() => void copyAddr(selected.address)}
                    className="inline-flex items-center gap-1 font-sans text-xs font-medium normal-case text-emerald-300 hover:text-emerald-200"
                  >
                    {copiedId === selected.address ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    {copiedId === selected.address ? "Copied" : "Copy full"}
                  </button>
                </div>
                <p className="mt-1.5 break-all font-mono text-[11px] leading-relaxed text-white/90">
                  {selected.address}
                </p>
              </div>

              {/* Visual Routing Strip */}
              <div className="mt-4 flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-black/30 px-3.5 py-2.5 font-mono text-[11px] text-white/75">
                <span className="truncate text-emerald-300">
                  {shortenAddress(selected.address, 6, 4)}
                </span>
                <ArrowRight className="h-3.5 w-3.5 shrink-0 text-white/40" />
                <span className="truncate text-white">
                  {shortenAddress(selected.baseContractId, 6, 4)}
                </span>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
