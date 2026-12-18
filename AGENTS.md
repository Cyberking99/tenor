# AGENTS.md — Running & Verifying Tenor

This file provides exact, zero-secret setup and verification instructions for judges and automated evaluators.

## Prerequisites
- **Node.js:** `>= 22.12.0`
- **pnpm:** `>= 10.x`
- **Rust:** stable with `wasm32v1-none` target (`rustup target add wasm32v1-none`)
- **Stellar CLI:** `30.0.1` (`stellar --version`)

## Environment Variables
**None required.** The web app and read-only keeper connect directly to public Stellar RPC endpoints and pre-deployed Testnet contract IDs in [`deployments/testnet.json`](./deployments/testnet.json).

Optional (in `apps/web/.env.local`):
- `NEXT_PUBLIC_RELAYER_URL` — OpenZeppelin Relayer proxy URL for sponsored passkey smart-account creation. Without it, passkey wallets are still created locally via WebAuthn and can be submitted manually.

## Single Command to Start the Demo
```bash
pnpm install && pnpm demo
```
Then open **http://localhost:3000**.

On first load, the app displays the live, pre-funded Stellar Testnet account (`GA2VDHPDTUXVD7PNRCOKVZ5O4IIZ72UVIJDNEPN4M47IGKZVU72RL7AZ`) with an active Blend v2 `tTBILL` collateral position and `USDC` debt, plus live **Stellar Mainnet** RedStone (`USDY`, `deJTRSY`, `USDC`) and Reflector (`USDC`) oracle readings under **Oracle & Guard**.

## Verification Commands
```bash
# 1. Rust & Soroban contract unit + property tests (14 tests)
cargo test --workspace

# 2. Strict Rust formatting & clippy lint
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings

# 3. Compile optimized Soroban WASM artifacts (wasm32v1-none)
stellar contract build

# 4. TypeScript typecheck & Vitest suites (@tenor/sdk + @tenor/keeper)
pnpm typecheck
pnpm test

# 5. Production Next.js build
pnpm --filter @tenor/web build

# 6. Run Auto-Protect keeper once against live Testnet (dry-run, no keys needed)
pnpm --filter @tenor/keeper exec tsx src/index.ts --dry-run --once
```

## On-Chain Verification (Already Deployed)
- **Contract IDs:** [`deployments/testnet.json`](./deployments/testnet.json)
- **Verified Transaction Hashes:** [`deployments/testnet-scenarios.json`](./deployments/testnet-scenarios.json)
- To redeploy a fresh stack and replay all 5 scenarios on Testnet (automatically creates & Friendbot-funds local `stellar` CLI identities `tenor-admin`, `tenor-lp`, `tenor-user`, `tenor-merchant`):
  ```bash
  pnpm deploy:testnet
  pnpm scenarios
  ```
