#![cfg(test)]

use mock_rwa_token::{ComplianceInfo, MockRwaToken, MockRwaTokenClient, TokenMetadata};
use nav_oracle::types::{Asset as OracleAsset, NavConfig};
use nav_oracle::{NavOracle, NavOracleClient};
use soroban_sdk::{
    symbol_short,
    testutils::{Address as _, Ledger as _},
    token, Address, Env, String, Vec,
};

use crate::{RwaVault, RwaVaultClient, VaultError};

const ONE_14: i128 = 100_000_000_000_000;
const USDC_1000: i128 = 10_000_000_000; // 1,000 USDC (7 decimals)

#[test]
fn subscribe_accrue_yield_and_redeem_at_higher_nav() {
    let env = Env::default();
    env.mock_all_auths();
    let t0 = 1_797_000_000u64;
    env.ledger().set_timestamp(t0);

    let admin = Address::generate(&env);
    let user = Address::generate(&env);

    // 1. Deploy mock USDC via Stellar Asset Contract test helper
    let usdc_admin = Address::generate(&env);
    let usdc_sac = env.register_stellar_asset_contract_v2(usdc_admin.clone());
    let usdc_id = usdc_sac.address();
    let usdc_mint = token::StellarAssetClient::new(&env, &usdc_id);
    let usdc = token::Client::new(&env, &usdc_id);
    usdc_mint.mint(&user, &USDC_1000);
    usdc_mint.mint(&admin, &USDC_1000);

    // 2. Deploy mock-rwa-token (initially with admin as minter, later updated to vault)
    let rwa_id = env.register(
        MockRwaToken,
        (
            &admin,
            &admin,
            TokenMetadata {
                decimals: 7,
                name: String::from_str(&env, "Tenor Testnet T-Bill"),
                symbol: String::from_str(&env, "tTBILL"),
            },
            ComplianceInfo {
                allowlist_enabled: true,
                clawback_enabled: true,
                issuer_name: String::from_str(&env, "Tenor Mock Issuer"),
            },
        ),
    );
    let rwa = MockRwaTokenClient::new(&env, &rwa_id);

    // 3. Deploy nav-oracle
    let oracle_id = env.register(
        NavOracle,
        (
            &admin,
            OracleAsset::Other(symbol_short!("USD")),
            14u32,
            300u32,
        ),
    );
    let oracle = NavOracleClient::new(&env, &oracle_id);
    oracle.set_nav_config(
        &OracleAsset::Stellar(rwa_id.clone()),
        &NavConfig {
            publisher: admin.clone(),
            base_nav: ONE_14,
            base_timestamp: t0,
            apr_bps: 450,
            max_jump_bps: 200,
            max_dev_bps: 150,
            warn_age_secs: 108_000,
            max_age_secs: 302_400,
            base_max_ltv_bps: 8000,
            stale_max_ltv_bps: 6000,
            external_feeds: Vec::new(&env),
            require_external: false,
        },
    );

    // 4. Deploy rwa-vault and grant it minter rights on mock-rwa-token
    let vault_id = env.register(RwaVault, (&admin, &usdc_id, &rwa_id, &oracle_id));
    let vault = RwaVaultClient::new(&env, &vault_id);
    rwa.set_minter(&vault_id);

    // Seed yield reserve so vault can pay accrued Treasury interest on redemption
    vault.fund_yield_reserve(&admin, &1_000_000_000);

    // Unlisted user cannot subscribe
    assert_eq!(
        vault.try_subscribe(&user, &USDC_1000),
        Err(Ok(VaultError::NotAllowedHolder))
    );

    // Allowlist user -> subscribe 1,000 USDC at $1.00 -> receives 1,000 tTBILL
    rwa.set_allowed(&user, &true);
    let shares = vault.subscribe(&user, &USDC_1000);
    assert_eq!(shares, USDC_1000);
    assert_eq!(rwa.balance(&user), USDC_1000);
    assert_eq!(usdc.balance(&user), 0);

    // Advance 3 days (72h < 84h max_age) -> NAV accrues at 4.5% APR
    env.ledger().set_timestamp(t0 + 3 * 86_400);
    let preview_out = vault.preview_redeem(&shares);
    assert!(preview_out > USDC_1000);

    // Redeem all shares -> receives principal + accrued yield in USDC!
    let usdc_out = vault.redeem(&user, &shares);
    assert_eq!(usdc_out, preview_out);
    assert_eq!(rwa.balance(&user), 0);
    assert_eq!(usdc.balance(&user), usdc_out);
    assert!(usdc_out > USDC_1000);
}
