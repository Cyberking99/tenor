"use client";

import { TESTNET_RPC_URL } from "@tenor/sdk";
import { Networks } from "@stellar/stellar-sdk";

export interface PasskeyWalletResult {
  contractId: string;
  credentialId?: string;
  mode: "created" | "connected";
}

export async function connectOrCreatePasskeyWallet(
  action: "create" | "connect",
  config: {
    accountWasmHash: string;
    webauthnVerifier: string;
  },
): Promise<PasskeyWalletResult> {
  if (typeof window === "undefined" || !window.PublicKeyCredential) {
    throw new Error("WebAuthn passkeys are not supported in this browser context.");
  }

  const { SmartAccountKit, IndexedDBStorage } = await import("smart-account-kit");
  const relayerUrl = process.env.NEXT_PUBLIC_RELAYER_URL || "";

  const kit = new SmartAccountKit({
    rpcUrl: TESTNET_RPC_URL,
    networkPassphrase: Networks.TESTNET,
    accountWasmHash: config.accountWasmHash,
    webauthnVerifierAddress: config.webauthnVerifier,
    relayerUrl: relayerUrl || undefined,
    storage: new IndexedDBStorage(),
  });

  if (action === "connect") {
    const res = await kit.connectWallet({ prompt: true });
    if (!res || !res.contractId) {
      throw new Error("No existing passkey wallet found. Create a new passkey vault first.");
    }
    return { contractId: res.contractId, credentialId: res.credentialId, mode: "connected" };
  }

  const label = `tenor-${Math.floor(Date.now() / 1000) % 10000}@stellar.local`;
  const created = await kit.createWallet("Tenor", label, {
    autoSubmit: Boolean(relayerUrl),
  });
  return {
    contractId: created.contractId,
    credentialId: created.credentialId,
    mode: "created",
  };
}
