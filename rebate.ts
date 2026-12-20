import {
  type Address,
  createPublicClient,
  encodeAbiParameters,
  http,
  keccak256,
  parseAbi,
  type PublicClient,
  zeroAddress,
} from "viem";
import { mainnet } from "viem/chains";

export const POOL_KEY = {
  currency0: zeroAddress,
  currency1: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
  fee: 0,
  tickSpacing: 1,
  hooks: "0x52bf1A8075581C2E40854D3ECe7181e1Fb41258B",
} as const;
export const POOL_ID =
  "0x992c0ab607f401315eab1f5fca82b46775716e4af51df9361b510d829effcf9c";
export const ROUTER = "0x23617e59A5925b2A4Bf75d73ff6711cD0b29De85";
export const QUOTER = "0x52f0e24d1c21c8a0cb1e5a5dd6198556bd9e1203";
export const POOL_MANAGER = "0x000000000004444c5dc75cB358380D2e3dE08A90";
export const PERMIT2 = "0x000000000022d473030f116ddee9f6b43ac78ba3";

const hookAbi = parseAbi([
  "struct PoolMarketData { uint160 sqrtPriceX96; uint160 effectivePrice041X96; uint160 effectivePrice140X96; uint128 activeLiquidity; uint24 fee; int256 spread041Bps; int256 spread140Bps; }",
  "function token0() view returns (address)",
  "function token1() view returns (address)",
  "function poolMarketData() view returns (uint160 hookPriceX96, PoolMarketData[] pools)",
  "function estimateEquilibriumTarget(bool zeroForOne) view returns (uint160)",
]);

export type Snapshot = {
  blockNumber: bigint;
  blockHash: `0x${string}`;
  timestamp: bigint;
  poolPrice: bigint;
  p0: bigint;
  p1: bigint;
  targetZeroForOne: bigint;
  targetOneForZero: bigint;
  forward: bigint;
  reverse: bigint;
  spread: bigint;
  zeroForOne: boolean;
};

export function spreadForPrices(
  poolPrice: bigint,
  targetZeroForOne: bigint,
  targetOneForZero: bigint,
): Pick<Snapshot, "forward" | "reverse" | "spread" | "zeroForOne"> {
  if (poolPrice <= 0n) throw new Error("INVALID_PRICE");
  if (targetZeroForOne <= 0n || targetOneForZero <= 0n) {
    throw new Error("INVALID_TARGET");
  }
  const forward = targetZeroForOne > poolPrice
    ? (targetZeroForOne - poolPrice) * 20_000n / poolPrice
    : 0n;
  const reverse = poolPrice > targetOneForZero
    ? (poolPrice - targetOneForZero) * 20_000n / targetOneForZero
    : 0n;
  const zeroForOne = forward >= reverse;
  return {
    forward,
    reverse,
    spread: zeroForOne ? forward : reverse,
    zeroForOne,
  };
}

export function makeClient(rpcUrl: string): PublicClient {
  return createPublicClient({
    chain: mainnet,
    transport: http(rpcUrl, {
      timeout: 8_000,
      retryCount: 0,
    }),
  });
}

export async function assertCode(
  client: PublicClient,
  address: Address,
  blockNumber: bigint,
): Promise<void> {
  const code = await client.getCode({ address, blockNumber });
  if (!code || code === "0x") throw new Error("CONTRACT_MISMATCH");
}

export function verifyPoolId(): void {
  const encoded = encodeAbiParameters(
    [
      { type: "address" },
      { type: "address" },
      { type: "uint24" },
      { type: "int24" },
      { type: "address" },
    ],
    [
      POOL_KEY.currency0,
      POOL_KEY.currency1,
      POOL_KEY.fee,
      POOL_KEY.tickSpacing,
      POOL_KEY.hooks,
    ],
  );
  if (keccak256(encoded) !== POOL_ID) throw new Error("POOL_ID_MISMATCH");
}

export function assertFreshBlock(
  timestamp: bigint,
  nowSeconds: bigint,
): void {
  if (timestamp > nowSeconds || nowSeconds - timestamp > 60n) {
    throw new Error("STALE_BLOCK_OR_QUOTE");
  }
}

export async function readSnapshot(
  client: PublicClient,
  nowSeconds = BigInt(Math.floor(Date.now() / 1000)),
): Promise<Snapshot> {
  if (await client.getChainId() !== 1) throw new Error("CHAIN_MISMATCH");
  verifyPoolId();
  const block = await client.getBlock({ blockTag: "latest" });
  if (!block.hash) throw new Error("STALE_BLOCK_OR_QUOTE");
  assertFreshBlock(block.timestamp, nowSeconds);
  const blockNumber = block.number;
  await assertCode(client, POOL_KEY.hooks, blockNumber);
  const read = { address: POOL_KEY.hooks, abi: hookAbi, blockNumber } as const;
  const [
    token0,
    token1,
    market,
    targetZeroForOne,
    targetOneForZero,
  ] = await Promise.all([
    client.readContract({ ...read, functionName: "token0" }),
    client.readContract({ ...read, functionName: "token1" }),
    client.readContract({ ...read, functionName: "poolMarketData" }),
    client.readContract({
      ...read,
      functionName: "estimateEquilibriumTarget",
      args: [true],
    }),
    client.readContract({
      ...read,
      functionName: "estimateEquilibriumTarget",
      args: [false],
    }),
  ]);
  const [poolPrice, pools] = market;
  if (pools.length === 0) throw new Error("INVALID_MARKET_DATA");
  let p0 = 0n;
  let p1 = 0n;
  for (const pool of pools) {
    if (pool.effectivePrice041X96 <= 0n || pool.effectivePrice140X96 <= 0n) {
      throw new Error("INVALID_MARKET_DATA");
    }
    if (pool.effectivePrice041X96 > p0) p0 = pool.effectivePrice041X96;
    if (p1 === 0n || pool.effectivePrice140X96 < p1) {
      p1 = pool.effectivePrice140X96;
    }
  }
  if (p0 <= 0n || p1 <= 0n) throw new Error("INVALID_MARKET_DATA");
  if (
    token0.toLowerCase() !== POOL_KEY.currency0.toLowerCase() ||
    token1.toLowerCase() !== POOL_KEY.currency1.toLowerCase()
  ) throw new Error("CONTRACT_MISMATCH");
  const canonical = await client.getBlock({ blockNumber });
  if (canonical.hash !== block.hash) throw new Error("STALE_BLOCK_OR_QUOTE");
  return {
    blockNumber,
    blockHash: block.hash,
    timestamp: block.timestamp,
    poolPrice,
    p0,
    p1,
    targetZeroForOne,
    targetOneForZero,
    ...spreadForPrices(poolPrice, targetZeroForOne, targetOneForZero),
  };
}
