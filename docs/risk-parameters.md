# Tenor — Risk Parameters & Guard Specification

## 1. Design Principle: Guard New Risk Without Causing False Liquidations

Tokenized T-bill funds (`USDY`, `SAFO`, `deJTRSY`, `BENJI`) publish official NAV once per business day (Monday–Friday, excluding market holidays). Lowering the collateral price returned to Blend's liquidation engine during normal weekends would **falsely liquidate healthy borrowers**.

Tenor therefore separates **Liquidation Pricing (SEP-40)** from **New-Borrow Risk Gating (`GuardReport`)**:

| Surface | Consumer | Weekend / Stale Behavior |
|---|---|---|
| `nav-oracle.lastprice(asset)` (SEP-40) | Blend v2 Pool | Smoothly accrues yield from `base_nav` using stated `apr_bps`, capped at `max_age_secs`, clamped against abnormal jumps. Never drops artificially on stale timestamps. |
| `nav-oracle.guard_report(asset)` | `credit-router` (`borrow_and_pay`) | Steps down `effective_max_ltv_bps` on staleness and returns `GuardStatus::Paused` on severe staleness or source divergence—blocking **new borrows only**. Repayments and Auto-Protect remain open 24/7. |

## 2. `nav-oracle` Parameters (T-Bill RWA Default Profile)

| Parameter | Default Value | Rationale |
|---|---|---|
| `decimals` | `14` (SEP-40 output) | Matches Reflector precision; avoids truncation when normalizing 8-decimal (RedStone) and 14-decimal (Reflector) feeds. |
| `apr_bps` | `450` (4.50% APY) | Representative short-duration U.S. Treasury yield; accrual formula: `base_nav + (base_nav * apr_bps * min(elapsed, max_age_secs)) / (10_000 * 31_536_000)`. |
| `max_jump_bps` | `200` (2.00%) | Rejects any single NAV update moving > 2% from current accrued price (blocks fat-finger or compromised publisher). |
| `max_dev_bps` | `150` (1.50%) | If the median of configured external SEP-40 feeds diverges from `accrued_price` by > 1.50%, `status` transitions to `GuardStatus::Paused`. |
| `warn_age_secs` | `108_000` (30 hours) | Covers a standard business day + buffer. Past 30h, status becomes `StaleTightened`. |
| `max_age_secs` | `302_400` (84 hours / 3.5 days) | Covers Fri close → Tue morning (3-day holiday weekend). Past 84h, yield accrual caps and status becomes `Paused`. |
| `base_max_ltv_bps` | `8000` (80.0% LTV) | Maximum borrow-to-collateral ratio in `GuardStatus::Normal`. |
| `stale_max_ltv_bps` | `6000` (60.0% LTV) | Tightened borrow-to-collateral ratio in `GuardStatus::StaleTightened`. |

### Guard State Machine
1. **`Normal`:** `nav_age_secs <= 30h` AND external median within `1.50%` → `effective_max_ltv_bps = 8000` (80%).
2. **`StaleTightened`:** `30h < nav_age_secs <= 84h` AND external median within `1.50%` → `effective_max_ltv_bps = 6000` (60%).
3. **`Paused`:** `nav_age_secs > 84h` OR external median diverges by `> 1.50%` → `effective_max_ltv_bps = 0` (new borrows rejected; `repay_debt` and `atomic_deleverage` stay open).

## 3. Blend v2 Pool Reserve Parameters (Testnet RWA Pool)

| Asset | Role | `c_factor` | `l_factor` | `util` (target) | `max_util` |
|---|---|---|---|---|---|
| `tTBILL` (`mock-rwa-token`) | Collateral | `850_0000` (85%)* | `950_0000` | `800_0000` | `950_0000` |
| `USDC` | Borrowable | `900_0000` (90%) | `950_0000` | `800_0000` | `950_0000` |

*\*Blend pool `c_factor` (85%) sits 5% above `credit-router`'s `base_max_ltv_bps` (80%), leaving a buffer for delegated Auto-Protect to deleverage before Blend liquidation can trigger.*

## 4. Delegated Auto-Protect (`protect-policy`) Parameters

| Parameter | Default | Enforcement |
|---|---|---|
| `trigger_health_bps` | `11500` (1.15x) | Verified on-chain in `protect-policy::enforce` against live Blend positions. |
| `target_health_bps` | `13500` (1.35x) | Keeper computes `shares_to_redeem` to restore health to 1.35x. |
| `max_daily_protect_bps` | `2500` (25% / 17,280 ledgers) | Rolling ledger-window cap modeled on OpenZeppelin `spending_limit.rs`. |
| Allowed target | `credit-router::atomic_deleverage` only | Proceeds strictly repay the user's own Blend debt. |

## 5. Regulated Asset & Smart-Account Disclosures

- **Allowlist (`AUTH_REQUIRED`):** Verified before deposit/subscribe via `is_allowed(user)` (or SAC `authorized`).
- **Clawback (`AUTH_CLAWBACK_ENABLED`):** Surfaced explicitly in UI; issuer clawback of pool-held collateral creates bad debt absorbed by the Blend backstop.
- **Unaudited client libraries:** `smart-account-kit` is unaudited; interactive user demos run on Testnet while Mainnet deployment is strictly limited to the read-only `nav-oracle` proof contract.
