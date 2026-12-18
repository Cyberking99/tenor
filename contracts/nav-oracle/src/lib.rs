#![no_std]

pub mod error;
pub mod math;
pub mod types;

#[cfg(test)]
mod test;

use soroban_sdk::{
    contract, contractclient, contractevent, contractimpl, panic_with_error, Address, Env, Vec,
};

use crate::error::OracleError;
use crate::math::{compute_accrued_nav, deviation_bps, median_i128, scale_price};
use crate::types::{
    Asset, DataKey, ExternalFeed, GuardReport, GuardStatus, NavConfig, PriceData, ProxyConfig,
};

const MAX_HISTORY: u32 = 32;
const MAX_FUTURE_DRIFT_SECS: u64 = 300;
const INSTANCE_TTL_THRESHOLD: u32 = 17_280;
const INSTANCE_TTL_EXTEND: u32 = 518_400;

/// Minimal SEP-40 client used to read external feeds (RedStone, Reflector, Pyth/Chainlink adapters).
#[contractclient(name = "Sep40Client")]
#[allow(dead_code)]
pub trait Sep40External {
    fn decimals(env: Env) -> u32;
    fn lastprice(env: Env, asset: Asset) -> Option<PriceData>;
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct NavPublished {
    #[topic]
    pub asset: Asset,
    pub price: i128,
    pub timestamp: u64,
    pub forced: bool,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct NavSynced {
    #[topic]
    pub asset: Asset,
    pub source_oracle: Address,
    pub price: i128,
    pub timestamp: u64,
}

#[contract]
pub struct NavOracle;

#[contractimpl]
impl NavOracle {
    /// Initializes the oracle with SEP-40 metadata.
    pub fn __constructor(
        env: Env,
        admin: Address,
        base: Asset,
        decimals: u32,
        resolution: u32,
    ) -> Result<(), OracleError> {
        if decimals == 0 || decimals > 18 || resolution == 0 {
            return Err(OracleError::InvalidConfig);
        }
        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage().instance().set(&DataKey::BaseAsset, &base);
        env.storage().instance().set(&DataKey::Decimals, &decimals);
        env.storage()
            .instance()
            .set(&DataKey::Resolution, &resolution);
        env.storage()
            .instance()
            .set(&DataKey::AssetList, &Vec::<Asset>::new(&env));
        Ok(())
    }

    // -------------------------------------------------------------------------
    // Admin & Configuration
    // -------------------------------------------------------------------------

    pub fn admin(env: Env) -> Address {
        env.storage()
            .instance()
            .get(&DataKey::Admin)
            .unwrap_or_else(|| panic_with_error!(&env, OracleError::NotInitialized))
    }

    /// Configures or updates a yield-bearing RWA NAV feed.
    pub fn set_nav_config(env: Env, asset: Asset, config: NavConfig) -> Result<(), OracleError> {
        Self::require_admin(&env);
        Self::validate_nav_config(&config)?;

        env.storage()
            .persistent()
            .set(&DataKey::NavConfig(asset.clone()), &config);
        Self::register_asset(&env, &asset);
        Self::push_history(
            &env,
            &asset,
            PriceData {
                price: config.base_nav,
                timestamp: config.base_timestamp,
            },
        );
        Self::bump_instance(&env);
        Ok(())
    }

    /// Configures a multi-source proxied asset (e.g. USDC backed by RedStone + Reflector).
    pub fn set_proxy_config(
        env: Env,
        asset: Asset,
        config: ProxyConfig,
    ) -> Result<(), OracleError> {
        Self::require_admin(&env);
        if config.external_feeds.is_empty() && config.fallback_price.is_none() {
            return Err(OracleError::InvalidConfig);
        }
        if let Some(p) = config.fallback_price {
            if p <= 0 {
                return Err(OracleError::InvalidPrice);
            }
        }
        env.storage()
            .persistent()
            .set(&DataKey::ProxyConfig(asset.clone()), &config);
        Self::register_asset(&env, &asset);
        Self::bump_instance(&env);
        Ok(())
    }

    pub fn get_nav_config(env: Env, asset: Asset) -> Option<NavConfig> {
        env.storage().persistent().get(&DataKey::NavConfig(asset))
    }

    pub fn get_proxy_config(env: Env, asset: Asset) -> Option<ProxyConfig> {
        env.storage().persistent().get(&DataKey::ProxyConfig(asset))
    }

    // -------------------------------------------------------------------------
    // NAV Publishing & External Sync
    // -------------------------------------------------------------------------

    /// Publishes a new official NAV for `asset`, enforcing the jump clamp guard.
    pub fn publish_nav(
        env: Env,
        asset: Asset,
        new_nav: i128,
        publish_timestamp: u64,
    ) -> Result<PriceData, OracleError> {
        let mut config: NavConfig = env
            .storage()
            .persistent()
            .get(&DataKey::NavConfig(asset.clone()))
            .ok_or(OracleError::AssetNotConfigured)?;
        config.publisher.require_auth();

        let now = env.ledger().timestamp();
        if new_nav <= 0 {
            return Err(OracleError::InvalidPrice);
        }
        if publish_timestamp < config.base_timestamp
            || publish_timestamp > now.saturating_add(MAX_FUTURE_DRIFT_SECS)
        {
            return Err(OracleError::InvalidTimestamp);
        }

        let elapsed = publish_timestamp.saturating_sub(config.base_timestamp);
        let expected = compute_accrued_nav(
            config.base_nav,
            config.apr_bps,
            elapsed,
            config.max_age_secs,
        )?;
        let jump_bps = deviation_bps(new_nav, expected)?;
        if jump_bps > config.max_jump_bps {
            return Err(OracleError::NavJumpTooLarge);
        }

        config.base_nav = new_nav;
        config.base_timestamp = publish_timestamp;
        env.storage()
            .persistent()
            .set(&DataKey::NavConfig(asset.clone()), &config);

        let record = PriceData {
            price: new_nav,
            timestamp: publish_timestamp,
        };
        Self::push_history(&env, &asset, record.clone());
        NavPublished {
            asset,
            price: new_nav,
            timestamp: publish_timestamp,
            forced: false,
        }
        .publish(&env);
        Self::bump_instance(&env);
        Ok(record)
    }

    /// Admin-only override to record an extraordinary NAV shock (e.g. emergency repricing or
    /// testnet NAV-shock demo replay) while emitting `forced = true`.
    pub fn force_publish_nav(
        env: Env,
        asset: Asset,
        new_nav: i128,
        publish_timestamp: u64,
    ) -> Result<PriceData, OracleError> {
        Self::require_admin(&env);
        let mut config: NavConfig = env
            .storage()
            .persistent()
            .get(&DataKey::NavConfig(asset.clone()))
            .ok_or(OracleError::AssetNotConfigured)?;
        if new_nav <= 0 {
            return Err(OracleError::InvalidPrice);
        }

        config.base_nav = new_nav;
        config.base_timestamp = publish_timestamp;
        env.storage()
            .persistent()
            .set(&DataKey::NavConfig(asset.clone()), &config);

        let record = PriceData {
            price: new_nav,
            timestamp: publish_timestamp,
        };
        Self::push_history(&env, &asset, record.clone());
        NavPublished {
            asset,
            price: new_nav,
            timestamp: publish_timestamp,
            forced: true,
        }
        .publish(&env);
        Self::bump_instance(&env);
        Ok(record)
    }

    /// Permissionlessly syncs `base_nav` from the primary configured external SEP-40 feed
    /// (e.g. Mainnet RedStone `USDY`) if the external reading is strictly newer and within
    /// `max_jump_bps`. Enables live Mainnet operation without a centralized publisher.
    pub fn sync_external_nav(env: Env, asset: Asset) -> Result<PriceData, OracleError> {
        let mut config: NavConfig = env
            .storage()
            .persistent()
            .get(&DataKey::NavConfig(asset.clone()))
            .ok_or(OracleError::AssetNotConfigured)?;
        let primary = config
            .external_feeds
            .get(0)
            .ok_or(OracleError::NoExternalPrice)?;

        let target_decimals = Self::decimals(env.clone());
        let client = Sep40Client::new(&env, &primary.oracle);
        let feed_decimals = client.decimals();
        let data = client
            .lastprice(&primary.asset)
            .ok_or(OracleError::NoExternalPrice)?;
        if data.timestamp <= config.base_timestamp {
            return Err(OracleError::InvalidTimestamp);
        }

        let normalized = scale_price(data.price, feed_decimals, target_decimals)?;
        let elapsed = data.timestamp.saturating_sub(config.base_timestamp);
        let expected = compute_accrued_nav(
            config.base_nav,
            config.apr_bps,
            elapsed,
            config.max_age_secs,
        )?;
        let jump_bps = deviation_bps(normalized, expected)?;
        if jump_bps > config.max_jump_bps {
            return Err(OracleError::NavJumpTooLarge);
        }

        config.base_nav = normalized;
        config.base_timestamp = data.timestamp;
        env.storage()
            .persistent()
            .set(&DataKey::NavConfig(asset.clone()), &config);

        let record = PriceData {
            price: normalized,
            timestamp: data.timestamp,
        };
        Self::push_history(&env, &asset, record.clone());
        NavSynced {
            asset,
            source_oracle: primary.oracle,
            price: normalized,
            timestamp: data.timestamp,
        }
        .publish(&env);
        Self::bump_instance(&env);
        Ok(record)
    }

    // -------------------------------------------------------------------------
    // Risk Guard Surface (Consumed by credit-router)
    // -------------------------------------------------------------------------

    /// Evaluates staleness, yield accrual, and external median cross-check for `asset`.
    /// Used by `credit-router` to tighten or pause *new borrows* without disrupting Blend liquidations.
    pub fn guard_report(env: Env, asset: Asset) -> Result<GuardReport, OracleError> {
        let config: NavConfig = env
            .storage()
            .persistent()
            .get(&DataKey::NavConfig(asset))
            .ok_or(OracleError::AssetNotConfigured)?;

        let now = env.ledger().timestamp();
        let nav_age_secs = now.saturating_sub(config.base_timestamp);
        let quantized_elapsed = Self::quantize_elapsed(&env, nav_age_secs);
        let accrued_price = compute_accrued_nav(
            config.base_nav,
            config.apr_bps,
            quantized_elapsed,
            config.max_age_secs,
        )?;

        let target_decimals = Self::decimals(env.clone());
        let (external_median, fresh_sources) =
            Self::read_external_median(&env, &config.external_feeds, target_decimals, now);
        let total_sources = config.external_feeds.len();

        let dev_bps = match external_median {
            Some(med) => deviation_bps(accrued_price, med)?,
            None => 0,
        };

        let should_pause = nav_age_secs > config.max_age_secs
            || (external_median.is_some() && dev_bps > config.max_dev_bps)
            || (config.require_external && external_median.is_none());

        let (status, effective_max_ltv_bps) = if should_pause {
            (GuardStatus::Paused, 0)
        } else if nav_age_secs > config.warn_age_secs {
            (GuardStatus::StaleTightened, config.stale_max_ltv_bps)
        } else {
            (GuardStatus::Normal, config.base_max_ltv_bps)
        };

        Ok(GuardReport {
            status,
            accrued_price,
            external_median,
            fresh_sources,
            total_sources,
            deviation_bps: dev_bps,
            effective_max_ltv_bps,
            nav_age_secs,
        })
    }

    // -------------------------------------------------------------------------
    // SEP-40 Oracle Consumer Interface (Consumed by Blend v2 & DeFi protocols)
    // -------------------------------------------------------------------------

    pub fn base(env: Env) -> Asset {
        env.storage()
            .instance()
            .get(&DataKey::BaseAsset)
            .unwrap_or_else(|| panic_with_error!(&env, OracleError::NotInitialized))
    }

    pub fn decimals(env: Env) -> u32 {
        env.storage()
            .instance()
            .get(&DataKey::Decimals)
            .unwrap_or_else(|| panic_with_error!(&env, OracleError::NotInitialized))
    }

    pub fn resolution(env: Env) -> u32 {
        env.storage()
            .instance()
            .get(&DataKey::Resolution)
            .unwrap_or_else(|| panic_with_error!(&env, OracleError::NotInitialized))
    }

    pub fn assets(env: Env) -> Vec<Asset> {
        env.storage()
            .instance()
            .get(&DataKey::AssetList)
            .unwrap_or_else(|| Vec::new(&env))
    }

    /// Returns the latest SEP-40 `PriceData`.
    /// - For `NavConfig` assets: returns smoothly accrued NAV with current ledger timestamp
    ///   so Blend never falsely liquidates healthy borrowers over normal weekends.
    /// - For `ProxyConfig` assets: returns median across configured external SEP-40 feeds
    ///   (falling back to `fallback_price` if configured).
    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        let now = env.ledger().timestamp();
        if let Some(config) = env
            .storage()
            .persistent()
            .get::<DataKey, NavConfig>(&DataKey::NavConfig(asset.clone()))
        {
            let elapsed = now.saturating_sub(config.base_timestamp);
            let quantized_elapsed = Self::quantize_elapsed(&env, elapsed);
            let accrued = compute_accrued_nav(
                config.base_nav,
                config.apr_bps,
                quantized_elapsed,
                config.max_age_secs,
            )
            .ok()?;
            return Some(PriceData {
                price: accrued,
                timestamp: now,
            });
        }

        if let Some(proxy) = env
            .storage()
            .persistent()
            .get::<DataKey, ProxyConfig>(&DataKey::ProxyConfig(asset))
        {
            let target_decimals = Self::decimals(env.clone());
            let (median, _) =
                Self::read_external_median(&env, &proxy.external_feeds, target_decimals, now);
            let price = median.or(proxy.fallback_price)?;
            return Some(PriceData {
                price,
                timestamp: now,
            });
        }

        None
    }

    /// Returns the latest historical record with `record.timestamp <= timestamp`.
    pub fn price(env: Env, asset: Asset, timestamp: u64) -> Option<PriceData> {
        let history: Vec<PriceData> = env
            .storage()
            .persistent()
            .get(&DataKey::History(asset.clone()))
            .unwrap_or_else(|| Vec::new(&env));
        let mut best: Option<PriceData> = None;
        for i in 0..history.len() {
            let rec = history.get(i).unwrap();
            if rec.timestamp <= timestamp {
                best = Some(rec);
            }
        }
        best.or_else(|| Self::lastprice(env, asset))
    }

    /// Returns up to `records` most recent historical price points (newest first, matching SEP-40).
    pub fn prices(env: Env, asset: Asset, records: u32) -> Option<Vec<PriceData>> {
        if records == 0 {
            return Some(Vec::new(&env));
        }
        let history: Vec<PriceData> = env
            .storage()
            .persistent()
            .get(&DataKey::History(asset.clone()))
            .unwrap_or_else(|| Vec::new(&env));
        if history.is_empty() {
            let latest = Self::lastprice(env.clone(), asset)?;
            let mut out = Vec::new(&env);
            out.push_back(latest);
            return Some(out);
        }
        let mut out = Vec::new(&env);
        let len = history.len();
        let take = records.min(len);
        for offset in 0..take {
            let idx = len - 1 - offset;
            out.push_back(history.get(idx).unwrap());
        }
        Some(out)
    }

    // -------------------------------------------------------------------------
    // Internal Helpers
    // -------------------------------------------------------------------------

    fn require_admin(env: &Env) {
        let admin = Self::admin(env.clone());
        admin.require_auth();
    }

    fn validate_nav_config(config: &NavConfig) -> Result<(), OracleError> {
        if config.base_nav <= 0 {
            return Err(OracleError::InvalidPrice);
        }
        if config.warn_age_secs == 0 || config.max_age_secs < config.warn_age_secs {
            return Err(OracleError::InvalidConfig);
        }
        if config.base_max_ltv_bps == 0
            || config.base_max_ltv_bps > 10_000
            || config.stale_max_ltv_bps > config.base_max_ltv_bps
        {
            return Err(OracleError::InvalidConfig);
        }
        Ok(())
    }

    fn register_asset(env: &Env, asset: &Asset) {
        let mut list: Vec<Asset> = env
            .storage()
            .instance()
            .get(&DataKey::AssetList)
            .unwrap_or_else(|| Vec::new(env));
        for i in 0..list.len() {
            if list.get(i).unwrap() == *asset {
                return;
            }
        }
        list.push_back(asset.clone());
        env.storage().instance().set(&DataKey::AssetList, &list);
    }

    fn push_history(env: &Env, asset: &Asset, record: PriceData) {
        let key = DataKey::History(asset.clone());
        let mut history: Vec<PriceData> = env
            .storage()
            .persistent()
            .get(&key)
            .unwrap_or_else(|| Vec::new(env));
        if history.len() >= MAX_HISTORY {
            history.remove(0);
        }
        history.push_back(record);
        env.storage().persistent().set(&key, &history);
    }

    fn read_external_median(
        env: &Env,
        feeds: &Vec<ExternalFeed>,
        target_decimals: u32,
        now: u64,
    ) -> (Option<i128>, u32) {
        let mut fresh_prices = Vec::new(env);
        for i in 0..feeds.len() {
            let feed = feeds.get(i).unwrap();
            let client = Sep40Client::new(env, &feed.oracle);
            let feed_decimals = client.decimals();
            if let Some(pd) = client.lastprice(&feed.asset) {
                let age = now.saturating_sub(pd.timestamp);
                if age <= feed.max_feed_age_secs {
                    if let Ok(normalized) = scale_price(pd.price, feed_decimals, target_decimals) {
                        fresh_prices.push_back(normalized);
                    }
                }
            }
        }
        let fresh_count = fresh_prices.len();
        (median_i128(env, &fresh_prices), fresh_count)
    }

    fn bump_instance(env: &Env) {
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_EXTEND);
    }

    /// Quantizes elapsed seconds down to SEP-40 `resolution` (e.g. 300s) so prices stay
    /// deterministic between Soroban transaction simulation and ledger inclusion.
    fn quantize_elapsed(env: &Env, elapsed_secs: u64) -> u64 {
        let res = Self::resolution(env.clone()) as u64;
        if res <= 1 {
            return elapsed_secs;
        }
        (elapsed_secs / res) * res
    }
}
