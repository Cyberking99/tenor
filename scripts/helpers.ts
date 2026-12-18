import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  Address,
  Keypair,
  Networks,
  StrKey,
  hash,
  xdr,
} from "@stellar/stellar-sdk";

export const NETWORK = "testnet";
export const NETWORK_PASSPHRASE = Networks.TESTNET;
export const RPC_URL = "https://soroban-testnet.stellar.org";

export interface InvokeResult {
  stdout: string;
  stderr: string;
  txHash: string | null;
}

export function extractTxHash(stderr: string): string | null {
  const match = stderr.match(/(?:Signing transaction|Transaction hash):\s*([0-9a-f]{64})/i);
  if (match) return match[1];
  const urlMatch = stderr.match(/\/tx\/([0-9a-f]{64})/i);
  return urlMatch ? urlMatch[1] : null;
}

/**
 * Runs a stellar CLI command capturing BOTH stdout and stderr via spawnSync so we can
 * always extract the signed transaction hash printed on stderr.
 */

export function stellarExec(args: string[], allowFail = false): InvokeResult & { status: number } {
  const res = spawnSync("stellar", args, {
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
  });
  const stdout = (res.stdout ?? "").trim();
  const stderr = (res.stderr ?? "").trim();
  const status = res.status ?? 1;
  const txHash = extractTxHash(stderr);
  if (status !== 0 && !allowFail) {
    throw new Error(`stellar ${args.join(" ")} failed (exit ${status}):\n${stderr || stdout}`);
  }
  return { stdout, stderr, txHash, status };
}

export function ensureFundedIdentity(alias: string): string {
  const check = stellarExec(["keys", "address", alias], true);
  if (check.status === 0 && check.stdout.startsWith("G")) {
    return check.stdout;
  }
  console.log(`Creating & funding testnet identity: ${alias}...`);
  stellarExec(["keys", "generate", alias, "--network", NETWORK, "--fund"]);
  return stellarExec(["keys", "address", alias]).stdout;
}

export function getKeypair(alias: string): Keypair {
  const secret = stellarExec(["keys", "show", alias]).stdout;
  return Keypair.fromSecret(secret);
}

export function randomSaltHex(): string {
  return randomBytes(32).toString("hex");
}

/**
 * Computes the deterministic Soroban contract ID (C...) for a contract deployed by `deployerG`
 * with a 32-byte `saltHex` on Stellar Testnet.
 */
export function deriveContractId(deployerG: string, saltHex: string): string {
  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(
    new xdr.HashIdPreimageContractId({
      networkId: hash(Buffer.from(NETWORK_PASSPHRASE)),
      contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(
        new xdr.ContractIdPreimageFromAddress({
          address: Address.fromString(deployerG).toScAddress(),
          salt: Buffer.from(saltHex, "hex"),
        }),
      ),
    }),
  );
  return StrKey.encodeContract(hash(preimage.toXDR()));
}

export function deployWasm(
  alias: string,
  wasmPath: string,
  constructorArgs: string[] = [],
  saltHex?: string,
): { contractId: string; txHash: string | null } {
  const args = [
    "contract",
    "deploy",
    "--network",
    NETWORK,
    "--source-account",
    alias,
    "--wasm",
    wasmPath,
  ];
  if (saltHex) {
    args.push("--salt", saltHex);
  }
  if (constructorArgs.length > 0) {
    args.push("--", ...constructorArgs);
  }
  const res = stellarExec(args);
  const lines = res.stdout.split(/\r?\n/).filter((l) => l.trim().startsWith("C"));
  const contractId = lines[lines.length - 1] ?? res.stdout;
  return { contractId, txHash: res.txHash };
}

export function deployWasmHash(
  alias: string,
  wasmHash: string,
  constructorArgs: string[] = [],
  saltHex?: string,
): { contractId: string; txHash: string | null } {
  const args = [
    "contract",
    "deploy",
    "--network",
    NETWORK,
    "--source-account",
    alias,
    "--wasm-hash",
    wasmHash,
  ];
  if (saltHex) {
    args.push("--salt", saltHex);
  }
  if (constructorArgs.length > 0) {
    args.push("--", ...constructorArgs);
  }
  const res = stellarExec(args);
  const lines = res.stdout.split(/\r?\n/).filter((l) => l.trim().startsWith("C"));
  const contractId = lines[lines.length - 1] ?? res.stdout;
  return { contractId, txHash: res.txHash };
}

export function invoke(
  alias: string,
  contractId: string,
  fnAndArgs: string[],
  allowFail = false,
): InvokeResult & { status: number } {
  const args = [
    "contract",
    "invoke",
    "--network",
    NETWORK,
    "--source-account",
    alias,
    "--send=yes",
    "--id",
    contractId,
    "--",
    ...fnAndArgs,
  ];
  return stellarExec(args, allowFail);
}

export function simulate(
  alias: string,
  contractId: string,
  fnAndArgs: string[],
): InvokeResult & { status: number } {
  const args = [
    "contract",
    "invoke",
    "--network",
    NETWORK,
    "--source-account",
    alias,
    "--send=no",
    "--id",
    contractId,
    "--",
    ...fnAndArgs,
  ];
  return stellarExec(args, false);
}

export async function ensureTrustline(
  holderAlias: string,
  assetCode: string,
  issuerG: string,
): Promise<void> {
  // stellar tx new change-trust is idempotent when re-run with default max limit
  stellarExec([
    "tx",
    "new",
    "change-trust",
    "--network",
    NETWORK,
    "--source-account",
    holderAlias,
    "--line",
    `${assetCode}:${issuerG}`,
  ]);
}

export function stellarExpertTx(txHash: string | null): string {
  return txHash ? `https://stellar.expert/explorer/testnet/tx/${txHash}` : "(simulated)";
}

export function stellarExpertContract(contractId: string): string {
  return `https://stellar.expert/explorer/testnet/contract/${contractId}`;
}
