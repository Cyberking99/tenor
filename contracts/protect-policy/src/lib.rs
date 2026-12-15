#![no_std]

#[cfg(test)]
mod test;

use soroban_sdk::{
    auth::{Context, ContractContext},
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    panic_with_error, Address, Bytes, BytesN, Env, String, Symbol, TryFromVal, Vec,
};

const PERSISTENT_TTL_THRESHOLD: u32 = 17_280;
const PERSISTENT_TTL_EXTEND: u32 = 518_400;
const MAX_HISTORY_ENTRIES: u32 = 256;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum ProtectPolicyError {
    NotInstalled = 1,
    InvalidParams = 2,
    NoAuthenticatedSigner = 3,
    UnauthorizedContext = 4,
    UnauthorizedContract = 5,
    UnauthorizedFunction = 6,
    InvalidArguments = 7,
    PositionHealthy = 8,
    DailyCapExceeded = 9,
    MathOverflow = 10,
}

// -----------------------------------------------------------------------------
// OpenZeppelin stellar-contracts v0.8.0 ABI-compatible Smart Account types
// -----------------------------------------------------------------------------

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Signer {
    Delegated(Address),
    External(Address, Bytes),
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ContextRuleType {
    Default,
    CallContract(Address),
    CreateContract(BytesN<32>),
    CreateContractExternalRef(Address, String),
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ContextRule {
    pub id: u32,
    pub context_type: ContextRuleType,
    pub name: String,
    pub signers: Vec<Signer>,
    pub signer_ids: Vec<u32>,
    pub policies: Vec<Address>,
    pub policy_ids: Vec<u32>,
    pub valid_until: Option<u32>,
}

// -----------------------------------------------------------------------------
// CreditRouter view types (exact ABI match with contracts/credit-router)
// -----------------------------------------------------------------------------

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum GuardStatus {
    Normal,
    StaleTightened,
    Paused,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PositionSummary {
    pub collateral_shares: i128,
    pub collateral_usd: i128,
    pub debt_usdc: i128,
    pub debt_usd: i128,
    pub current_ltv_bps: u32,
    pub health_factor_bps: u32,
    pub effective_max_ltv_bps: u32,
    pub max_additional_borrow_usdc: i128,
    pub guard_status: GuardStatus,
}

#[contractclient(name = "CreditRouterClient")]
#[allow(dead_code)]
pub trait CreditRouterView {
    fn position_summary(env: Env, user: Address) -> PositionSummary;
}

// -----------------------------------------------------------------------------
// Policy Storage & Events
// -----------------------------------------------------------------------------

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ProtectPolicyParams {
    /// Tenor `credit-router` contract address; keeper may call NO other contract.
    pub credit_router: Address,
    /// Maximum RWA shares the keeper may redeem in any rolling `period_ledgers` window.
    pub max_shares_per_period: i128,
    /// Rolling window duration in ledgers (e.g., 17,280 ≈ 1 day).
    pub period_ledgers: u32,
    /// Health factor trigger in basis points (e.g., 11,500 = 1.15x). Keeper is blocked if healthy.
    pub trigger_health_bps: u32,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct UsageEntry {
    pub ledger: u32,
    pub shares: i128,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AccountRuleKey {
    pub smart_account: Address,
    pub context_rule_id: u32,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum DataKey {
    Params(AccountRuleKey),
    History(AccountRuleKey),
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProtectInstalled {
    #[topic]
    pub smart_account: Address,
    pub context_rule_id: u32,
    pub credit_router: Address,
    pub max_shares_per_period: i128,
    pub trigger_health_bps: u32,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProtectEnforced {
    #[topic]
    pub smart_account: Address,
    pub context_rule_id: u32,
    pub shares: i128,
    pub total_in_period: i128,
    pub health_factor_bps: u32,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProtectUninstalled {
    #[topic]
    pub smart_account: Address,
    pub context_rule_id: u32,
}

#[contract]
pub struct ProtectPolicy;

#[contractimpl]
impl ProtectPolicy {
    /// Installs Auto-Protect keeper constraints for `(smart_account, context_rule.id)`.
    pub fn install(
        env: Env,
        install_params: ProtectPolicyParams,
        context_rule: ContextRule,
        smart_account: Address,
    ) {
        smart_account.require_auth();
        if install_params.max_shares_per_period <= 0
            || install_params.period_ledgers == 0
            || install_params.trigger_health_bps <= 10_000
        {
            panic_with_error!(&env, ProtectPolicyError::InvalidParams);
        }

        let key = AccountRuleKey {
            smart_account: smart_account.clone(),
            context_rule_id: context_rule.id,
        };
        let params_key = DataKey::Params(key.clone());
        let hist_key = DataKey::History(key);

        env.storage().persistent().set(&params_key, &install_params);
        env.storage()
            .persistent()
            .set(&hist_key, &Vec::<UsageEntry>::new(&env));
        Self::bump_key(&env, &params_key);
        Self::bump_key(&env, &hist_key);

        ProtectInstalled {
            smart_account,
            context_rule_id: context_rule.id,
            credit_router: install_params.credit_router,
            max_shares_per_period: install_params.max_shares_per_period,
            trigger_health_bps: install_params.trigger_health_bps,
        }
        .publish(&env);
    }

    /// Enforces Auto-Protect constraints during OpenZeppelin Smart Account `__check_auth`.
    /// Panics with a typed `ProtectPolicyError` if any safety invariant is violated.
    pub fn enforce(
        env: Env,
        context: Context,
        authenticated_signers: Vec<Signer>,
        context_rule: ContextRule,
        smart_account: Address,
    ) {
        smart_account.require_auth();
        if authenticated_signers.is_empty() {
            panic_with_error!(&env, ProtectPolicyError::NoAuthenticatedSigner);
        }

        let key = AccountRuleKey {
            smart_account: smart_account.clone(),
            context_rule_id: context_rule.id,
        };
        let params_key = DataKey::Params(key.clone());
        let params: ProtectPolicyParams = env
            .storage()
            .persistent()
            .get(&params_key)
            .unwrap_or_else(|| panic_with_error!(&env, ProtectPolicyError::NotInstalled));

        // 1. Must be a contract call targeting strictly `credit-router::atomic_deleverage`
        let contract_ctx = match context {
            Context::Contract(ctx) => ctx,
            _ => panic_with_error!(&env, ProtectPolicyError::UnauthorizedContext),
        };
        Self::validate_contract_context(&env, &contract_ctx, &params, &smart_account);

        let shares = Self::extract_shares_arg(&env, &contract_ctx, &smart_account);

        // 2. Verify on-chain that the account's Blend health factor is actually below trigger
        let router = CreditRouterClient::new(&env, &params.credit_router);
        let summary = router.position_summary(&smart_account);
        if summary.health_factor_bps >= params.trigger_health_bps {
            panic_with_error!(&env, ProtectPolicyError::PositionHealthy);
        }

        // 3. Enforce rolling ledger-window share cap
        let hist_key = DataKey::History(key);
        let current_ledger = env.ledger().sequence();
        let cutoff = current_ledger.saturating_sub(params.period_ledgers);

        let existing: Vec<UsageEntry> = env
            .storage()
            .persistent()
            .get(&hist_key)
            .unwrap_or_else(|| Vec::new(&env));
        let mut active = Vec::new(&env);
        let mut used_in_window: i128 = 0;

        for i in 0..existing.len() {
            let entry = existing.get(i).unwrap();
            if entry.ledger > cutoff {
                used_in_window = used_in_window
                    .checked_add(entry.shares)
                    .unwrap_or_else(|| panic_with_error!(&env, ProtectPolicyError::MathOverflow));
                active.push_back(entry);
            }
        }

        let total_in_period = used_in_window
            .checked_add(shares)
            .unwrap_or_else(|| panic_with_error!(&env, ProtectPolicyError::MathOverflow));
        if total_in_period > params.max_shares_per_period {
            panic_with_error!(&env, ProtectPolicyError::DailyCapExceeded);
        }

        if active.len() >= MAX_HISTORY_ENTRIES {
            active.remove(0);
        }
        active.push_back(UsageEntry {
            ledger: current_ledger,
            shares,
        });
        env.storage().persistent().set(&hist_key, &active);
        Self::bump_key(&env, &params_key);
        Self::bump_key(&env, &hist_key);

        ProtectEnforced {
            smart_account,
            context_rule_id: context_rule.id,
            shares,
            total_in_period,
            health_factor_bps: summary.health_factor_bps,
        }
        .publish(&env);
    }

    /// Uninstalls the policy and clears storage for `(smart_account, context_rule.id)`.
    pub fn uninstall(env: Env, context_rule: ContextRule, smart_account: Address) {
        smart_account.require_auth();
        let key = AccountRuleKey {
            smart_account: smart_account.clone(),
            context_rule_id: context_rule.id,
        };
        env.storage()
            .persistent()
            .remove(&DataKey::Params(key.clone()));
        env.storage().persistent().remove(&DataKey::History(key));

        ProtectUninstalled {
            smart_account,
            context_rule_id: context_rule.id,
        }
        .publish(&env);
    }

    // -------------------------------------------------------------------------
    // Read-only Helpers (UI & Keeper)
    // -------------------------------------------------------------------------

    pub fn get_params(
        env: Env,
        smart_account: Address,
        context_rule_id: u32,
    ) -> Option<ProtectPolicyParams> {
        let key = DataKey::Params(AccountRuleKey {
            smart_account,
            context_rule_id,
        });
        env.storage().persistent().get(&key)
    }

    pub fn remaining_shares_in_period(
        env: Env,
        smart_account: Address,
        context_rule_id: u32,
    ) -> i128 {
        let key = AccountRuleKey {
            smart_account,
            context_rule_id,
        };
        let params: ProtectPolicyParams = match env
            .storage()
            .persistent()
            .get(&DataKey::Params(key.clone()))
        {
            Some(p) => p,
            None => return 0,
        };
        let cutoff = env
            .ledger()
            .sequence()
            .saturating_sub(params.period_ledgers);
        let history: Vec<UsageEntry> = env
            .storage()
            .persistent()
            .get(&DataKey::History(key))
            .unwrap_or_else(|| Vec::new(&env));
        let mut used: i128 = 0;
        for i in 0..history.len() {
            let entry = history.get(i).unwrap();
            if entry.ledger > cutoff {
                used = used.saturating_add(entry.shares);
            }
        }
        (params.max_shares_per_period - used).max(0)
    }

    // -------------------------------------------------------------------------
    // Internal Helpers
    // -------------------------------------------------------------------------

    fn validate_contract_context(
        env: &Env,
        ctx: &ContractContext,
        params: &ProtectPolicyParams,
        _smart_account: &Address,
    ) {
        if ctx.contract != params.credit_router {
            panic_with_error!(env, ProtectPolicyError::UnauthorizedContract);
        }
        if ctx.fn_name != Symbol::new(env, "atomic_deleverage") {
            panic_with_error!(env, ProtectPolicyError::UnauthorizedFunction);
        }
    }

    fn extract_shares_arg(env: &Env, ctx: &ContractContext, smart_account: &Address) -> i128 {
        if ctx.args.len() != 2 {
            panic_with_error!(env, ProtectPolicyError::InvalidArguments);
        }
        let arg_user = Address::try_from_val(env, &ctx.args.get(0).unwrap())
            .unwrap_or_else(|_| panic_with_error!(env, ProtectPolicyError::InvalidArguments));
        if arg_user != *smart_account {
            panic_with_error!(env, ProtectPolicyError::InvalidArguments);
        }
        let shares = i128::try_from_val(env, &ctx.args.get(1).unwrap())
            .unwrap_or_else(|_| panic_with_error!(env, ProtectPolicyError::InvalidArguments));
        if shares <= 0 {
            panic_with_error!(env, ProtectPolicyError::InvalidArguments);
        }
        shares
    }

    fn bump_key(env: &Env, key: &DataKey) {
        env.storage()
            .persistent()
            .extend_ttl(key, PERSISTENT_TTL_THRESHOLD, PERSISTENT_TTL_EXTEND);
    }
}
