#![cfg(test)]

use proptest::prelude::*;
use soroban_sdk::{
    contract, contractimpl, symbol_short,
    testutils::{Address as _, Ledger as _},
    Address, Env, Vec,
};

use crate::error::OracleError;
use crate::math::{compute_accrued_nav, deviation_bps, median_i128, scale_price};
use crate::types::{Asset, ExternalFeed, GuardStatus, NavConfig, PriceData, ProxyConfig};
use crate::{NavOracle, NavOracleClient};

const DECIMALS_14: u32 = 14;
const ONE_14: i128 = 100_000_000_000_000; // 1.00 * 10^14
const ONE_8: i128 = 100_000_000; // 1.00 * 10^8

/// Minimal mock SEP-40 feed supporting arbitrary decimals (e.g. 8 for RedStone, 14 for Reflector).
#[contract]
pub struct MockSep40Feed;

#[contractimpl]
impl MockSep40Feed {
    pub fn __constructor(env: Env, decimals: u32) {
        env.storage()
            .instance()
            .set(&symbol_short!("dec"), &decimals);
    }

    pub fn set_price(env: Env, asset: Asset, price: i128, timestamp: u64) {
        env.storage()
            .persistent()
            .set(&asset, &PriceData { price, timestamp });
    }

    pub fn decimals(env: Env) -> u32 {
        env.storage().instance().get(&symbol_short!("dec")).unwrap()
    }

    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        env.storage().persistent().get(&asset)
    }
}

fn setup_oracle(env: &Env) -> (NavOracleClient<'_>, Address, Address, Asset) {
    env.mock_all_auths();
    env.ledger().set_timestamp(1_797_000_000);

    let admin = Address::generate(env);
    let publisher = Address::generate(env);
    let rwa_token = Address::generate(env);
    let rwa_asset = Asset::Stellar(rwa_token);

    let oracle_id = env.register(
        NavOracle,
        (
            &admin,
            Asset::Other(symbol_short!("USD")),
            DECIMALS_14,
            300u32,
        ),
    );
    let client = NavOracleClient::new(env, &oracle_id);
    (client, admin, publisher, rwa_asset)
}

fn default_nav_config(
    _env: &Env,
    publisher: &Address,
    now: u64,
    feeds: Vec<ExternalFeed>,
) -> NavConfig {
    NavConfig {
        publisher: publisher.clone(),
        base_nav: ONE_14, // $1.00
        base_timestamp: now,
        apr_bps: 450,            // 4.50% APY
        max_jump_bps: 200,       // 2.00%
        max_dev_bps: 150,        // 1.50%
        warn_age_secs: 108_000,  // 30h
        max_age_secs: 302_400,   // 84h
        base_max_ltv_bps: 8000,  // 80%
        stale_max_ltv_bps: 6000, // 60%
        external_feeds: feeds,
        require_external: false,
    }
}

#[test]
fn sep40_metadata_and_smooth_yield_accrual() {
    let env = Env::default();
    let (client, _admin, publisher, rwa) = setup_oracle(&env);
    let t0 = env.ledger().timestamp();

    let cfg = default_nav_config(&env, &publisher, t0, Vec::new(&env));
    client.set_nav_config(&rwa, &cfg);

    assert_eq!(client.decimals(), DECIMALS_14);
    assert_eq!(client.resolution(), 300);
    assert_eq!(client.base(), Asset::Other(symbol_short!("USD")));
    assert_eq!(client.assets().len(), 1);

    // At t0, price == $1.00; remains deterministic within the 300s SEP-40 resolution window
    // so Soroban simulation-to-inclusion auth trees never break on 5-second ledger ticks.
    let p0 = client.lastprice(&rwa).unwrap();
    assert_eq!(p0.price, ONE_14);
    env.ledger().set_timestamp(t0 + 120);
    assert_eq!(client.lastprice(&rwa).unwrap().price, ONE_14);
    env.ledger().set_timestamp(t0 + 299);
    assert_eq!(client.lastprice(&rwa).unwrap().price, ONE_14);
    env.ledger().set_timestamp(t0 + 300);
    assert!(client.lastprice(&rwa).unwrap().price > ONE_14);

    // After 1 day (86,400s) at 4.50% APR: +$0.00012328767123...
    env.ledger().set_timestamp(t0 + 86_400);
    let p1 = client.lastprice(&rwa).unwrap();
    let expected_1d = ONE_14 + (ONE_14 * 450 * 86_400) / (10_000 * 31_536_000);
    assert_eq!(p1.price, expected_1d);
    assert!(p1.price > ONE_14);

    // Past max_age_secs (e.g. 30 days), accrual is strictly capped at max_age_secs (84h)
    env.ledger().set_timestamp(t0 + 30 * 86_400);
    let p_cap = client.lastprice(&rwa).unwrap();
    let expected_cap = ONE_14 + (ONE_14 * 450 * 302_400) / (10_000 * 31_536_000);
    assert_eq!(p_cap.price, expected_cap);
}

#[test]
fn publish_nav_enforces_jump_clamp_and_records_history() {
    let env = Env::default();
    let (client, _admin, publisher, rwa) = setup_oracle(&env);
    let t0 = env.ledger().timestamp();

    client.set_nav_config(
        &rwa,
        &default_nav_config(&env, &publisher, t0, Vec::new(&env)),
    );

    // 1 day later, small +0.5% NAV update succeeds
    let t1 = t0 + 86_400;
    env.ledger().set_timestamp(t1);
    let valid_nav = ONE_14 + ONE_14 / 200; // $1.005
    let rec = client.publish_nav(&rwa, &valid_nav, &t1);
    assert_eq!(rec.price, valid_nav);

    // 1 hour later, a +5% jump is rejected by max_jump_bps (2%)
    let t2 = t1 + 3_600;
    env.ledger().set_timestamp(t2);
    let bad_nav = valid_nav + valid_nav / 20;
    let res = client.try_publish_nav(&rwa, &bad_nav, &t2);
    assert_eq!(res, Err(Ok(OracleError::NavJumpTooLarge)));

    // Admin force_publish_nav can record an emergency/demo NAV shock (-12%)
    let shock_nav = (valid_nav * 88) / 100;
    let shocked = client.force_publish_nav(&rwa, &shock_nav, &t2);
    assert_eq!(shocked.price, shock_nav);

    // History returns newest first
    let hist = client.prices(&rwa, &3).unwrap();
    assert_eq!(hist.len(), 3);
    assert_eq!(hist.get(0).unwrap().price, shock_nav);
    assert_eq!(hist.get(1).unwrap().price, valid_nav);
    assert_eq!(hist.get(2).unwrap().price, ONE_14);
}

#[test]
fn guard_state_transitions_and_mixed_decimal_median() {
    let env = Env::default();
    let (client, _admin, publisher, rwa) = setup_oracle(&env);
    let t0 = env.ledger().timestamp();

    // Two external feeds with DIFFERENT decimals: 8 (RedStone) and 14 (Reflector)
    let redstone_id = env.register(MockSep40Feed, (8u32,));
    let reflector_id = env.register(MockSep40Feed, (14u32,));
    let rs = MockSep40FeedClient::new(&env, &redstone_id);
    let rf = MockSep40FeedClient::new(&env, &reflector_id);

    let rf_sym = Asset::Other(symbol_short!("TBILL"));
    rs.set_price(&rwa, &ONE_8, &t0); // $1.00 (8 dec)
    rf.set_price(&rf_sym, &(ONE_14 + ONE_14 / 1000), &t0); // $1.001 (14 dec)

    let mut feeds = Vec::new(&env);
    feeds.push_back(ExternalFeed {
        oracle: redstone_id.clone(),
        asset: rwa.clone(),
        max_feed_age_secs: 400_000,
    });
    feeds.push_back(ExternalFeed {
        oracle: reflector_id.clone(),
        asset: rf_sym.clone(),
        max_feed_age_secs: 400_000,
    });

    let mut cfg = default_nav_config(&env, &publisher, t0, feeds);
    cfg.require_external = true;
    client.set_nav_config(&rwa, &cfg);

    // 1. Fresh NAV + agreeing mixed-decimal feeds -> Normal (80% LTV)
    let r1 = client.guard_report(&rwa);
    assert_eq!(r1.status, GuardStatus::Normal);
    assert_eq!(r1.effective_max_ltv_bps, 8000);
    assert_eq!(r1.fresh_sources, 2);
    // Median of $1.0000 and $1.0010 == $1.0005
    assert_eq!(r1.external_median, Some(ONE_14 + ONE_14 / 2000));

    // 2. Simulated weekend (40h old > 30h warn_age) -> StaleTightened (60% LTV)
    //    Meanwhile SEP-40 lastprice() stays smooth so Blend doesn't falsely liquidate!
    env.ledger().set_timestamp(t0 + 40 * 3_600);
    let r2 = client.guard_report(&rwa);
    assert_eq!(r2.status, GuardStatus::StaleTightened);
    assert_eq!(r2.effective_max_ltv_bps, 6000);
    assert!(client.lastprice(&rwa).unwrap().price > ONE_14);

    // 3. Past max_age_secs (90h > 84h) -> Paused (0% new-borrow LTV)
    env.ledger().set_timestamp(t0 + 90 * 3_600);
    let r3 = client.guard_report(&rwa);
    assert_eq!(r3.status, GuardStatus::Paused);
    assert_eq!(r3.effective_max_ltv_bps, 0);

    // 4. Fresh NAV, but external feeds diverge by >1.50% -> Paused!
    let t_fresh = t0 + 91 * 3_600;
    env.ledger().set_timestamp(t_fresh);
    client.force_publish_nav(&rwa, &ONE_14, &t_fresh);
    rs.set_price(&rwa, &(ONE_8 * 97 / 100), &t_fresh); // $0.97 (-3%)
    rf.set_price(&rf_sym, &(ONE_14 * 98 / 100), &t_fresh); // $0.98 (-2%)
    let r4 = client.guard_report(&rwa);
    assert_eq!(r4.status, GuardStatus::Paused);
    assert_eq!(r4.effective_max_ltv_bps, 0);
    assert!(r4.deviation_bps > 150);
}

#[test]
fn sync_external_nav_pulls_and_normalizes_from_redstone_style_feed() {
    let env = Env::default();
    let (client, _admin, publisher, rwa) = setup_oracle(&env);
    let t0 = env.ledger().timestamp();

    let redstone_id = env.register(MockSep40Feed, (8u32,));
    let rs = MockSep40FeedClient::new(&env, &redstone_id);
    // Initial USDY price: $1.15630000 (8 dec)
    rs.set_price(&rwa, &115_630_000, &t0);

    let mut feeds = Vec::new(&env);
    feeds.push_back(ExternalFeed {
        oracle: redstone_id,
        asset: rwa.clone(),
        max_feed_age_secs: 200_000,
    });
    let mut cfg = default_nav_config(&env, &publisher, t0, feeds);
    cfg.base_nav = 115_630_000_000_000; // $1.1563 (14 dec)
    client.set_nav_config(&rwa, &cfg);

    // Next day RedStone publishes $1.15650000 (8 dec)
    let t1 = t0 + 86_400;
    env.ledger().set_timestamp(t1 + 60);
    rs.set_price(&rwa, &115_650_000, &t1);

    let synced = client.sync_external_nav(&rwa);
    assert_eq!(synced.price, 115_650_000_000_000);
    assert_eq!(synced.timestamp, t1);
}

#[test]
fn proxy_config_computes_median_across_mixed_decimals() {
    let env = Env::default();
    let (client, _admin, _publisher, _rwa) = setup_oracle(&env);
    let t0 = env.ledger().timestamp();

    let usdc = Asset::Stellar(Address::generate(&env));
    let rs_id = env.register(MockSep40Feed, (8u32,));
    let rf_id = env.register(MockSep40Feed, (14u32,));
    let rs = MockSep40FeedClient::new(&env, &rs_id);
    let rf = MockSep40FeedClient::new(&env, &rf_id);

    rs.set_price(&usdc, &99_980_000, &t0); // $0.9998 (8 dec)
    rf.set_price(
        &Asset::Other(symbol_short!("USDC")),
        &100_020_000_000_000,
        &t0,
    ); // $1.0002 (14 dec)

    let mut feeds = Vec::new(&env);
    feeds.push_back(ExternalFeed {
        oracle: rs_id,
        asset: usdc.clone(),
        max_feed_age_secs: 3600,
    });
    feeds.push_back(ExternalFeed {
        oracle: rf_id,
        asset: Asset::Other(symbol_short!("USDC")),
        max_feed_age_secs: 3600,
    });

    client.set_proxy_config(
        &usdc,
        &ProxyConfig {
            external_feeds: feeds,
            max_dev_bps: 100,
            fallback_price: Some(ONE_14),
        },
    );

    let p = client.lastprice(&usdc).unwrap();
    // Median of $0.9998 and $1.0002 == $1.0000
    assert_eq!(p.price, ONE_14);
}

proptest! {
    #[test]
    fn prop_accrued_nav_is_monotonic_and_capped(
        base_nav in 1_000_000_i128..10_000_000_000_000_000_i128,
        apr_bps in 0_u32..5_000_u32,
        t1 in 0_u64..1_000_000_u64,
        dt in 0_u64..1_000_000_u64,
        max_age in 1_u64..1_000_000_u64,
    ) {
        let p1 = compute_accrued_nav(base_nav, apr_bps, t1, max_age).unwrap();
        let p2 = compute_accrued_nav(base_nav, apr_bps, t1.saturating_add(dt), max_age).unwrap();
        let p_cap = compute_accrued_nav(base_nav, apr_bps, max_age, max_age).unwrap();

        prop_assert!(p1 >= base_nav);
        prop_assert!(p2 >= p1);
        prop_assert!(p2 <= p_cap);
    }

    #[test]
    fn prop_median_within_min_max(vals in prop::collection::vec(1_i128..1_000_000_000_000_i128, 1..9)) {
        let env = Env::default();
        let mut svec = Vec::new(&env);
        let mut min_v = i128::MAX;
        let mut max_v = i128::MIN;
        for v in vals {
            min_v = min_v.min(v);
            max_v = max_v.max(v);
            svec.push_back(v);
        }
        let med = median_i128(&env, &svec).unwrap();
        prop_assert!(med >= min_v && med <= max_v);
    }

    #[test]
    fn prop_scale_roundtrip_up_then_down(
        price in 1_i128..1_000_000_000_000_i128,
        from_dec in 6_u32..10_u32,
        to_dec in 10_u32..16_u32,
    ) {
        let up = scale_price(price, from_dec, to_dec).unwrap();
        let back = scale_price(up, to_dec, from_dec).unwrap();
        prop_assert_eq!(back, price);
    }

    #[test]
    fn prop_deviation_bps_zero_when_equal(v in 1_i128..10_000_000_000_000_000_i128) {
        prop_assert_eq!(deviation_bps(v, v).unwrap(), 0);
    }
}
