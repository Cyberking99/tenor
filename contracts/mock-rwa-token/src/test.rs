#![cfg(test)]

use soroban_sdk::{
    testutils::{Address as _, Ledger as _},
    Address, Env, String,
};

use crate::{ComplianceInfo, MockRwaToken, MockRwaTokenClient, RwaTokenError, TokenMetadata};

fn setup(env: &Env) -> (MockRwaTokenClient<'_>, Address, Address) {
    env.mock_all_auths();
    env.ledger().set_sequence_number(100);
    let admin = Address::generate(env);
    let minter = Address::generate(env);
    let id = env.register(
        MockRwaToken,
        (
            &admin,
            &minter,
            TokenMetadata {
                decimals: 7,
                name: String::from_str(env, "Tenor Testnet T-Bill"),
                symbol: String::from_str(env, "tTBILL"),
            },
            ComplianceInfo {
                allowlist_enabled: true,
                clawback_enabled: true,
                issuer_name: String::from_str(env, "Tenor Mock Treasury Issuer"),
            },
        ),
    );
    (MockRwaTokenClient::new(env, &id), admin, minter)
}

#[test]
fn allowlist_gates_mint_and_transfer() {
    let env = Env::default();
    let (client, _admin, _minter) = setup(&env);
    let alice = Address::generate(&env);
    let bob = Address::generate(&env);

    // Unlisted user cannot receive minted shares
    assert!(!client.is_allowed(&alice));
    assert_eq!(
        client.try_mint(&alice, &10_000_000),
        Err(Ok(RwaTokenError::NotAllowedHolder))
    );

    // Allowlist Alice -> mint succeeds
    client.set_allowed(&alice, &true);
    client.mint(&alice, &10_000_000);
    assert_eq!(client.balance(&alice), 10_000_000);
    assert_eq!(client.total_supply(), 10_000_000);

    // Transfer to unlisted Bob fails
    assert_eq!(
        client.try_transfer(&alice, &bob, &2_500_000),
        Err(Ok(RwaTokenError::NotAllowedHolder))
    );

    // Allowlist Bob -> transfer succeeds
    client.set_allowed(&bob, &true);
    client.transfer(&alice, &bob, &2_500_000);
    assert_eq!(client.balance(&alice), 7_500_000);
    assert_eq!(client.balance(&bob), 2_500_000);
}

#[test]
fn approve_transfer_from_burn_and_clawback() {
    let env = Env::default();
    let (client, _admin, _minter) = setup(&env);
    let alice = Address::generate(&env);
    let spender = Address::generate(&env);
    let vault = Address::generate(&env);

    client.set_allowed(&alice, &true);
    client.set_allowed(&vault, &true);
    client.mint(&alice, &5_000_000);

    // Approve & transfer_from
    client.approve(&alice, &spender, &2_000_000, &500);
    assert_eq!(client.allowance(&alice, &spender), 2_000_000);
    client.transfer_from(&spender, &alice, &vault, &1_500_000);
    assert_eq!(client.balance(&vault), 1_500_000);
    assert_eq!(client.allowance(&alice, &spender), 500_000);

    // Burn
    client.burn(&vault, &500_000);
    assert_eq!(client.balance(&vault), 1_000_000);

    // Clawback (compliance flag enabled)
    assert!(client.clawback_enabled());
    client.clawback(&alice, &1_000_000);
    assert_eq!(client.balance(&alice), 2_500_000);
    assert_eq!(client.total_supply(), 3_500_000);
}
