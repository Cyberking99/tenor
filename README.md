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

### Single Command to Start the Demo
```bash
pnpm install && pnpm demo
```
Open **http://localhost:3000** (no secrets or `.env` required — connects directly to the live deployed Testnet contracts and live Mainnet RedStone/Reflector feeds). See [`AGENTS.md`](./AGENTS.md) for full evaluator instructions.

### Test & Build Contracts
```bash
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings
stellar contract build
```

### Deploy & Replay Live Testnet Scenarios
```bash
pnpm install
pnpm deploy:testnet   # deploys contracts + Blend v2 pool & backstop (writes deployments/testnet.json)
pnpm scenarios        # replays all 5 on-chain demo flows and prints Stellar Expert links
```

## Live Stellar Testnet Deployment (Protocol 30 Bell)

Full manifest: [`deployments/testnet.json`](./deployments/testnet.json) · Scenario log: [`deployments/testnet-scenarios.json`](./deployments/testnet-scenarios.json)

| Component | Contract ID |
|---|---|
| **`nav-oracle`** (SEP-40 + Risk Guard) | [`CDRZEWWLQ3A2VOPN2AFXMX3AXCLARK2Y27GLOB3DNCKPUZNEJ6JX54VH`](https://stellar.expert/explorer/testnet/contract/CDRZEWWLQ3A2VOPN2AFXMX3AXCLARK2Y27GLOB3DNCKPUZNEJ6JX54VH) |
| **`credit-router`** (Guarded Borrow-to-Pay) | [`CCXB7F233XIDEHGV2ZNZPAYIIBZTUOB6IASM4UBZMAGXZB3766PIMLNA`](https://stellar.expert/explorer/testnet/contract/CCXB7F233XIDEHGV2ZNZPAYIIBZTUOB6IASM4UBZMAGXZB3766PIMLNA) |
| **Blend v2 Tenor RWA Pool** | [`CALTKMA3JLDHOEOIINRYZTSEYGHFTJIKNZDMWI6XEYBXHOYCGZ2GMQ4P`](https://stellar.expert/explorer/testnet/contract/CALTKMA3JLDHOEOIINRYZTSEYGHFTJIKNZDMWI6XEYBXHOYCGZ2GMQ4P) |
| **`protect-policy`** (OZ v0.8 Policy) | [`CAC47PMA4AZYCXXOTHEQXTBV3VALS4PG6U4F2D3URSMCZ5PGIOSZOZYQ`](https://stellar.expert/explorer/testnet/contract/CAC47PMA4AZYCXXOTHEQXTBV3VALS4PG6U4F2D3URSMCZ5PGIOSZOZYQ) |
| **`rwa-vault`** *(MOCK primary market)* | [`CDSCSBNDBD2Q2MT7NJUWW55PCCULSUHRSFFV3GMLKEIDFNK5M3CMCUSK`](https://stellar.expert/explorer/testnet/contract/CDSCSBNDBD2Q2MT7NJUWW55PCCULSUHRSFFV3GMLKEIDFNK5M3CMCUSK) |
| **`mock-rwa-token`** (`tTBILL`, allowlist+clawback) | [`CB2RCQFDTKSSUD2FJPB4RY6T3KU4FIHU7H4T3TJM6DRRWPNFXVBLE3NV`](https://stellar.expert/explorer/testnet/contract/CB2RCQFDTKSSUD2FJPB4RY6T3KU4FIHU7H4T3TJM6DRRWPNFXVBLE3NV) |

### Verified Testnet Transaction Hashes
1. **Save & Earn (1,000 USDC → 1,000 `tTBILL` in Blend v2):** [`4e90cd67...`](https://stellar.expert/explorer/testnet/tx/4e90cd675d7f1f44c0adc22311ec8b6b7df69e32d64542e3d152374e5a7b9dc0)
2. **Borrow-to-Pay (300 USDC directly to merchant, 30% LTV):** [`c8f3ba95...`](https://stellar.expert/explorer/testnet/tx/c8f3ba95d7db9168b4c7a9bcd6c459e14dff7abb2702369b4a39db7d43b25860)
3. **Stale Weekend (40h old NAV → 60% LTV cap):** 70% LTV rejected on-chain (`RouterError #4: ExceedsGuardedLtv`); 50% LTV allowed: [`73522a50...`](https://stellar.expert/explorer/testnet/tx/73522a50f42ab2aa6f7400d7f846652aa602b8a8554878699a0fdfe675f5bfde)
4. **Feed Divergence (-5% → `Paused`):** Borrow rejected (`RouterError #3: BorrowsPaused`); 100 USDC repay succeeded while paused: [`efdc5f26...`](https://stellar.expert/explorer/testnet/tx/efdc5f26ac480b7af626f39b64968cb78859904eeb4067ac9c21e4a0cc645cd8)
5. **NAV Shock (-30% to \$0.70 → Atomic Deleverage):** 200 `tTBILL` withdrawn, redeemed, and 140 USDC repaid in 1 tx (health `1.41x → 1.74x`): [`7efbf091...`](https://stellar.expert/explorer/testnet/tx/7efbf091abec1ee27e87f0df74b5e76ed4ae0c8d108edf51d1f2f50ed882da0b)

## License
MIT
