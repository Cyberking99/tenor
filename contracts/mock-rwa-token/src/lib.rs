#![no_std]

#[cfg(test)]
mod test;

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, Address,
    Env, String,
};

const INSTANCE_TTL_THRESHOLD: u32 = 17_280;
const INSTANCE_TTL_EXTEND: u32 = 518_400;
const BALANCE_TTL_THRESHOLD: u32 = 17_280;
const BALANCE_TTL_EXTEND: u32 = 518_400;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum RwaTokenError {
    NotInitialized = 1,
    InvalidAmount = 2,
    InsufficientBalance = 3,
    InsufficientAllowance = 4,
    NotAllowedHolder = 5,
    ClawbackDisabled = 6,
    InvalidExpiration = 7,
    MathOverflow = 8,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TokenMetadata {
    pub decimals: u32,
    pub name: String,
    pub symbol: String,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ComplianceInfo {
    pub allowlist_enabled: bool,
    pub clawback_enabled: bool,
    pub issuer_name: String,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AllowanceValue {
    pub amount: i128,
    pub expiration_ledger: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    Admin,
    Minter,
    Metadata,
    Compliance,
    TotalSupply,
    Balance(Address),
    Allowance(Address, Address),
    Allowed(Address),
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AllowlistUpdated {
    #[topic]
    pub account: Address,
    pub allowed: bool,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ClawbackExecuted {
    #[topic]
    pub from: Address,
    pub amount: i128,
}

#[contract]
pub struct MockRwaToken;

#[contractimpl]
impl MockRwaToken {
    /// Initializes the testnet mock regulated T-bill token.
    pub fn __constructor(
        env: Env,
        admin: Address,
        minter: Address,
        metadata: TokenMetadata,
        compliance: ComplianceInfo,
    ) {
        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage().instance().set(&DataKey::Minter, &minter);
        env.storage().instance().set(&DataKey::Metadata, &metadata);
        env.storage()
            .instance()
            .set(&DataKey::Compliance, &compliance);
        env.storage().instance().set(&DataKey::TotalSupply, &0_i128);
        // Admin and minter are pre-allowlisted so vaults and pools can hold/route shares.
        env.storage()
            .persistent()
            .set(&DataKey::Allowed(admin), &true);
        env.storage()
            .persistent()
            .set(&DataKey::Allowed(minter), &true);
    }

    // -------------------------------------------------------------------------
    // Admin & Regulated RWA Compliance Controls
    // -------------------------------------------------------------------------

    pub fn admin(env: Env) -> Address {
        env.storage()
            .instance()
            .get(&DataKey::Admin)
            .unwrap_or_else(|| panic_with_error!(&env, RwaTokenError::NotInitialized))
    }

    pub fn minter(env: Env) -> Address {
        env.storage()
            .instance()
            .get(&DataKey::Minter)
            .unwrap_or_else(|| panic_with_error!(&env, RwaTokenError::NotInitialized))
    }

    pub fn set_minter(env: Env, new_minter: Address) {
        Self::admin(env.clone()).require_auth();
        env.storage().instance().set(&DataKey::Minter, &new_minter);
        env.storage()
            .persistent()
            .set(&DataKey::Allowed(new_minter), &true);
        Self::bump_instance(&env);
    }

    pub fn compliance_info(env: Env) -> ComplianceInfo {
        env.storage()
            .instance()
            .get(&DataKey::Compliance)
            .unwrap_or_else(|| panic_with_error!(&env, RwaTokenError::NotInitialized))
    }

    pub fn allowlist_enabled(env: Env) -> bool {
        Self::compliance_info(env).allowlist_enabled
    }

    pub fn clawback_enabled(env: Env) -> bool {
        Self::compliance_info(env).clawback_enabled
    }

    pub fn is_allowed(env: Env, account: Address) -> bool {
        if !Self::allowlist_enabled(env.clone()) {
            return true;
        }
        env.storage()
            .persistent()
            .get(&DataKey::Allowed(account))
            .unwrap_or(false)
    }

    pub fn set_allowed(env: Env, account: Address, allowed: bool) {
        Self::admin(env.clone()).require_auth();
        env.storage()
            .persistent()
            .set(&DataKey::Allowed(account.clone()), &allowed);
        AllowlistUpdated { account, allowed }.publish(&env);
        Self::bump_instance(&env);
    }

    pub fn set_allowlist_enabled(env: Env, enabled: bool) {
        Self::admin(env.clone()).require_auth();
        let mut info = Self::compliance_info(env.clone());
        info.allowlist_enabled = enabled;
        env.storage().instance().set(&DataKey::Compliance, &info);
        Self::bump_instance(&env);
    }

    /// Mints shares to an allowlisted holder. Callable by the authorized minter (`rwa-vault`).
    pub fn mint(env: Env, to: Address, amount: i128) -> Result<(), RwaTokenError> {
        Self::minter(env.clone()).require_auth();
        Self::check_nonnegative(amount)?;
        Self::require_allowed(&env, &to)?;

        if amount > 0 {
            let bal = Self::read_balance(&env, &to);
            let next = bal.checked_add(amount).ok_or(RwaTokenError::MathOverflow)?;
            Self::write_balance(&env, &to, next);
            let supply = Self::total_supply(env.clone());
            let next_supply = supply
                .checked_add(amount)
                .ok_or(RwaTokenError::MathOverflow)?;
            env.storage()
                .instance()
                .set(&DataKey::TotalSupply, &next_supply);
        }
        Self::bump_instance(&env);
        Ok(())
    }

    /// Issuer clawback (admin-only). Burns shares directly from `from` when clawback is enabled.
    pub fn clawback(env: Env, from: Address, amount: i128) -> Result<(), RwaTokenError> {
        Self::admin(env.clone()).require_auth();
        if !Self::clawback_enabled(env.clone()) {
            return Err(RwaTokenError::ClawbackDisabled);
        }
        Self::check_nonnegative(amount)?;
        Self::spend_balance(&env, &from, amount)?;
        let supply = Self::total_supply(env.clone());
        env.storage()
            .instance()
            .set(&DataKey::TotalSupply, &(supply - amount));
        ClawbackExecuted { from, amount }.publish(&env);
        Self::bump_instance(&env);
        Ok(())
    }

    pub fn total_supply(env: Env) -> i128 {
        env.storage()
            .instance()
            .get(&DataKey::TotalSupply)
            .unwrap_or(0)
    }

    // -------------------------------------------------------------------------
    // SEP-41 Standard Token Interface
    // -------------------------------------------------------------------------

    pub fn decimals(env: Env) -> u32 {
        Self::read_metadata(&env).decimals
    }

    pub fn name(env: Env) -> String {
        Self::read_metadata(&env).name
    }

    pub fn symbol(env: Env) -> String {
        Self::read_metadata(&env).symbol
    }

    pub fn balance(env: Env, id: Address) -> i128 {
        Self::read_balance(&env, &id)
    }

    pub fn allowance(env: Env, from: Address, spender: Address) -> i128 {
        let key = DataKey::Allowance(from, spender);
        match env
            .storage()
            .temporary()
            .get::<DataKey, AllowanceValue>(&key)
        {
            Some(val) if val.expiration_ledger >= env.ledger().sequence() => val.amount,
            _ => 0,
        }
    }

    pub fn approve(
        env: Env,
        from: Address,
        spender: Address,
        amount: i128,
        expiration_ledger: u32,
    ) -> Result<(), RwaTokenError> {
        from.require_auth();
        Self::check_nonnegative(amount)?;
        if amount > 0 && expiration_ledger < env.ledger().sequence() {
            return Err(RwaTokenError::InvalidExpiration);
        }
        let key = DataKey::Allowance(from, spender);
        let val = AllowanceValue {
            amount,
            expiration_ledger,
        };
        env.storage().temporary().set(&key, &val);
        if amount > 0 {
            let live_for = expiration_ledger
                .saturating_sub(env.ledger().sequence())
                .saturating_add(1);
            env.storage()
                .temporary()
                .extend_ttl(&key, live_for, live_for);
        }
        Self::bump_instance(&env);
        Ok(())
    }

    pub fn transfer(
        env: Env,
        from: Address,
        to: Address,
        amount: i128,
    ) -> Result<(), RwaTokenError> {
        from.require_auth();
        Self::check_nonnegative(amount)?;
        Self::require_allowed(&env, &from)?;
        Self::require_allowed(&env, &to)?;
        Self::move_balance(&env, &from, &to, amount)?;
        Self::bump_instance(&env);
        Ok(())
    }

    pub fn transfer_from(
        env: Env,
        spender: Address,
        from: Address,
        to: Address,
        amount: i128,
    ) -> Result<(), RwaTokenError> {
        spender.require_auth();
        Self::check_nonnegative(amount)?;
        Self::require_allowed(&env, &from)?;
        Self::require_allowed(&env, &to)?;
        Self::spend_allowance(&env, &from, &spender, amount)?;
        Self::move_balance(&env, &from, &to, amount)?;
        Self::bump_instance(&env);
        Ok(())
    }

    pub fn burn(env: Env, from: Address, amount: i128) -> Result<(), RwaTokenError> {
        from.require_auth();
        Self::check_nonnegative(amount)?;
        Self::spend_balance(&env, &from, amount)?;
        let supply = Self::total_supply(env.clone());
        env.storage()
            .instance()
            .set(&DataKey::TotalSupply, &(supply - amount));
        Self::bump_instance(&env);
        Ok(())
    }

    pub fn burn_from(
        env: Env,
        spender: Address,
        from: Address,
        amount: i128,
    ) -> Result<(), RwaTokenError> {
        spender.require_auth();
        Self::check_nonnegative(amount)?;
        Self::spend_allowance(&env, &from, &spender, amount)?;
        Self::spend_balance(&env, &from, amount)?;
        let supply = Self::total_supply(env.clone());
        env.storage()
            .instance()
            .set(&DataKey::TotalSupply, &(supply - amount));
        Self::bump_instance(&env);
        Ok(())
    }

    // -------------------------------------------------------------------------
    // Internal Helpers
    // -------------------------------------------------------------------------

    fn read_metadata(env: &Env) -> TokenMetadata {
        env.storage()
            .instance()
            .get(&DataKey::Metadata)
            .unwrap_or_else(|| panic_with_error!(env, RwaTokenError::NotInitialized))
    }

    fn check_nonnegative(amount: i128) -> Result<(), RwaTokenError> {
        if amount < 0 {
            return Err(RwaTokenError::InvalidAmount);
        }
        Ok(())
    }

    fn require_allowed(env: &Env, account: &Address) -> Result<(), RwaTokenError> {
        if !Self::is_allowed(env.clone(), account.clone()) {
            return Err(RwaTokenError::NotAllowedHolder);
        }
        Ok(())
    }

    fn read_balance(env: &Env, id: &Address) -> i128 {
        env.storage()
            .persistent()
            .get(&DataKey::Balance(id.clone()))
            .unwrap_or(0)
    }

    fn write_balance(env: &Env, id: &Address, amount: i128) {
        let key = DataKey::Balance(id.clone());
        env.storage().persistent().set(&key, &amount);
        env.storage()
            .persistent()
            .extend_ttl(&key, BALANCE_TTL_THRESHOLD, BALANCE_TTL_EXTEND);
    }

    fn spend_balance(env: &Env, from: &Address, amount: i128) -> Result<(), RwaTokenError> {
        let bal = Self::read_balance(env, from);
        if bal < amount {
            return Err(RwaTokenError::InsufficientBalance);
        }
        Self::write_balance(env, from, bal - amount);
        Ok(())
    }

    fn move_balance(
        env: &Env,
        from: &Address,
        to: &Address,
        amount: i128,
    ) -> Result<(), RwaTokenError> {
        if amount == 0 || from == to {
            return Ok(());
        }
        Self::spend_balance(env, from, amount)?;
        let to_bal = Self::read_balance(env, to);
        let next = to_bal
            .checked_add(amount)
            .ok_or(RwaTokenError::MathOverflow)?;
        Self::write_balance(env, to, next);
        Ok(())
    }

    fn spend_allowance(
        env: &Env,
        from: &Address,
        spender: &Address,
        amount: i128,
    ) -> Result<(), RwaTokenError> {
        let key = DataKey::Allowance(from.clone(), spender.clone());
        let mut val: AllowanceValue = env
            .storage()
            .temporary()
            .get(&key)
            .ok_or(RwaTokenError::InsufficientAllowance)?;
        if val.expiration_ledger < env.ledger().sequence() || val.amount < amount {
            return Err(RwaTokenError::InsufficientAllowance);
        }
        val.amount -= amount;
        env.storage().temporary().set(&key, &val);
        Ok(())
    }

    fn bump_instance(env: &Env) {
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_EXTEND);
    }
}
