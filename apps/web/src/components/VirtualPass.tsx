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
    setTimeout(() => setCopiedId(null), 1500);
  };

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      {/* Left: Pocket List & Creator */}
      <div className="lg:col-span-6">
        <div className="card-specular rounded-2xl border border-hairline bg-surface p-6 space-y-5">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-xs font-medium text-emerald-300">
              <Sparkles className="h-3 w-3" aria-hidden="true" />
              Protocol 30 Bell · CAP-0084
            </span>
            <h2 className="mt-3 font-serif text-3xl tracking-tight text-ink">
              Virtual Deposit Accounts
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-muted">
              Issue unlimited labelled <span className="font-mono text-ink">W...</span> muxed
              contract addresses from one smart account. Incoming USDC lands in one balance and
              attributes automatically by 64-bit ID.
            </p>
          </div>

          {isClassicPreview && (
            <div className="rounded-xl border border-amber-500/25 bg-amber-500/10 px-4 py-3 text-xs leading-relaxed text-amber-200">
              Previewing live CAP-0084 <span className="font-mono">W...</span> encoding on a contract
              vault. Open the Vault Identity menu to create a <strong>Passkey Vault</strong> for
              your personal <span className="font-mono">C...</span> address.
            </div>
          )}

          <div className="space-y-2" role="listbox" aria-label="Virtual deposit pockets">
            {accounts.map((acc) => {
              const active = selected?.id === acc.id;
              return (
                <div
                  key={acc.id.toString()}
                  className={`relative flex items-center justify-between gap-2 rounded-xl border p-2 transition-colors duration-100 ease-out ${
                    active
                      ? "border-emerald-500/40 bg-elevated"
                      : "border-hairline bg-base/60 hover:border-hairline-strong"
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="activePocketBar"
                      aria-hidden="true"
                      className="absolute inset-y-2.5 left-1 w-1 rounded-full bg-emerald-400"
                      transition={{ type: "spring", stiffness: 420, damping: 32 }}
                    />
                  )}
                  <button
                    type="button"
                    role="option"
                    aria-selected={active}
                    onClick={() => onSelect(acc.id)}
                    className="min-h-[44px] min-w-0 flex-1 rounded-lg px-3 py-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                  >
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-ink">{acc.label}</span>
                      <span className="rounded bg-surface px-1.5 py-0.5 font-mono text-xs text-muted border border-hairline">
                        #{acc.id.toString()}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate font-mono text-xs text-muted" title={acc.address}>
                      {shortenAddress(acc.address, 12, 8)}
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => void copyAddr(acc.address)}
                    aria-label={`Copy ${acc.label} deposit address`}
                    className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-lg border border-hairline bg-surface px-3 text-xs font-medium text-muted transition-colors duration-100 ease-out hover:border-hairline-strong hover:text-ink active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                  >
                    {copiedId === acc.address ? (
                      <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    {copiedId === acc.address ? "Copied" : "Copy"}
                  </button>
                </div>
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
            className="space-y-1.5 pt-1"
          >
            <label htmlFor="new-pocket-input" className="block text-xs font-medium text-muted">
              Issue a new virtual pocket
            </label>
            <div className="flex gap-2">
              <input
                id="new-pocket-input"
                type="text"
                autoComplete="off"
                value={labelInput}
                onChange={(e) => setLabelInput(e.target.value)}
                placeholder="e.g. Client Invoice #42"
                className="min-h-[42px] w-full rounded-xl border border-hairline bg-base px-3.5 text-sm text-ink placeholder:text-subtle focus-visible:border-emerald-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/30"
              />
              <button
                type="submit"
                className="inline-flex min-h-[42px] shrink-0 items-center gap-1.5 rounded-xl bg-ink px-4 text-xs font-semibold text-base transition-transform duration-100 ease-out hover:opacity-90 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-base"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                Issue
              </button>
            </div>
          </form>
        </div>
      </div>

      {/* Right: Tactile Deposit Pass */}
      <div className="lg:col-span-6">
        <AnimatePresence mode="wait">
          {selected && (
            <motion.div
              key={selected.address}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.2, ease: [0, 0, 0.2, 1] }}
              className="card-specular relative overflow-hidden rounded-2xl border border-hairline bg-surface p-6 sm:p-7"
            >
              {/* Ambient emerald specular sheen on a dedicated layer */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -right-24 -top-24 h-64 w-64 rounded-full bg-emerald-500/15 blur-3xl"
              />

              <div className="relative z-10 space-y-6">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-medium uppercase tracking-[0.16em] text-muted">
                      Tenor Deposit Pass · CAP-0084
                    </p>
                    <h3 className="mt-1 font-serif text-3xl tracking-tight text-ink">
                      {selected.label}
                    </h3>
                  </div>
                  <span className="shrink-0 whitespace-nowrap rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 font-mono text-xs text-emerald-300">
                    ID #{selected.id.toString()}
                  </span>
                </div>

                <div className="flex justify-center py-2">
                  <div className="rounded-2xl bg-white p-4">
                    <QRCodeSVG value={selected.address} size={188} level="M" />
                  </div>
                </div>

                <div className="rounded-xl border border-hairline bg-elevated p-4 space-y-2">
                  <div className="flex items-center justify-between text-xs text-muted">
                    <span>Muxed Contract Address (W...)</span>
                    <button
                      type="button"
                      onClick={() => void copyAddr(selected.address)}
                      className="inline-flex min-h-[32px] items-center gap-1 font-medium text-emerald-300 transition-colors duration-100 ease-out hover:text-emerald-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 rounded"
                    >
                      {copiedId === selected.address ? (
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {copiedId === selected.address ? "Copied" : "Copy full"}
                    </button>
                  </div>
                  <p className="break-all font-mono text-xs leading-relaxed text-ink">
                    {selected.address}
                  </p>
                </div>

                {/* Routing Indicator */}
                <div className="flex items-center justify-between gap-2 rounded-xl border border-hairline bg-base px-4 py-3 font-mono text-xs">
                  <span className="truncate text-emerald-300" title={selected.address}>
                    {shortenAddress(selected.address, 6, 4)}
                  </span>
                  <ArrowRight className="h-4 w-4 shrink-0 text-subtle" aria-hidden="true" />
                  <span className="truncate text-ink" title={selected.baseContractId}>
                    {shortenAddress(selected.baseContractId, 6, 4)}
                  </span>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
