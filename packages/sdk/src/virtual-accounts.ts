import { StrKey } from "@stellar/stellar-sdk";
import type { VirtualAccount } from "./types.js";

/**
 * Default neobank virtual account presets mapped to 64-bit muxed IDs.
 */
export const DEFAULT_VIRTUAL_ACCOUNT_PRESETS: ReadonlyArray<{ id: bigint; label: string }> = [
  { id: 1n, label: "Salary" },
  { id: 2n, label: "Client Invoices" },
  { id: 3n, label: "Treasury Savings" },
  { id: 4n, label: "Tax Reserve" },
];

/**
 * Encodes a Protocol 30 Bell (CAP-0084) muxed contract address (`W...`) from a base
 * Soroban smart account ID (`C...`) and a 64-bit unsigned virtual account identifier.
 */
export function encodeVirtualAccount(smartAccountId: string, labelId: bigint): string {
  if (!StrKey.isValidContract(smartAccountId)) {
    throw new Error(`Invalid base contract ID: ${smartAccountId}`);
  }
  if (labelId < 0n || labelId > 0xffff_ffff_ffff_ffffn) {
    throw new Error(`Virtual account ID must fit in uint64: ${labelId}`);
  }
  const rawContract = StrKey.decodeContract(smartAccountId);
  const payload = new Uint8Array(40);
  payload.set(rawContract, 0);
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  view.setBigUint64(32, labelId, false); // big-endian uint64 per CAP-0084
  return StrKey.encodeMuxedContract(payload as unknown as Buffer);
}

/**
 * Decodes a Protocol 30 Bell `W...` muxed contract address back into its base `C...`
 * smart account ID and 64-bit virtual account identifier.
 */
export function decodeVirtualAccount(wAddress: string): {
  smartAccountId: string;
  labelId: bigint;
} {
  if (!StrKey.isValidMuxedContract(wAddress)) {
    throw new Error(`Invalid muxed contract (W...) address: ${wAddress}`);
  }
  const payload = StrKey.decodeMuxedContract(wAddress);
  const rawContract = payload.subarray(0, 32);
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  const labelId = view.getBigUint64(32, false);
  return {
    smartAccountId: StrKey.encodeContract(rawContract),
    labelId,
  };
}

export function isVirtualAccount(address: string): boolean {
  return StrKey.isValidMuxedContract(address);
}

export function createVirtualAccount(
  smartAccountId: string,
  id: bigint,
  label: string,
): VirtualAccount {
  return {
    id,
    label,
    address: encodeVirtualAccount(smartAccountId, id),
    baseContractId: smartAccountId,
  };
}

export function shortenAddress(addr: string, head = 6, tail = 4): string {
  if (addr.length <= head + tail + 3) return addr;
  return `${addr.slice(0, head)}...${addr.slice(-tail)}`;
}
