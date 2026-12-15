# Tenor

> **Spend your Treasury savings without selling them.**  
> A passkey RWA neobank on Stellar Protocol 30 ("Bell"), backed by a guarded SEP-40 NAV Oracle, a Blend v2 credit line, Protocol 27 delegated Auto-Protect, and Protocol 30 Bell `W` virtual deposit addresses.

Built for **Stellar Hacks: Full Orbit (Dec 2026)**.

## Why Tenor?
Stellar holds **\$3B–\$5B+ in tokenized RWAs** (Ondo `USDY`, Spiko `SAFO`, Centrifuge `deJTRSY`, Franklin Templeton `BENJI`), yet Blend RWA pools hold only ~\$2M. The structural blocker is **daily NAV pricing**: T-bill funds publish NAV once per business day (sitting stale overnight and over weekends), while lending pools need continuous, manipulation-resistant SEP-40 prices that protect against bad prints without falsely liquidating borrowers over weekends.

Tenor solves this across three layers:
1. **`nav-oracle` (SEP-40 + Risk Guard API):** Smoothly accrues yield between daily NAV updates, cross-checks external SEP-40 feeds (normalizing mixed decimals like 8-dec RedStone and 14-dec Reflector), clamps abnormal jumps, and exposes `guard_report()` so **new borrows tighten or pause** on staleness/divergence while Blend's SEP-40 liquidation price stays safe over weekends.
2. **`credit-router` + Blend v2:** Atomic 1-tx **Borrow-to-Pay** (`pool.submit(from: user, to: recipient)`) enforced by `nav-oracle`, plus 1-tx `atomic_deleverage` (`withdraw -> redeem -> repay`) and always-open repayments.
3. **Passkey Neobank + Bell `W` Virtual Accounts + Delegated Auto-Protect:** Seedless passkey onboarding (OpenZeppelin Smart Accounts + Smart Account Kit + OZ Relayer), labelled `W...` deposit addresses (CAP-0084), and Protocol 27 delegated `protect-policy` so a keeper deleverages before liquidation.

## Architecture
- `contracts/nav-oracle` — Reusable SEP-40 NAV oracle with yield accrual, jump clamping, multi-feed median, and `GuardReport`.
- `contracts/credit-router` — Guarded Borrow-to-Pay, always-open Repay, and atomic deleverage over Blend v2.
- `contracts/protect-policy` — OpenZeppelin Smart Account `Policy` scoping Auto-Protect keeper permissions.
- `contracts/mock-rwa-token` — Testnet SEP-41 T-bill token with allowlist & clawback flags *(MOCK — see below)*.
- `contracts/rwa-vault` — Testnet USDC ⇄ RWA primary market priced via `nav-oracle` *(MOCK — see below)*.
- `docs/risk-parameters.md` — Full risk model, LTV curve, and staleness thresholds.

## What Is Honestly Mocked on Testnet
- `mock-rwa-token` and `rwa-vault` stand in for real institutional T-bill funds (`USDY`/`SAFO`/`deJTRSY`), which are mainnet-only and allowlisted; the mock mirrors their on-chain compliance properties (allowlist + clawback).
- External RWA cross-check feeds on Testnet use demo SEP-40 publishers; `USDC` uses live Testnet oracles, and the exact same `nav-oracle` WASM is deployed on **Stellar Mainnet** reading live RedStone `USDY` + Reflector feeds.

## How to Run

### Prerequisites
- Rust (with `wasm32v1-none`), Stellar CLI `30.0.1`, Node `>=22.12.0`, `pnpm`

### Test & Build Contracts
```bash
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings
stellar contract build
```

*(Deployment IDs, transaction hashes, and one-command `pnpm demo` instructions will be updated as each milestone lands.)*

## License
MIT
