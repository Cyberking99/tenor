import {
  Account,
  Contract,
  Networks,
  TransactionBuilder,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";

// Well-known public Stellar genesis/dummy source account used strictly for read-only simulation
const SIM_SOURCE = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";

export const TESTNET_RPC_URL = "https://soroban-testnet.stellar.org";
export const MAINNET_RPC_URL = "https://mainnet.sorobanrpc.com";

export const MAINNET_ORACLES = {
  redstoneSep40: "CBMGLKUQZVSAIL5CPDDAWSUY7MAKXISHMOZEVLMBUWBMFGHRJSR4WYRF",
  reflectorSep40: "CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN",
  assets: {
    USDY: "CB3YA656OYIHU57657I5KGSBRHE5I3OZU4VFC22PYAOANFZHEWNYGAGP",
    deJTRSY: "CBI7UCH5KGSVQRO5H4SUCZUTZABCITZLRHQQZTWL2TK4RZ72TAR6IHRV",
    USDC: "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75",
    EURC: "CDTKPWPLOURQA2SGTKTUQOWRCBZEORB4BWBOMJ3D3ZTQQSGE5F6JBQLV",
  },
} as const;

export async function simulateRead<T>(
  rpcUrl: string,
  networkPassphrase: string,
  contractId: string,
  method: string,
  args: xdr.ScVal[] = [],
): Promise<T> {
  const server = new rpc.Server(rpcUrl);
  const contract = new Contract(contractId);
  const source = new Account(SIM_SOURCE, "0");
  const tx = new TransactionBuilder(source, {
    fee: "100",
    networkPassphrase,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(30)
    .build();

  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim) || !sim.result) {
    throw new Error(
      `Simulation failed for ${contractId}.${method}: ${
        rpc.Api.isSimulationError(sim) ? sim.error : "empty result"
      }`,
    );
  }
  return scValToNative(sim.result.retval) as T;
}

export interface LiveOracleReading {
  symbol: string;
  provider: string;
  price: bigint;
  decimals: number;
  timestamp: bigint;
}

export async function fetchMainnetLiveReadings(): Promise<LiveOracleReading[]> {
  const { Address, nativeToScVal } = await import("@stellar/stellar-sdk");
  const stellarAsset = (id: string) =>
    xdr.ScVal.scvVec([
      xdr.ScVal.scvSymbol("Stellar"),
      Address.fromString(id).toScVal(),
    ]);
  const otherAsset = (sym: string) =>
    xdr.ScVal.scvVec([
      xdr.ScVal.scvSymbol("Other"),
      nativeToScVal(sym, { type: "symbol" }),
    ]);

  const [usdy, dejtrsy, rsUsdc, rfUsdc] = await Promise.all([
    simulateRead<{ price: bigint; timestamp: bigint } | null>(
      MAINNET_RPC_URL,
      Networks.PUBLIC,
      MAINNET_ORACLES.redstoneSep40,
      "lastprice",
      [stellarAsset(MAINNET_ORACLES.assets.USDY)],
    ),
    simulateRead<{ price: bigint; timestamp: bigint } | null>(
      MAINNET_RPC_URL,
      Networks.PUBLIC,
      MAINNET_ORACLES.redstoneSep40,
      "lastprice",
      [stellarAsset(MAINNET_ORACLES.assets.deJTRSY)],
    ),
    simulateRead<{ price: bigint; timestamp: bigint } | null>(
      MAINNET_RPC_URL,
      Networks.PUBLIC,
      MAINNET_ORACLES.redstoneSep40,
      "lastprice",
      [stellarAsset(MAINNET_ORACLES.assets.USDC)],
    ),
    simulateRead<{ price: bigint; timestamp: bigint } | null>(
      MAINNET_RPC_URL,
      Networks.PUBLIC,
      MAINNET_ORACLES.reflectorSep40,
      "lastprice",
      [otherAsset("USDC")],
    ),
  ]);

  const out: LiveOracleReading[] = [];
  if (usdy) out.push({ symbol: "USDY", provider: "RedStone SEP-40", decimals: 8, ...usdy });
  if (dejtrsy) out.push({ symbol: "deJTRSY", provider: "RedStone SEP-40", decimals: 8, ...dejtrsy });
  if (rsUsdc) out.push({ symbol: "USDC", provider: "RedStone SEP-40", decimals: 8, ...rsUsdc });
  if (rfUsdc) out.push({ symbol: "USDC", provider: "Reflector SEP-40", decimals: 14, ...rfUsdc });
  return out;
}
