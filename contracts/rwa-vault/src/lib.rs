#![no_std]

#[cfg(test)]
mod test;

use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    panic_with_error, token, Address, Env, Symbol,
};

const INSTANCE_TTL_THRESHOLD: u32 = 17_280;
const INSTANCE_TTL_EXTEND: u32 = 518_400;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum VaultError {
    NotInitialized = 1,
    InvalidAmount = 2,
    NotAllowedHolder = 3,
    MissingNavPrice = 4,
    InsufficientLiquidity = 5,
    MathOverflow = 6,
    ZeroOutput = 7,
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
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VaultConfig {
    pub admin: Address,
    pub usdc: Address,
    pub rwa_token: Address,
    pub oracle: Address,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    Config,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Subscribed {
    #[topic]
    pub user: Address,
    pub usdc_amount: i128,
    pub shares: i128,
    pub nav_price: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Redeemed {
    #[topic]
    pub user: Address,
    pub shares_amount: i128,
    pub usdc_out: i128,
    pub nav_price: i128,
}

#[contractclient(name = "Sep40Client")]
#[allow(dead_code)]
pub trait Sep40Oracle {
    fn decimals(env: Env) -> u32;
    fn lastprice(env: Env, asset: Asset) -> Option<PriceData>;
}

#[contractclient(name = "RwaTokenClient")]
#[allow(dead_code)]
pub trait RwaToken {
    fn decimals(env: Env) -> u32;
    fn is_allowed(env: Env, account: Address) -> bool;
    fn mint(env: Env, to: Address, amount: i128);
    fn burn(env: Env, from: Address, amount: i128);
}

#[contract]
pub struct RwaVault;

#[contractimpl]
impl RwaVault {
    pub fn __constructor(
        env: Env,
        admin: Address,
        usdc: Address,
        rwa_token: Address,
        oracle: Address,
    ) {
        env.storage().instance().set(
            &DataKey::Config,
            &VaultConfig {
                admin,
                usdc,
                rwa_token,
                oracle,
            },
        );
    }

    pub fn config(env: Env) -> VaultConfig {
        env.storage()
            .instance()
            .get(&DataKey::Config)
            .unwrap_or_else(|| panic_with_error!(&env, VaultError::NotInitialized))
    }

    /// Tops up USDC yield reserve in the vault so redemptions at higher accrued NAV stay solvent.
    pub fn fund_yield_reserve(
        env: Env,
        funder: Address,
        usdc_amount: i128,
    ) -> Result<(), VaultError> {
        funder.require_auth();
        if usdc_amount <= 0 {
            return Err(VaultError::InvalidAmount);
        }
        let cfg = Self::config(env.clone());
        let usdc = token::Client::new(&env, &cfg.usdc);
        usdc.transfer(&funder, env.current_contract_address(), &usdc_amount);
        Self::bump_instance(&env);
        Ok(())
    }

    /// Previews how many RWA shares `usdc_amount` mints at the current oracle NAV.
    pub fn preview_subscribe(env: Env, usdc_amount: i128) -> Result<i128, VaultError> {
        if usdc_amount <= 0 {
            return Err(VaultError::InvalidAmount);
        }
        let cfg = Self::config(env.clone());
        let (nav_price, oracle_dec) = Self::read_nav(&env, &cfg)?;
        Self::usdc_to_shares(&env, &cfg, usdc_amount, nav_price, oracle_dec)
    }

    /// Previews how much USDC `shares_amount` redeems for at the current oracle NAV.
    pub fn preview_redeem(env: Env, shares_amount: i128) -> Result<i128, VaultError> {
        if shares_amount <= 0 {
            return Err(VaultError::InvalidAmount);
        }
        let cfg = Self::config(env.clone());
        let (nav_price, oracle_dec) = Self::read_nav(&env, &cfg)?;
        Self::shares_to_usdc(&env, &cfg, shares_amount, nav_price, oracle_dec)
    }

    /// Subscribes `usdc_amount` into yield-bearing RWA shares at the live `nav-oracle` price.
    /// Rejects non-allowlisted holders before moving funds.
    pub fn subscribe(env: Env, user: Address, usdc_amount: i128) -> Result<i128, VaultError> {
        user.require_auth();
        if usdc_amount <= 0 {
            return Err(VaultError::InvalidAmount);
        }
        let cfg = Self::config(env.clone());
        let rwa = RwaTokenClient::new(&env, &cfg.rwa_token);
        if !rwa.is_allowed(&user) {
            return Err(VaultError::NotAllowedHolder);
        }

        let (nav_price, oracle_dec) = Self::read_nav(&env, &cfg)?;
        let shares = Self::usdc_to_shares(&env, &cfg, usdc_amount, nav_price, oracle_dec)?;
        if shares <= 0 {
            return Err(VaultError::ZeroOutput);
        }

        let usdc = token::Client::new(&env, &cfg.usdc);
        usdc.transfer(&user, env.current_contract_address(), &usdc_amount);
        rwa.mint(&user, &shares);

        Subscribed {
            user,
            usdc_amount,
            shares,
            nav_price,
        }
        .publish(&env);
        Self::bump_instance(&env);
        Ok(shares)
    }

    /// Redeems `shares_amount` of RWA shares for USDC at the live `nav-oracle` price.
    pub fn redeem(env: Env, user: Address, shares_amount: i128) -> Result<i128, VaultError> {
        user.require_auth();
        if shares_amount <= 0 {
            return Err(VaultError::InvalidAmount);
        }
        let cfg = Self::config(env.clone());
        let (nav_price, oracle_dec) = Self::read_nav(&env, &cfg)?;
        let usdc_out = Self::shares_to_usdc(&env, &cfg, shares_amount, nav_price, oracle_dec)?;
        if usdc_out <= 0 {
            return Err(VaultError::ZeroOutput);
        }

        let usdc = token::Client::new(&env, &cfg.usdc);
        let vault_addr = env.current_contract_address();
        if usdc.balance(&vault_addr) < usdc_out {
            return Err(VaultError::InsufficientLiquidity);
        }

        let rwa = RwaTokenClient::new(&env, &cfg.rwa_token);
        rwa.burn(&user, &shares_amount);
        usdc.transfer(&vault_addr, &user, &usdc_out);

        Redeemed {
            user,
            shares_amount,
            usdc_out,
            nav_price,
        }
        .publish(&env);
        Self::bump_instance(&env);
        Ok(usdc_out)
    }

    // -------------------------------------------------------------------------
    // Internal Helpers
    // -------------------------------------------------------------------------

    fn read_nav(env: &Env, cfg: &VaultConfig) -> Result<(i128, u32), VaultError> {
        let oracle = Sep40Client::new(env, &cfg.oracle);
        let oracle_dec = oracle.decimals();
        let data = oracle
            .lastprice(&Asset::Stellar(cfg.rwa_token.clone()))
            .ok_or(VaultError::MissingNavPrice)?;
        if data.price <= 0 {
            return Err(VaultError::MissingNavPrice);
        }
        Ok((data.price, oracle_dec))
    }

    fn usdc_to_shares(
        env: &Env,
        cfg: &VaultConfig,
        usdc_amount: i128,
        nav_price: i128,
        oracle_dec: u32,
    ) -> Result<i128, VaultError> {
        let usdc_dec = token::Client::new(env, &cfg.usdc).decimals();
        let rwa_dec = RwaTokenClient::new(env, &cfg.rwa_token).decimals();
        let oracle_scale = 10_i128
            .checked_pow(oracle_dec)
            .ok_or(VaultError::MathOverflow)?;
        let num = usdc_amount
            .checked_mul(oracle_scale)
            .ok_or(VaultError::MathOverflow)?;
        if rwa_dec >= usdc_dec {
            let dec_scale = 10_i128
                .checked_pow(rwa_dec - usdc_dec)
                .ok_or(VaultError::MathOverflow)?;
            let scaled_num = num.checked_mul(dec_scale).ok_or(VaultError::MathOverflow)?;
            Ok(scaled_num / nav_price)
        } else {
            let dec_scale = 10_i128
                .checked_pow(usdc_dec - rwa_dec)
                .ok_or(VaultError::MathOverflow)?;
            let denom = nav_price
                .checked_mul(dec_scale)
                .ok_or(VaultError::MathOverflow)?;
            Ok(num / denom)
        }
    }

    fn shares_to_usdc(
        env: &Env,
        cfg: &VaultConfig,
        shares_amount: i128,
        nav_price: i128,
        oracle_dec: u32,
    ) -> Result<i128, VaultError> {
        let usdc_dec = token::Client::new(env, &cfg.usdc).decimals();
        let rwa_dec = RwaTokenClient::new(env, &cfg.rwa_token).decimals();
        let oracle_scale = 10_i128
            .checked_pow(oracle_dec)
            .ok_or(VaultError::MathOverflow)?;
        let num = shares_amount
            .checked_mul(nav_price)
            .ok_or(VaultError::MathOverflow)?;
        if usdc_dec >= rwa_dec {
            let dec_scale = 10_i128
                .checked_pow(usdc_dec - rwa_dec)
                .ok_or(VaultError::MathOverflow)?;
            let scaled_num = num.checked_mul(dec_scale).ok_or(VaultError::MathOverflow)?;
            Ok(scaled_num / oracle_scale)
        } else {
            let dec_scale = 10_i128
                .checked_pow(rwa_dec - usdc_dec)
                .ok_or(VaultError::MathOverflow)?;
            let denom = oracle_scale
                .checked_mul(dec_scale)
                .ok_or(VaultError::MathOverflow)?;
            Ok(num / denom)
        }
    }

    fn bump_instance(env: &Env) {
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_EXTEND);
    }
}
