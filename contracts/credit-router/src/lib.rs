#![no_std]

#[cfg(test)]
mod test;

use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    panic_with_error, Address, Env, Map, Symbol, Vec,
};

const INSTANCE_TTL_THRESHOLD: u32 = 17_280;
const INSTANCE_TTL_EXTEND: u32 = 518_400;

/// Blend v2 fixed-point scaling for `b_rate` and `d_rate` (10^12).
pub const BLEND_RATE_SCALAR: i128 = 1_000_000_000_000;
/// Blend v2 fixed-point scaling for `c_factor` and `l_factor` (10^7).
pub const BLEND_FACTOR_SCALAR: i128 = 10_000_000;
pub const BPS_DENOM: i128 = 10_000;

/// Blend v2 RequestType codes.
pub const REQ_SUPPLY_COLLATERAL: u32 = 2;
pub const REQ_WITHDRAW_COLLATERAL: u32 = 3;
pub const REQ_BORROW: u32 = 4;
pub const REQ_REPAY: u32 = 5;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum RouterError {
    NotInitialized = 1,
    InvalidAmount = 2,
    BorrowsPaused = 3,
    ExceedsGuardedLtv = 4,
    NoCollateral = 5,
    MissingOraclePrice = 6,
    NoDebtToRepay = 7,
    MathOverflow = 8,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum GuardStatus {
    Normal,
    StaleTightened,
    Paused,
}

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

/// Exact Blend Pool V2 ABI types (verified against live TestnetV2 contract).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Request {
    pub address: Address,
    pub amount: i128,
    pub request_type: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Positions {
    pub collateral: Map<u32, i128>,
    pub liabilities: Map<u32, i128>,
    pub supply: Map<u32, i128>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ReserveConfig {
    pub c_factor: u32,
    pub decimals: u32,
    pub enabled: bool,
    pub index: u32,
    pub l_factor: u32,
    pub max_util: u32,
    pub r_base: u32,
    pub r_one: u32,
    pub r_three: u32,
    pub r_two: u32,
    pub reactivity: u32,
    pub supply_cap: i128,
    pub util: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ReserveData {
    pub b_rate: i128,
    pub b_supply: i128,
    pub backstop_credit: i128,
    pub d_rate: i128,
    pub d_supply: i128,
    pub ir_mod: i128,
    pub last_time: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Reserve {
    pub asset: Address,
    pub config: ReserveConfig,
    pub data: ReserveData,
    pub scalar: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RouterConfig {
    pub admin: Address,
    pub pool: Address,
    pub oracle: Address,
    pub vault: Address,
    pub rwa_token: Address,
    pub usdc: Address,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PositionSummary {
    pub collateral_shares: i128,
    pub collateral_usd: i128,
    pub debt_usdc: i128,
    pub debt_usd: i128,
    pub current_ltv_bps: u32,
    /// Health factor in basis points relative to Blend liquidation threshold (`10_000` = 1.00x).
    /// Returns `u32::MAX` when `debt_usd == 0`.
    pub health_factor_bps: u32,
    pub effective_max_ltv_bps: u32,
    pub max_additional_borrow_usdc: i128,
    pub guard_status: GuardStatus,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    Config,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DepositedAndCollateralized {
    #[topic]
    pub user: Address,
    pub usdc_amount: i128,
    pub shares_supplied: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BorrowAndPaid {
    #[topic]
    pub user: Address,
    #[topic]
    pub recipient: Address,
    pub amount: i128,
    pub post_ltv_bps: u32,
    pub guard_status: GuardStatus,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DebtRepaid {
    #[topic]
    pub user: Address,
    pub amount: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Deleveraged {
    #[topic]
    pub user: Address,
    pub shares_redeemed: i128,
    pub usdc_out: i128,
    pub usdc_repaid: i128,
}

#[contractclient(name = "NavOracleClient")]
#[allow(dead_code)]
pub trait NavOracleInterface {
    fn decimals(env: Env) -> u32;
    fn lastprice(env: Env, asset: Asset) -> Option<PriceData>;
    fn guard_report(env: Env, asset: Asset) -> GuardReport;
}

#[contractclient(name = "BlendPoolClient")]
#[allow(dead_code)]
pub trait BlendPoolInterface {
    fn get_reserve(env: Env, asset: Address) -> Reserve;
    fn get_positions(env: Env, address: Address) -> Positions;
    fn submit(
        env: Env,
        from: Address,
        spender: Address,
        to: Address,
        requests: Vec<Request>,
    ) -> Positions;
}

#[contractclient(name = "RwaVaultClient")]
#[allow(dead_code)]
pub trait RwaVaultInterface {
    fn subscribe(env: Env, user: Address, usdc_amount: i128) -> i128;
    fn redeem(env: Env, user: Address, shares_amount: i128) -> i128;
}

#[contract]
pub struct CreditRouter;

#[contractimpl]
impl CreditRouter {
    pub fn __constructor(env: Env, config: RouterConfig) {
        env.storage().instance().set(&DataKey::Config, &config);
    }

    pub fn config(env: Env) -> RouterConfig {
        env.storage()
            .instance()
            .get(&DataKey::Config)
            .unwrap_or_else(|| panic_with_error!(&env, RouterError::NotInitialized))
    }

    /// 1-tx Save & Earn flow: subscribes `usdc_amount` into yield-bearing RWA shares and supplies
    /// them as collateral into the Blend v2 pool.
    pub fn deposit_and_collateralize(
        env: Env,
        user: Address,
        usdc_amount: i128,
    ) -> Result<i128, RouterError> {
        user.require_auth();
        if usdc_amount <= 0 {
            return Err(RouterError::InvalidAmount);
        }
        let cfg = Self::config(env.clone());

        let vault = RwaVaultClient::new(&env, &cfg.vault);
        let shares = vault.subscribe(&user, &usdc_amount);

        let pool = BlendPoolClient::new(&env, &cfg.pool);
        let mut reqs = Vec::new(&env);
        reqs.push_back(Request {
            address: cfg.rwa_token.clone(),
            amount: shares,
            request_type: REQ_SUPPLY_COLLATERAL,
        });
        pool.submit(&user, &user, &user, &reqs);

        DepositedAndCollateralized {
            user,
            usdc_amount,
            shares_supplied: shares,
        }
        .publish(&env);
        Self::bump_instance(&env);
        Ok(shares)
    }

    /// 1-tx Guarded Borrow-to-Pay flow:
    /// 1. Queries `nav-oracle.guard_report(rwa_token)`.
    /// 2. Rejects if `GuardStatus::Paused` or if post-borrow LTV exceeds `effective_max_ltv_bps`.
    /// 3. Borrows `borrow_amount` USDC from Blend directly to `recipient` (`from: user, to: recipient`).
    pub fn borrow_and_pay(
        env: Env,
        user: Address,
        borrow_amount: i128,
        recipient: Address,
    ) -> Result<GuardReport, RouterError> {
        user.require_auth();
        if borrow_amount <= 0 {
            return Err(RouterError::InvalidAmount);
        }
        let cfg = Self::config(env.clone());
        let oracle = NavOracleClient::new(&env, &cfg.oracle);
        let report = oracle.guard_report(&Asset::Stellar(cfg.rwa_token.clone()));

        if report.status == GuardStatus::Paused || report.effective_max_ltv_bps == 0 {
            return Err(RouterError::BorrowsPaused);
        }

        let (collateral_usd, debt_usd, usdc_price, usdc_scalar) =
            Self::position_usd_metrics(&env, &cfg, &user, report.accrued_price)?;
        if collateral_usd <= 0 {
            return Err(RouterError::NoCollateral);
        }

        let add_debt_usd = borrow_amount
            .checked_mul(usdc_price)
            .ok_or(RouterError::MathOverflow)?
            / usdc_scalar;
        let new_debt_usd = debt_usd
            .checked_add(add_debt_usd)
            .ok_or(RouterError::MathOverflow)?;

        // Ceiling division so any breach above `effective_max_ltv_bps` is strictly rejected.
        let post_ltv_bps = Self::ratio_bps_ceil(new_debt_usd, collateral_usd)?;
        if post_ltv_bps > report.effective_max_ltv_bps {
            return Err(RouterError::ExceedsGuardedLtv);
        }

        let pool = BlendPoolClient::new(&env, &cfg.pool);
        let mut reqs = Vec::new(&env);
        reqs.push_back(Request {
            address: cfg.usdc.clone(),
            amount: borrow_amount,
            request_type: REQ_BORROW,
        });
        pool.submit(&user, &user, &recipient, &reqs);

        BorrowAndPaid {
            user,
            recipient,
            amount: borrow_amount,
            post_ltv_bps,
            guard_status: report.status,
        }
        .publish(&env);
        Self::bump_instance(&env);
        Ok(report)
    }

    /// Repays USDC debt on Blend. Always open even when `GuardStatus::Paused`.
    pub fn repay_debt(env: Env, user: Address, amount: i128) -> Result<(), RouterError> {
        user.require_auth();
        if amount <= 0 {
            return Err(RouterError::InvalidAmount);
        }
        let cfg = Self::config(env.clone());
        let pool = BlendPoolClient::new(&env, &cfg.pool);
        let mut reqs = Vec::new(&env);
        reqs.push_back(Request {
            address: cfg.usdc.clone(),
            amount,
            request_type: REQ_REPAY,
        });
        pool.submit(&user, &user, &user, &reqs);

        DebtRepaid { user, amount }.publish(&env);
        Self::bump_instance(&env);
        Ok(())
    }

    /// 1-tx Atomic Deleverage (`withdraw collateral -> redeem at NAV -> repay Blend debt`).
    /// Callable directly by the user OR by the delegated Auto-Protect keeper via `protect-policy`.
    /// Always open even when `GuardStatus::Paused`.
    pub fn atomic_deleverage(
        env: Env,
        user: Address,
        shares_to_redeem: i128,
    ) -> Result<i128, RouterError> {
        user.require_auth();
        if shares_to_redeem <= 0 {
            return Err(RouterError::InvalidAmount);
        }
        let cfg = Self::config(env.clone());
        let pool = BlendPoolClient::new(&env, &cfg.pool);

        // Read current debt so we never over-repay.
        let usdc_res = pool.get_reserve(&cfg.usdc);
        let pos = pool.get_positions(&user);
        let d_tokens = pos.liabilities.get(usdc_res.config.index).unwrap_or(0);
        let current_debt = Self::underlying_amount(d_tokens, usdc_res.data.d_rate)?;
        if current_debt <= 0 {
            return Err(RouterError::NoDebtToRepay);
        }

        // 1. Withdraw RWA collateral slice from Blend
        let mut withdraw_reqs = Vec::new(&env);
        withdraw_reqs.push_back(Request {
            address: cfg.rwa_token.clone(),
            amount: shares_to_redeem,
            request_type: REQ_WITHDRAW_COLLATERAL,
        });
        pool.submit(&user, &user, &user, &withdraw_reqs);

        // 2. Redeem RWA shares for USDC in primary market vault
        let vault = RwaVaultClient::new(&env, &cfg.vault);
        let usdc_out = vault.redeem(&user, &shares_to_redeem);

        // 3. Repay Blend debt (capped at current_debt; any surplus stays in user's wallet)
        let repay_amount = usdc_out.min(current_debt);
        let mut repay_reqs = Vec::new(&env);
        repay_reqs.push_back(Request {
            address: cfg.usdc.clone(),
            amount: repay_amount,
            request_type: REQ_REPAY,
        });
        pool.submit(&user, &user, &user, &repay_reqs);

        Deleveraged {
            user,
            shares_redeemed: shares_to_redeem,
            usdc_out,
            usdc_repaid: repay_amount,
        }
        .publish(&env);
        Self::bump_instance(&env);
        Ok(repay_amount)
    }

    /// Returns a comprehensive position & guard health summary for UI, keeper, and `protect-policy`.
    pub fn position_summary(env: Env, user: Address) -> Result<PositionSummary, RouterError> {
        let cfg = Self::config(env.clone());
        let oracle = NavOracleClient::new(&env, &cfg.oracle);
        let report = oracle.guard_report(&Asset::Stellar(cfg.rwa_token.clone()));

        let pool = BlendPoolClient::new(&env, &cfg.pool);
        let rwa_res = pool.get_reserve(&cfg.rwa_token);
        let usdc_res = pool.get_reserve(&cfg.usdc);
        let pos = pool.get_positions(&user);

        let b_tokens = pos.collateral.get(rwa_res.config.index).unwrap_or(0);
        let d_tokens = pos.liabilities.get(usdc_res.config.index).unwrap_or(0);
        let collateral_shares = Self::underlying_amount(b_tokens, rwa_res.data.b_rate)?;
        let debt_usdc = Self::underlying_amount(d_tokens, usdc_res.data.d_rate)?;

        let usdc_price = oracle
            .lastprice(&Asset::Stellar(cfg.usdc.clone()))
            .ok_or(RouterError::MissingOraclePrice)?
            .price;
        if usdc_price <= 0 {
            return Err(RouterError::MissingOraclePrice);
        }

        let collateral_usd = collateral_shares
            .checked_mul(report.accrued_price)
            .ok_or(RouterError::MathOverflow)?
            / rwa_res.scalar;
        let debt_usd = debt_usdc
            .checked_mul(usdc_price)
            .ok_or(RouterError::MathOverflow)?
            / usdc_res.scalar;

        let current_ltv_bps = if collateral_usd > 0 {
            Self::ratio_bps_ceil(debt_usd, collateral_usd)?
        } else {
            0
        };

        // Health factor relative to Blend's collateral & liability factors:
        // effective_collateral = collateral_usd * c_factor / 10^7
        // effective_liability  = debt_usd * 10^7 / l_factor
        // health_factor_bps    = (effective_collateral * 10_000) / effective_liability
        let health_factor_bps = if debt_usd == 0 {
            u32::MAX
        } else {
            let eff_col = collateral_usd
                .checked_mul(rwa_res.config.c_factor as i128)
                .ok_or(RouterError::MathOverflow)?
                / BLEND_FACTOR_SCALAR;
            let eff_liab = debt_usd
                .checked_mul(BLEND_FACTOR_SCALAR)
                .ok_or(RouterError::MathOverflow)?
                / (usdc_res.config.l_factor as i128);
            if eff_liab <= 0 {
                u32::MAX
            } else {
                let hf = eff_col
                    .checked_mul(BPS_DENOM)
                    .ok_or(RouterError::MathOverflow)?
                    / eff_liab;
                if hf > u32::MAX as i128 {
                    u32::MAX
                } else {
                    hf as u32
                }
            }
        };

        let max_debt_usd = collateral_usd
            .checked_mul(report.effective_max_ltv_bps as i128)
            .ok_or(RouterError::MathOverflow)?
            / BPS_DENOM;
        let headroom_usd = (max_debt_usd - debt_usd).max(0);
        let max_additional_borrow_usdc = headroom_usd
            .checked_mul(usdc_res.scalar)
            .ok_or(RouterError::MathOverflow)?
            / usdc_price;

        Ok(PositionSummary {
            collateral_shares,
            collateral_usd,
            debt_usdc,
            debt_usd,
            current_ltv_bps,
            health_factor_bps,
            effective_max_ltv_bps: report.effective_max_ltv_bps,
            max_additional_borrow_usdc,
            guard_status: report.status,
        })
    }

    // -------------------------------------------------------------------------
    // Internal Helpers
    // -------------------------------------------------------------------------

    fn position_usd_metrics(
        env: &Env,
        cfg: &RouterConfig,
        user: &Address,
        rwa_price: i128,
    ) -> Result<(i128, i128, i128, i128), RouterError> {
        let oracle = NavOracleClient::new(env, &cfg.oracle);
        let usdc_price = oracle
            .lastprice(&Asset::Stellar(cfg.usdc.clone()))
            .ok_or(RouterError::MissingOraclePrice)?
            .price;
        if usdc_price <= 0 {
            return Err(RouterError::MissingOraclePrice);
        }

        let pool = BlendPoolClient::new(env, &cfg.pool);
        let rwa_res = pool.get_reserve(&cfg.rwa_token);
        let usdc_res = pool.get_reserve(&cfg.usdc);
        let pos = pool.get_positions(user);

        let b_tokens = pos.collateral.get(rwa_res.config.index).unwrap_or(0);
        let d_tokens = pos.liabilities.get(usdc_res.config.index).unwrap_or(0);
        let collateral_shares = Self::underlying_amount(b_tokens, rwa_res.data.b_rate)?;
        let debt_usdc = Self::underlying_amount(d_tokens, usdc_res.data.d_rate)?;

        let collateral_usd = collateral_shares
            .checked_mul(rwa_price)
            .ok_or(RouterError::MathOverflow)?
            / rwa_res.scalar;
        let debt_usd = debt_usdc
            .checked_mul(usdc_price)
            .ok_or(RouterError::MathOverflow)?
            / usdc_res.scalar;

        Ok((collateral_usd, debt_usd, usdc_price, usdc_res.scalar))
    }

    fn underlying_amount(scaled_tokens: i128, rate: i128) -> Result<i128, RouterError> {
        if scaled_tokens <= 0 {
            return Ok(0);
        }
        let prod = scaled_tokens
            .checked_mul(rate)
            .ok_or(RouterError::MathOverflow)?;
        Ok(prod / BLEND_RATE_SCALAR)
    }

    fn ratio_bps_ceil(num: i128, denom: i128) -> Result<u32, RouterError> {
        if num <= 0 {
            return Ok(0);
        }
        if denom <= 0 {
            return Ok(u32::MAX);
        }
        let scaled = num
            .checked_mul(BPS_DENOM)
            .ok_or(RouterError::MathOverflow)?;
        let bps = scaled
            .checked_add(denom - 1)
            .ok_or(RouterError::MathOverflow)?
            / denom;
        if bps > u32::MAX as i128 {
            Ok(u32::MAX)
        } else {
            Ok(bps as u32)
        }
    }

    fn bump_instance(env: &Env) {
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_EXTEND);
    }
}
