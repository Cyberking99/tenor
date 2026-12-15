#![cfg(test)]

use mock_rwa_token::{ComplianceInfo, MockRwaToken, MockRwaTokenClient, TokenMetadata};
use nav_oracle::types::{Asset as OracleAsset, ExternalFeed, NavConfig, PriceData, ProxyConfig};
use nav_oracle::{NavOracle, NavOracleClient};
use rwa_vault::{RwaVault, RwaVaultClient};
use soroban_sdk::{
    contract, contractimpl, symbol_short,
    testutils::{Address as _, Ledger as _},
    token, Address, Env, Map, String, Vec,
};

use crate::{
    CreditRouter, CreditRouterClient, GuardStatus, Positions, Request, Reserve, ReserveConfig,
    ReserveData, RouterConfig, RouterError, BLEND_RATE_SCALAR, REQ_BORROW, REQ_REPAY,
    REQ_SUPPLY_COLLATERAL, REQ_WITHDRAW_COLLATERAL,
};

const ONE_14: i128 = 100_000_000_000_000;
const USDC_1000: i128 = 10_000_000_000; // 1,000 USDC (7 decimals)

/// Minimal Blend v2 Pool test double matching exact Blend Pool V2 ABI.
#[contract]
pub struct MockBlendPool;

#[contractimpl]
impl MockBlendPool {
    pub fn __constructor(env: Env, rwa: Address, usdc: Address) {
        env.storage().instance().set(&symbol_short!("rwa"), &rwa);
        env.storage().instance().set(&symbol_short!("usdc"), &usdc);
    }

    pub fn get_reserve(env: Env, asset: Address) -> Reserve {
        let rwa: Address = env.storage().instance().get(&symbol_short!("rwa")).unwrap();
        let is_rwa = asset == rwa;
        Reserve {
            asset,
            config: ReserveConfig {
                c_factor: if is_rwa { 8_500_000 } else { 9_000_000 },
                decimals: 7,
                enabled: true,
                index: if is_rwa { 0 } else { 1 },
                l_factor: 9_500_000,
                max_util: 9_500_000,
                r_base: 50_000,
                r_one: 300_000,
                r_two: 800_000,
                r_three: 5_000_000,
                reactivity: 20,
                supply_cap: i128::MAX,
                util: 8_000_000,
            },
            data: ReserveData {
                b_rate: BLEND_RATE_SCALAR,
                b_supply: 0,
                backstop_credit: 0,
                d_rate: BLEND_RATE_SCALAR,
                d_supply: 0,
                ir_mod: 10_000_000,
                last_time: env.ledger().timestamp(),
            },
            scalar: 10_000_000,
        }
    }

    pub fn get_positions(env: Env, address: Address) -> Positions {
        env.storage()
            .persistent()
            .get(&address)
            .unwrap_or(Positions {
                collateral: Map::new(&env),
                liabilities: Map::new(&env),
                supply: Map::new(&env),
            })
    }

    pub fn submit(
        env: Env,
        from: Address,
        spender: Address,
        to: Address,
        requests: Vec<Request>,
    ) -> Positions {
        from.require_auth();
        let pool_addr = env.current_contract_address();
        let mut pos = Self::get_positions(env.clone(), from.clone());

        for i in 0..requests.len() {
            let req = requests.get(i).unwrap();
            let res = Self::get_reserve(env.clone(), req.address.clone());
            let idx = res.config.index;
            let tok = token::Client::new(&env, &req.address);

            match req.request_type {
                REQ_SUPPLY_COLLATERAL => {
                    tok.transfer(&spender, &pool_addr, &req.amount);
                    let cur = pos.collateral.get(idx).unwrap_or(0);
                    pos.collateral.set(idx, cur + req.amount);
                }
                REQ_WITHDRAW_COLLATERAL => {
                    let cur = pos.collateral.get(idx).unwrap_or(0);
                    assert!(cur >= req.amount, "insufficient collateral");
                    pos.collateral.set(idx, cur - req.amount);
                    tok.transfer(&pool_addr, &to, &req.amount);
                }
                REQ_BORROW => {
                    let cur = pos.liabilities.get(idx).unwrap_or(0);
                    pos.liabilities.set(idx, cur + req.amount);
                    tok.transfer(&pool_addr, &to, &req.amount);
                }
                REQ_REPAY => {
                    tok.transfer(&spender, &pool_addr, &req.amount);
                    let cur = pos.liabilities.get(idx).unwrap_or(0);
                    pos.liabilities.set(idx, (cur - req.amount).max(0));
                }
                _ => panic!("unsupported request_type"),
            }
        }
        env.storage().persistent().set(&from, &pos);
        pos
    }
}

/// External SEP-40 feed mock used to test divergence pause.
#[contract]
pub struct MockExternalFeed;

#[contractimpl]
impl MockExternalFeed {
    pub fn set_price(env: Env, asset: OracleAsset, price: i128, timestamp: u64) {
        env.storage()
            .persistent()
            .set(&asset, &PriceData { price, timestamp });
    }

    pub fn decimals(_env: Env) -> u32 {
        14
    }

    pub fn lastprice(env: Env, asset: OracleAsset) -> Option<PriceData> {
        env.storage().persistent().get(&asset)
    }
}

struct Harness<'a> {
    env: &'a Env,
    user: Address,
    merchant: Address,
    usdc: token::Client<'a>,
    rwa_id: Address,
    oracle: NavOracleClient<'a>,
    ext_feed: MockExternalFeedClient<'a>,
    router: CreditRouterClient<'a>,
    t0: u64,
}

fn setup(env: &Env) -> Harness<'_> {
    env.mock_all_auths();
    let t0 = 1_797_000_000u64;
    env.ledger().set_timestamp(t0);

    let admin = Address::generate(env);
    let user = Address::generate(env);
    let merchant = Address::generate(env);

    // 1. USDC SAC
    let usdc_admin = Address::generate(env);
    let usdc_id = env.register_stellar_asset_contract_v2(usdc_admin).address();
    let usdc_mint = token::StellarAssetClient::new(env, &usdc_id);
    let usdc = token::Client::new(env, &usdc_id);
    usdc_mint.mint(&user, &(USDC_1000 * 2));
    usdc_mint.mint(&admin, &(USDC_1000 * 10));

    // 2. Mock RWA Token
    let rwa_id = env.register(
        MockRwaToken,
        (
            &admin,
            &admin,
            TokenMetadata {
                decimals: 7,
                name: String::from_str(env, "Tenor Testnet T-Bill"),
                symbol: String::from_str(env, "tTBILL"),
            },
            ComplianceInfo {
                allowlist_enabled: true,
                clawback_enabled: true,
                issuer_name: String::from_str(env, "Tenor Mock Issuer"),
            },
        ),
    );
    let rwa = MockRwaTokenClient::new(env, &rwa_id);

    // 3. External feed + NAV Oracle
    let ext_id = env.register(MockExternalFeed, ());
    let ext_feed = MockExternalFeedClient::new(env, &ext_id);
    let rwa_asset = OracleAsset::Stellar(rwa_id.clone());
    ext_feed.set_price(&rwa_asset, &ONE_14, &t0);

    let oracle_id = env.register(
        NavOracle,
        (
            &admin,
            OracleAsset::Other(symbol_short!("USD")),
            14u32,
            300u32,
        ),
    );
    let oracle = NavOracleClient::new(env, &oracle_id);

    let mut ext_feeds = Vec::new(env);
    ext_feeds.push_back(ExternalFeed {
        oracle: ext_id,
        asset: rwa_asset.clone(),
        max_feed_age_secs: 400_000,
    });
    oracle.set_nav_config(
        &rwa_asset,
        &NavConfig {
            publisher: admin.clone(),
            base_nav: ONE_14,
            base_timestamp: t0,
            apr_bps: 450,
            max_jump_bps: 200,
            max_dev_bps: 150,
            warn_age_secs: 108_000,  // 30h
            max_age_secs: 302_400,   // 84h
            base_max_ltv_bps: 8000,  // 80%
            stale_max_ltv_bps: 6000, // 60%
            external_feeds: ext_feeds,
            require_external: false,
        },
    );
    oracle.set_proxy_config(
        &OracleAsset::Stellar(usdc_id.clone()),
        &ProxyConfig {
            external_feeds: Vec::new(env),
            max_dev_bps: 100,
            fallback_price: Some(ONE_14),
        },
    );

    // 4. Vault + Mock Blend Pool
    let vault_id = env.register(RwaVault, (&admin, &usdc_id, &rwa_id, &oracle_id));
    let vault = RwaVaultClient::new(env, &vault_id);
    rwa.set_minter(&vault_id);
    vault.fund_yield_reserve(&admin, &USDC_1000);

    let pool_id = env.register(MockBlendPool, (&rwa_id, &usdc_id));
    usdc_mint.mint(&pool_id, &(USDC_1000 * 5)); // Pool borrowable USDC liquidity

    // Allowlist user and Blend pool to hold tTBILL shares
    rwa.set_allowed(&user, &true);
    rwa.set_allowed(&pool_id, &true);

    // 5. CreditRouter
    let router_id = env.register(
        CreditRouter,
        (RouterConfig {
            admin,
            pool: pool_id,
            oracle: oracle_id,
            vault: vault_id,
            rwa_token: rwa_id.clone(),
            usdc: usdc_id,
        },),
    );
    let router = CreditRouterClient::new(env, &router_id);

    Harness {
        env,
        user,
        merchant,
        usdc,
        rwa_id,
        oracle,
        ext_feed,
        router,
        t0,
    }
}

#[test]
fn full_lifecycle_deposit_borrow_stale_weekend_divergence_and_auto_deleverage() {
    let env = Env::default();
    let h = setup(&env);

    // 1. User deposits 1,000 USDC -> subscribes + supplies 1,000 tTBILL collateral in 1 tx
    let shares = h.router.deposit_and_collateralize(&h.user, &USDC_1000);
    assert_eq!(shares, USDC_1000);

    // 2. Normal borrow-to-pay: borrow 300 USDC directly to merchant (30% LTV <= 80%)
    let borrow_300 = 3_000_000_000_i128;
    let rep = h.router.borrow_and_pay(&h.user, &borrow_300, &h.merchant);
    assert_eq!(rep.status, GuardStatus::Normal);
    assert_eq!(h.usdc.balance(&h.merchant), borrow_300);

    let summary = h.router.position_summary(&h.user);
    assert_eq!(summary.collateral_shares, USDC_1000);
    assert_eq!(summary.debt_usdc, borrow_300);
    assert_eq!(summary.current_ltv_bps, 3000);
    assert!(summary.health_factor_bps > 20_000); // > 2.0x healthy

    // 3. Simulated stale weekend (40h > 30h warn_age): effective max LTV tightens 80% -> 60%
    h.env.ledger().set_timestamp(h.t0 + 40 * 3_600);
    // Trying to borrow +400 USDC (total 700 = 70% LTV > 60%) MUST FAIL on-chain!
    let res_stale = h
        .router
        .try_borrow_and_pay(&h.user, &4_000_000_000, &h.merchant);
    assert_eq!(res_stale, Err(Ok(RouterError::ExceedsGuardedLtv)));

    // Borrowing +200 USDC (total 500 = 50% LTV <= 60%) still succeeds!
    let rep_stale_ok = h
        .router
        .borrow_and_pay(&h.user, &2_000_000_000, &h.merchant);
    assert_eq!(rep_stale_ok.status, GuardStatus::StaleTightened);
    assert_eq!(h.usdc.balance(&h.merchant), 5_000_000_000);

    // 4. External feed diverges by -5% -> GuardStatus::Paused -> new borrows blocked, repay stays open!
    let t_div = h.t0 + 41 * 3_600;
    h.env.ledger().set_timestamp(t_div);
    h.ext_feed.set_price(
        &OracleAsset::Stellar(h.rwa_id.clone()),
        &(ONE_14 * 95 / 100),
        &t_div,
    );
    let res_paused = h
        .router
        .try_borrow_and_pay(&h.user, &100_000_000, &h.merchant);
    assert_eq!(res_paused, Err(Ok(RouterError::BorrowsPaused)));

    // Repay 100 USDC still succeeds while Paused!
    h.router.repay_debt(&h.user, &1_000_000_000);
    assert_eq!(h.router.position_summary(&h.user).debt_usdc, 4_000_000_000);

    // 5. NAV Shock (-35% price drop -> health drops close to liquidation) -> Auto-Protect atomic_deleverage
    //    redeems 300 shares and repays debt in 1 atomic tx, restoring health!
    let shocked_nav = ONE_14 * 65 / 100; // $0.65
    h.oracle.force_publish_nav(
        &OracleAsset::Stellar(h.rwa_id.clone()),
        &shocked_nav,
        &t_div,
    );
    h.ext_feed.set_price(
        &OracleAsset::Stellar(h.rwa_id.clone()),
        &shocked_nav,
        &t_div,
    );

    let before_hf = h.router.position_summary(&h.user).health_factor_bps;
    let repaid = h.router.atomic_deleverage(&h.user, &3_000_000_000); // redeem 300 shares @ $0.65 = $195 USDC
    assert_eq!(repaid, 1_950_000_000);
    let after = h.router.position_summary(&h.user);
    assert!(after.health_factor_bps > before_hf);
    assert_eq!(after.collateral_shares, 7_000_000_000);
    assert_eq!(after.debt_usdc, 2_050_000_000);
}
