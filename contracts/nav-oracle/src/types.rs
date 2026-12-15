use soroban_sdk::{contracttype, Address, Symbol, Vec};

/// SEP-40 Asset identifier (compatible with Blend v2, Reflector, RedStone).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq, Ord, PartialOrd)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

/// SEP-40 Price record.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

/// External SEP-40 oracle source used for cross-checking or proxying.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ExternalFeed {
    /// Contract ID of the external SEP-40 oracle (e.g. RedStone, Reflector).
    pub oracle: Address,
    /// Asset key expected by that oracle (RedStone uses `Stellar(id)`, Reflector uses `Other(sym)`).
    pub asset: Asset,
    /// Maximum acceptable age of a reading from this feed in seconds.
    pub max_feed_age_secs: u64,
}

/// Risk guard state consumed by `credit-router` to gate new borrows without triggering
/// false weekend liquidations in Blend.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum GuardStatus {
    /// Fresh NAV and external sources agree within `max_dev_bps`.
    Normal,
    /// NAV age exceeded `warn_age_secs` (e.g. weekend); new-borrow LTV is tightened.
    StaleTightened,
    /// Severe staleness (`> max_age_secs`), source divergence (`> max_dev_bps`), or missing required feeds.
    Paused,
}

/// Configuration for a yield-bearing RWA NAV feed.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct NavConfig {
    /// Authorized publisher (issuer or keeper) for `publish_nav`.
    pub publisher: Address,
    /// Last officially published NAV scaled to oracle `decimals`.
    pub base_nav: i128,
    /// Ledger/Unix timestamp (seconds) of `base_nav`.
    pub base_timestamp: u64,
    /// Stated annualized yield in basis points (e.g. 450 = 4.50% APR).
    pub apr_bps: u32,
    /// Max allowed single-update deviation from current accrued price (bps).
    pub max_jump_bps: u32,
    /// Max allowed deviation from external median before pausing new borrows (bps).
    pub max_dev_bps: u32,
    /// Age threshold (seconds) after which LTV tightens to `stale_max_ltv_bps`.
    pub warn_age_secs: u64,
    /// Age threshold (seconds) after which accrual caps and new borrows pause.
    pub max_age_secs: u64,
    /// Max LTV (bps) under `GuardStatus::Normal` (e.g. 8000 = 80%).
    pub base_max_ltv_bps: u32,
    /// Max LTV (bps) under `GuardStatus::StaleTightened` (e.g. 6000 = 60%).
    pub stale_max_ltv_bps: u32,
    /// External SEP-40 feeds used to cross-check NAV.
    pub external_feeds: Vec<ExternalFeed>,
    /// If true, at least one fresh external feed must be available or status becomes `Paused`.
    pub require_external: bool,
}

/// Configuration for a multi-source proxied asset (e.g. USDC across RedStone + Reflector).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProxyConfig {
    pub external_feeds: Vec<ExternalFeed>,
    pub max_dev_bps: u32,
    /// Optional static fallback price (scaled to oracle `decimals`) if all feeds are unavailable.
    pub fallback_price: Option<i128>,
}

/// Full risk report returned by `guard_report(asset)`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GuardReport {
    pub status: GuardStatus,
    pub accrued_price: i128,
    pub external_median: Option<i128>,
    pub fresh_sources: u32,
    pub total_sources: u32,
    pub deviation_bps: u32,
    pub effective_max_ltv_bps: u32,
    pub nav_age_secs: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    Admin,
    BaseAsset,
    Decimals,
    Resolution,
    AssetList,
    NavConfig(Asset),
    ProxyConfig(Asset),
    History(Asset),
}
