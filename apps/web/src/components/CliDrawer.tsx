"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Check, ChevronDown, Copy, Terminal } from "lucide-react";

interface CliDrawerProps {
  title: string;
  command: string;
  open?: boolean;
  onToggle?: () => void;
}

export function CliDrawer({ title, command, open: controlledOpen, onToggle }: CliDrawerProps) {
  const [internalOpen, setInternalOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const isOpen = controlledOpen ?? internalOpen;
  const toggle = onToggle ?? (() => setInternalOpen((v) => !v));

  const copy = async () => {
    await navigator.clipboard.writeText(command);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="overflow-hidden rounded-xl border border-hairline bg-canvas/70">
      <button
        type="button"
        onClick={toggle}
        className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs font-medium text-muted transition hover:text-ink"
      >
        <span className="inline-flex items-center gap-2">
          <Terminal className="h-3.5 w-3.5" />
          {title}
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 transition-transform duration-200 ${isOpen ? "rotate-180" : ""}`}
        />
      </button>

      <AnimatePresence initial={false}>
        {isOpen && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
            className="overflow-hidden border-t border-hairline bg-obsidian text-white/90"
          >
            <div className="flex items-start justify-between gap-3 p-3.5">
              <pre className="overflow-x-auto font-mono text-[11px] leading-relaxed text-emerald-200/90">
                {command}
              </pre>
              <button
                type="button"
                onClick={() => void copy()}
                className="inline-flex shrink-0 items-center gap-1 rounded-md border border-white/15 bg-white/10 px-2.5 py-1 text-[11px] font-medium text-white transition hover:bg-white/20"
              >
                {copied ? <Check className="h-3 w-3 text-emerald-300" /> : <Copy className="h-3 w-3" />}
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
