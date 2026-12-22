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
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="overflow-hidden rounded-xl border border-hairline bg-base">
      <button
        type="button"
        onClick={toggle}
        aria-expanded={isOpen}
        className="flex min-h-[42px] w-full items-center justify-between px-4 py-2.5 text-left text-xs font-medium text-muted transition-colors duration-100 ease-out hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-400"
      >
        <span className="inline-flex items-center gap-2">
          <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
          {title}
        </span>
        <ChevronDown
          aria-hidden="true"
          className={`h-4 w-4 transition-transform duration-150 ease-out ${isOpen ? "rotate-180" : ""}`}
        />
      </button>

      <AnimatePresence initial={false}>
        {isOpen && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2, ease: [0, 0, 0.2, 1] }}
            className="overflow-hidden border-t border-hairline bg-surface"
          >
            <div className="flex items-start justify-between gap-3 p-4">
              <pre className="overflow-x-auto font-mono text-xs leading-relaxed text-emerald-300/95">
                {command}
              </pre>
              <button
                type="button"
                onClick={() => void copy()}
                className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-lg border border-hairline bg-elevated px-3 py-1.5 text-xs font-medium text-ink transition-colors duration-100 ease-out hover:border-hairline-strong active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
              >
                {copied ? (
                  <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                ) : (
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
