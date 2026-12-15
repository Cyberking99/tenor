#![cfg(test)]

use soroban_sdk::{
    auth::{Context, ContractContext},
    contract, contractimpl, symbol_short,
    testutils::{Address as _, Ledger as _},
    Address, Env, Error as SdkError, IntoVal, String, Symbol, Val, Vec,
};

use crate::{
    ContextRule, ContextRuleType, GuardStatus, PositionSummary, ProtectPolicy, ProtectPolicyClient,
    ProtectPolicyError, ProtectPolicyParams, Signer,
};

#[contract]
pub struct MockCreditRouter;

#[contractimpl]
impl MockCreditRouter {
    pub fn set_health(env: Env, hf_bps: u32) {
        env.storage().instance().set(&symbol_short!("hf"), &hf_bps);
    }

    pub fn position_summary(env: Env, _user: Address) -> PositionSummary {
        let hf: u32 = env
            .storage()
            .instance()
            .get(&symbol_short!("hf"))
            .unwrap_or(20_000);
        PositionSummary {
            collateral_shares: 10_000_000_000,
            collateral_usd: 1_000,
            debt_usdc: 5_000_000_000,
            debt_usd: 500,
            current_ltv_bps: 5000,
            health_factor_bps: hf,
            effective_max_ltv_bps: 8000,
            max_additional_borrow_usdc: 0,
            guard_status: GuardStatus::Normal,
        }
    }
}

fn make_rule(env: &Env, router: &Address, keeper: &Address, policy: &Address) -> ContextRule {
    let mut signers = Vec::new(env);
    signers.push_back(Signer::Delegated(keeper.clone()));
    let mut signer_ids = Vec::new(env);
    signer_ids.push_back(1);
    let mut policies = Vec::new(env);
    policies.push_back(policy.clone());
    let mut policy_ids = Vec::new(env);
    policy_ids.push_back(1);

    ContextRule {
        id: 1,
        context_type: ContextRuleType::CallContract(router.clone()),
        name: String::from_str(env, "AutoProtect"),
        signers,
        signer_ids,
        policies,
        policy_ids,
        valid_until: None,
    }
}

fn make_context(
    env: &Env,
    contract: &Address,
    fn_name: &str,
    user: &Address,
    shares: i128,
) -> Context {
    let mut args: Vec<Val> = Vec::new(env);
    args.push_back(user.into_val(env));
    args.push_back(shares.into_val(env));
    Context::Contract(ContractContext {
        contract: contract.clone(),
        fn_name: Symbol::new(env, fn_name),
        args,
    })
}

#[test]
fn enforces_health_trigger_target_function_and_rolling_daily_cap() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_sequence_number(1_000);

    let smart_account = Address::generate(&env);
    let keeper = Address::generate(&env);
    let router_id = env.register(MockCreditRouter, ());
    let router = MockCreditRouterClient::new(&env, &router_id);
    let policy_id = env.register(ProtectPolicy, ());
    let policy = ProtectPolicyClient::new(&env, &policy_id);

    let rule = make_rule(&env, &router_id, &keeper, &policy_id);
    let mut auth_signers = Vec::new(&env);
    auth_signers.push_back(Signer::Delegated(keeper.clone()));

    let params = ProtectPolicyParams {
        credit_router: router_id.clone(),
        max_shares_per_period: 2_500_000_000, // 250 shares / day
        period_ledgers: 17_280,
        trigger_health_bps: 11_500, // 1.15x
    };
    policy.install(&params, &rule, &smart_account);
    assert_eq!(
        policy.remaining_shares_in_period(&smart_account, &rule.id),
        2_500_000_000
    );

    // 1. Rogue keeper calling borrow_and_pay instead of atomic_deleverage -> REJECTED
    router.set_health(&10_800);
    let bad_fn_ctx = make_context(
        &env,
        &router_id,
        "borrow_and_pay",
        &smart_account,
        100_000_000,
    );
    assert_eq!(
        policy.try_enforce(&bad_fn_ctx, &auth_signers, &rule, &smart_account),
        Err(Ok(SdkError::from_contract_error(
            ProtectPolicyError::UnauthorizedFunction as u32
        )))
    );

    // 2. Healthy position (1.40x >= 1.15x trigger) -> REJECTED
    router.set_health(&14_000);
    let ok_ctx = make_context(
        &env,
        &router_id,
        "atomic_deleverage",
        &smart_account,
        1_500_000_000,
    );
    assert_eq!(
        policy.try_enforce(&ok_ctx, &auth_signers, &rule, &smart_account),
        Err(Ok(SdkError::from_contract_error(
            ProtectPolicyError::PositionHealthy as u32
        )))
    );

    // 3. Health drops to 1.08x (< 1.15x) -> 150 shares allowed!
    router.set_health(&10_800);
    policy.enforce(&ok_ctx, &auth_signers, &rule, &smart_account);
    assert_eq!(
        policy.remaining_shares_in_period(&smart_account, &rule.id),
        1_000_000_000
    );

    // 4. Another 150 shares in same window (total 300 > 250 cap) -> REJECTED
    assert_eq!(
        policy.try_enforce(&ok_ctx, &auth_signers, &rule, &smart_account),
        Err(Ok(SdkError::from_contract_error(
            ProtectPolicyError::DailyCapExceeded as u32
        )))
    );

    // 5. After period_ledgers elapse, rolling window resets and 150 shares succeeds again!
    env.ledger().set_sequence_number(1_000 + 17_280);
    assert_eq!(
        policy.remaining_shares_in_period(&smart_account, &rule.id),
        2_500_000_000
    );
    policy.enforce(&ok_ctx, &auth_signers, &rule, &smart_account);

    // 6. Owner uninstalls policy cleanly
    policy.uninstall(&rule, &smart_account);
    assert_eq!(policy.get_params(&smart_account, &rule.id), None);
}
