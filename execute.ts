import { createRequire } from "node:module";
import {
  type Address,
  decodeFunctionResult,
  encodeFunctionData,
  type Hex,
  keccak256,
  parseAbi,
  parseEventLogs,
  type PublicClient,
  TransactionReceiptNotFoundError,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  assertCode,
  makeClient,
  PERMIT2,
  POOL_KEY,
  POOL_MANAGER,
  QUOTER,
  readSnapshot,
  ROUTER,
  type Snapshot,
} from "./rebate.ts";
import { sendBundle, simulateBundle } from "./flashbots.ts";

// The SDK's ESM entrypoint is not compatible with Deno; use its CommonJS entrypoint.
const { Actions, URVersion, V4Planner }: typeof import("@uniswap/v4-sdk") =
  createRequire(import.meta.url)("@uniswap/v4-sdk");

const quoteAbi = parseAbi([
  "function quoteExactInputSingle(((address currency0,address currency1,uint24 fee,int24 tickSpacing,address hooks) poolKey,bool zeroForOne,uint128 exactAmount,bytes hookData) params) returns (uint256 amountOut,uint256 gasEstimate)",
]);
const routerAbi = parseAbi([
  "function execute(bytes commands,bytes[] inputs,uint256 deadline) payable",
]);
const erc20Abi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address,address) view returns (uint256)",
  "function approve(address spender,uint256 amount) returns (bool)",
]);
const permitAbi = parseAbi([
  "function allowance(address owner,address token,address spender) view returns (uint160 amount,uint48 expiration,uint48 nonce)",
  "function approve(address token,address spender,uint160 amount,uint48 expiration)",
]);
const donateAbi = parseAbi([
  "event Donate(bytes32 indexed id,address indexed sender,uint256 amount0,uint256 amount1)",
]);
const Q = 1n << 192n;
const LOCK = ".rebate-execution.lock";

const POLICY = {
  slippageBps: 50n,
  maxGasWei: 1_000_000_000_000_000n,
  minProfitWei: 1n,
  deadlineSeconds: 120n,
  maxSpreadChangeBps: 10n,
} as const;

export function estimatedProfit(
  snapshot: Pick<Snapshot, "zeroForOne" | "p0" | "p1">,
  out: bigint,
  gasWei: bigint,
): bigint {
  if (out <= 0n || snapshot.p0 <= 0n || snapshot.p1 <= 0n || gasWei <= 0n) {
    throw new Error("INVALID_PROFIT_INPUT");
  }
  const p0Squared = snapshot.p0 * snapshot.p0;
  const p1Squared = snapshot.p1 * snapshot.p1;
  if (snapshot.zeroForOne) {
    if (out * Q <= (1n + gasWei) * p0Squared) {
      throw new Error("NOT_PROFITABLE");
    }
    return out * Q / p0Squared - 1n - gasWei;
  }
  if (out * p1Squared <= Q + gasWei * p0Squared) {
    throw new Error("NOT_PROFITABLE");
  }
  const inputValue = (Q + p1Squared - 1n) / p1Squared;
  return out - inputValue - gasWei;
}

export function buildSwapData(
  zeroForOne: boolean,
  minimumOut: bigint,
  deadline: bigint,
): Hex {
  if (minimumOut <= 0n || deadline <= 0n) {
    throw new Error("INVALID_SWAP_BOUNDS");
  }
  const planner = new V4Planner();
  planner.addAction(Actions.SWAP_EXACT_IN_SINGLE, [{
    poolKey: POOL_KEY,
    zeroForOne,
    amountIn: "1",
    amountOutMinimum: minimumOut.toString(),
    minHopPriceX36: "0",
    hookData: "0x",
  }], URVersion.V2_1_1);
  planner.addAction(Actions.SETTLE_ALL, [
    zeroForOne ? POOL_KEY.currency0 : POOL_KEY.currency1,
    "1",
  ]);
  planner.addAction(Actions.TAKE_ALL, [
    zeroForOne ? POOL_KEY.currency1 : POOL_KEY.currency0,
    minimumOut.toString(),
  ]);
  return encodeFunctionData({
    abi: routerAbi,
    functionName: "execute",
    args: ["0x10", [planner.finalize() as Hex], deadline],
  });
}

export function planApprovals(
  allowance: bigint,
  permitAmount: bigint,
  permitExpiry: bigint,
  timestamp: bigint,
): { to: Address; data: Hex; isErc20: boolean }[] {
  const approvals: { to: Address; data: Hex; isErc20: boolean }[] = [];
  if (allowance < 1n) {
    approvals.push({
      to: POOL_KEY.currency1,
      data: encodeFunctionData({
        abi: erc20Abi,
        functionName: "approve",
        args: [PERMIT2, 1n],
      }),
      isErc20: true,
    });
  }
  if (
    permitAmount < 1n ||
    permitExpiry < timestamp + POLICY.deadlineSeconds
  ) {
    const expiration = Number(timestamp + 600n);
    if (!Number.isSafeInteger(expiration) || expiration >= 2 ** 48) {
      throw new Error("INVALID_EXPIRATION");
    }
    approvals.push({
      to: PERMIT2,
      data: encodeFunctionData({
        abi: permitAbi,
        functionName: "approve",
        args: [POOL_KEY.currency1, ROUTER, 1n, expiration],
      }),
      isErc20: false,
    });
  }
  return approvals;
}

async function waitForBundle(client: PublicClient, hash: Hex, target: bigint) {
  const end = Date.now() + 180_000;
  while (Date.now() < end) {
    try {
      await client.getTransactionReceipt({ hash });
      const receipt = await client.waitForTransactionReceipt({
        hash,
        confirmations: 2,
        timeout: Math.max(1, end - Date.now()),
      });
      if (receipt.transactionHash.toLowerCase() !== hash.toLowerCase()) {
        throw new Error("RECEIPT_NOT_CONFIRMED");
      }
      return receipt;
    } catch (error) {
      if (!(error instanceof TransactionReceiptNotFoundError)) throw error;
    }
    if (await client.getBlockNumber() >= target + 2n) {
      throw new Error("BUNDLE_NOT_INCLUDED");
    }
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
  throw new Error("RECEIPT_NOT_CONFIRMED");
}

async function attempt(
  signer: ReturnType<typeof privateKeyToAccount>,
  rpc: string,
  signal: AbortSignal,
  onSubmission: () => void,
  onConfirmed: () => void,
  setPhase: (phase: string) => void,
): Promise<void> {
  const policy = POLICY;
  const account = signer.address;
  const client = makeClient(rpc);
  let approvalGasWei = 0n;

  async function submitPrivate(
    request: {
      to: Address;
      data: Hex;
      value?: bigint;
      maxFeePerGas: bigint;
      maxPriorityFeePerGas: bigint;
    },
    gas: bigint,
    nonce: number,
    requiredBlockHash: Hex,
  ) {
    if (signal.aborted) throw new Error("STOPPED");
    const [head, latestNonce, pendingNonce] = await Promise.all([
      client.getBlock({ blockTag: "latest" }),
      client.getTransactionCount({ address: account, blockTag: "latest" }),
      client.getTransactionCount({ address: account, blockTag: "pending" }),
    ]);
    if (!head.hash || head.hash !== requiredBlockHash) {
      throw new Error("STALE_BLOCK_OR_QUOTE");
    }
    if (latestNonce !== nonce || pendingNonce !== nonce) {
      throw new Error("NONCE_CONFLICT");
    }
    const signedTx = await signer.signTransaction({
      chainId: 1,
      type: "eip1559",
      nonce,
      to: request.to,
      data: request.data,
      value: request.value ?? 0n,
      gas,
      maxFeePerGas: request.maxFeePerGas,
      maxPriorityFeePerGas: request.maxPriorityFeePerGas,
    });
    const hash = keccak256(signedTx);
    setPhase("simulación privada");
    await simulateBundle(signer, signedTx, head.number);
    const [latest, latestPendingNonce] = await Promise.all([
      client.getBlock({ blockTag: "latest" }),
      client.getTransactionCount({ address: account, blockTag: "pending" }),
    ]);
    if (latest.hash !== head.hash) throw new Error("STALE_BLOCK_OR_QUOTE");
    if (latestPendingNonce !== nonce) throw new Error("NONCE_CONFLICT");
    if (signal.aborted) throw new Error("STOPPED");
    setPhase("envío privado");
    onSubmission();
    await sendBundle(signer, signedTx, head.number + 1n);
    console.log(
      JSON.stringify({ phase: "bundle_pending", transactionHash: hash }),
    );
    try {
      const receipt = await waitForBundle(client, hash, head.number + 1n);
      onConfirmed();
      return receipt;
    } catch (error) {
      if (error instanceof Error && error.message === "BUNDLE_NOT_INCLUDED") {
        onConfirmed();
      }
      throw error;
    }
  }

  async function quote(snapshot: Snapshot) {
    const result = await client.simulateContract({
      address: QUOTER,
      abi: quoteAbi,
      functionName: "quoteExactInputSingle",
      args: [{
        poolKey: POOL_KEY,
        zeroForOne: snapshot.zeroForOne,
        exactAmount: 1n,
        hookData: "0x",
      }],
      account,
      blockNumber: snapshot.blockNumber,
    });
    const [out] = result.result;
    const minimumOut = out * (10_000n - policy.slippageBps) / 10_000n;
    if (out <= 0n || minimumOut <= 0n) {
      throw new Error("ZERO_OR_INVALID_OUTPUT");
    }
    return { out, minimumOut };
  }

  async function prepare(snapshot: Snapshot) {
    if (snapshot.spread < 10n) throw new Error("BELOW_THRESHOLD");
    setPhase("verificación de contratos");
    const addresses: Address[] = [
      ROUTER,
      QUOTER,
      POOL_MANAGER,
      PERMIT2,
      POOL_KEY.currency1,
    ];
    await Promise.all(
      addresses.map((address) =>
        assertCode(client, address, snapshot.blockNumber)
      ),
    );
    const deadline = snapshot.timestamp + policy.deadlineSeconds;
    if (deadline <= BigInt(Math.floor(Date.now() / 1000))) {
      throw new Error("STALE_BLOCK_OR_QUOTE");
    }
    setPhase("cotización");
    const { out, minimumOut } = await quote(snapshot);
    if (!snapshot.zeroForOne) {
      setPhase("saldo y allowances");
      const [balance, allowance, permit] = await Promise.all([
        client.readContract({
          address: POOL_KEY.currency1,
          abi: erc20Abi,
          functionName: "balanceOf",
          args: [account],
          blockNumber: snapshot.blockNumber,
        }),
        client.readContract({
          address: POOL_KEY.currency1,
          abi: erc20Abi,
          functionName: "allowance",
          args: [account, PERMIT2],
          blockNumber: snapshot.blockNumber,
        }),
        client.readContract({
          address: PERMIT2,
          abi: permitAbi,
          functionName: "allowance",
          args: [account, POOL_KEY.currency1, ROUTER],
          blockNumber: snapshot.blockNumber,
        }),
      ]);
      if (balance < 1n) throw new Error("INSUFFICIENT_BALANCE");
      if (allowance < 1n || permit[0] < 1n || BigInt(permit[1]) < deadline) {
        throw new Error("ALLOWANCE_MISSING");
      }
    }
    const data = buildSwapData(snapshot.zeroForOne, minimumOut, deadline);
    const value = snapshot.zeroForOne ? 1n : 0n;
    setPhase("gas y rentabilidad");
    const fees = await client.estimateFeesPerGas();
    if (!fees.maxFeePerGas || !fees.maxPriorityFeePerGas) {
      throw new Error("GAS_ESTIMATE_MISSING");
    }
    const request = {
      account,
      to: ROUTER,
      data,
      value,
      maxFeePerGas: fees.maxFeePerGas,
      maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
    } as const;
    const estimatedGas = await client.estimateGas(request);
    const gas = (estimatedGas * 120n + 99n) / 100n;
    const gasWei = gas * fees.maxFeePerGas;
    if (gasWei + approvalGasWei > policy.maxGasWei) {
      throw new Error("GAS_LIMIT_EXCEEDED");
    }
    const profit = estimatedProfit(
      snapshot,
      minimumOut,
      gasWei + approvalGasWei,
    );
    if (profit < policy.minProfitWei) throw new Error("MIN_PROFIT_NOT_MET");
    const balance = await client.getBalance({ address: account });
    if (balance < gasWei + value) throw new Error("INSUFFICIENT_BALANCE");
    setPhase("simulación");
    await client.call({ ...request, gas });
    return { request, gas, out, minimumOut, gasWei, profit, deadline };
  }

  async function approveIfNeeded(snapshot: Snapshot): Promise<void> {
    if (snapshot.zeroForOne || snapshot.spread < 10n) {
      throw new Error("SPREAD_CHANGED");
    }
    setPhase("estimación de aprobaciones");
    const { minimumOut } = await quote(snapshot);
    if (
      estimatedProfit(snapshot, minimumOut, policy.maxGasWei) <
        policy.minProfitWei
    ) {
      throw new Error("MIN_PROFIT_NOT_MET");
    }
    const [balance, allowance, permit, fees, ethBalance] = await Promise.all([
      client.readContract({
        address: POOL_KEY.currency1,
        abi: erc20Abi,
        functionName: "balanceOf",
        args: [account],
        blockNumber: snapshot.blockNumber,
      }),
      client.readContract({
        address: POOL_KEY.currency1,
        abi: erc20Abi,
        functionName: "allowance",
        args: [account, PERMIT2],
        blockNumber: snapshot.blockNumber,
      }),
      client.readContract({
        address: PERMIT2,
        abi: permitAbi,
        functionName: "allowance",
        args: [account, POOL_KEY.currency1, ROUTER],
        blockNumber: snapshot.blockNumber,
      }),
      client.estimateFeesPerGas(),
      client.getBalance({ address: account }),
    ]);
    if (balance < 1n || ethBalance < policy.maxGasWei) {
      throw new Error("INSUFFICIENT_BALANCE");
    }
    if (!fees.maxFeePerGas || !fees.maxPriorityFeePerGas) {
      throw new Error("GAS_ESTIMATE_MISSING");
    }
    const approvals = planApprovals(
      allowance,
      permit[0],
      BigInt(permit[1]),
      snapshot.timestamp,
    );
    const prepared = [];
    let maximumApprovalCost = 0n;
    for (const approval of approvals) {
      const request = {
        account,
        to: approval.to,
        data: approval.data,
        maxFeePerGas: fees.maxFeePerGas,
        maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
      } as const;
      const result = await client.call(request);
      if (
        approval.isErc20 && (!result.data || !decodeFunctionResult({
          abi: erc20Abi,
          functionName: "approve",
          data: result.data,
        }))
      ) throw new Error("APPROVAL_FAILED");
      const gas = ((await client.estimateGas(request)) * 120n + 99n) / 100n;
      maximumApprovalCost += gas * fees.maxFeePerGas;
      prepared.push({ request, gas });
    }
    if (maximumApprovalCost >= policy.maxGasWei) {
      throw new Error("GAS_LIMIT_EXCEEDED");
    }
    const [head, latestNonce, pendingNonce] = await Promise.all([
      client.getBlock({ blockTag: "latest" }),
      client.getTransactionCount({ address: account, blockTag: "latest" }),
      client.getTransactionCount({ address: account, blockTag: "pending" }),
    ]);
    if (head.hash !== snapshot.blockHash) {
      throw new Error("STALE_BLOCK_OR_QUOTE");
    }
    if (latestNonce !== pendingNonce) throw new Error("NONCE_CONFLICT");
    for (const [index, approval] of prepared.entries()) {
      const current = await readSnapshot(client);
      if (
        current.zeroForOne !== snapshot.zeroForOne || current.spread < 10n ||
        current.timestamp + policy.deadlineSeconds >= snapshot.timestamp + 600n
      ) throw new Error("SPREAD_CHANGED");
      const currentQuote = await quote(current);
      if (
        estimatedProfit(current, currentQuote.minimumOut, policy.maxGasWei) <
          policy.minProfitWei
      ) throw new Error("MIN_PROFIT_NOT_MET");
      setPhase("aprobación");
      const receipt = await submitPrivate(
        approval.request,
        approval.gas,
        latestNonce + index,
        current.blockHash,
      );
      approvalGasWei += receipt.gasUsed * receipt.effectiveGasPrice;
      if (receipt.status !== "success") throw new Error("APPROVAL_FAILED");
      console.log(JSON.stringify({
        phase: "approval_confirmed",
        transactionHash: receipt.transactionHash,
        gasCostWei: (receipt.gasUsed * receipt.effectiveGasPrice).toString(),
      }));
    }
  }

  setPhase("primera lectura on-chain");
  let initial = await readSnapshot(client);
  try {
    await prepare(initial);
  } catch (error) {
    if (!(error instanceof Error) || error.message !== "ALLOWANCE_MISSING") {
      throw error;
    }
    await approveIfNeeded(initial);
    const previousDirection = initial.zeroForOne;
    initial = await readSnapshot(client);
    if (initial.zeroForOne !== previousDirection) {
      throw new Error("SPREAD_CHANGED");
    }
    await prepare(initial);
  }
  setPhase("segunda lectura on-chain");
  const fresh = await readSnapshot(client);
  const delta = initial.spread > fresh.spread
    ? initial.spread - fresh.spread
    : fresh.spread - initial.spread;
  if (
    fresh.zeroForOne !== initial.zeroForOne || delta > policy.maxSpreadChangeBps
  ) {
    throw new Error("SPREAD_CHANGED");
  }
  const ready = await prepare(fresh);
  setPhase("validación final de bloque y nonce");
  const [latestNonce, pendingNonce, head] = await Promise.all([
    client.getTransactionCount({
      address: account,
      blockTag: "latest",
    }),
    client.getTransactionCount({
      address: account,
      blockTag: "pending",
    }),
    client.getBlock({ blockTag: "latest" }),
  ]);
  if (latestNonce !== pendingNonce) throw new Error("NONCE_CONFLICT");
  if (head.hash !== fresh.blockHash || head.timestamp >= ready.deadline) {
    throw new Error("STALE_BLOCK_OR_QUOTE");
  }
  await client.call({ ...ready.request, gas: ready.gas });
  const [beforeEth, beforeUsdc] = await Promise.all([
    client.getBalance({ address: account, blockNumber: fresh.blockNumber }),
    client.readContract({
      address: POOL_KEY.currency1,
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [account],
      blockNumber: fresh.blockNumber,
    }),
  ]);
  const [lastHead, lastPendingNonce] = await Promise.all([
    client.getBlock({ blockTag: "latest" }),
    client.getTransactionCount({ address: account, blockTag: "pending" }),
  ]);
  if (lastPendingNonce !== latestNonce) throw new Error("NONCE_CONFLICT");
  if (lastHead.hash !== fresh.blockHash) {
    throw new Error("STALE_BLOCK_OR_QUOTE");
  }
  console.log(JSON.stringify({
    phase: "submitting",
    block: fresh.blockNumber.toString(),
    direction: fresh.zeroForOne ? "forward" : "reverse",
    input: "1",
    estimatedOutput: ready.out.toString(),
    minimumOutput: ready.minimumOut.toString(),
    maximumGasWei: ready.gasWei.toString(),
    approvalGasWei: approvalGasWei.toString(),
    estimatedMinimumProfitWei: ready.profit.toString(),
  }));
  const receipt = await submitPrivate(
    ready.request,
    ready.gas,
    latestNonce,
    fresh.blockHash,
  );
  setPhase("conciliación");
  const [receiptBlock, startingBlock, afterEth, afterUsdc] = await Promise.all([
    client.getBlock({ blockNumber: receipt.blockNumber }),
    client.getBlock({ blockNumber: fresh.blockNumber }),
    client.getBalance({ address: account, blockNumber: receipt.blockNumber }),
    client.readContract({
      address: POOL_KEY.currency1,
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [account],
      blockNumber: receipt.blockNumber,
    }),
  ]);
  if (
    receiptBlock.hash !== receipt.blockHash ||
    startingBlock.hash !== fresh.blockHash
  ) {
    throw new Error("RECONCILIATION_FAILED");
  }
  const donations = parseEventLogs({ abi: donateAbi, logs: receipt.logs })
    .filter(
      (log) =>
        log.address.toLowerCase() === POOL_MANAGER.toLowerCase() &&
        log.args.id.toLowerCase() ===
          "0x992c0ab607f401315eab1f5fca82b46775716e4af51df9361b510d829effcf9c" &&
        log.args.sender.toLowerCase() === POOL_KEY.hooks.toLowerCase() &&
        log.args.amount0 > 0n && log.args.amount1 > 0n,
    );
  console.log(JSON.stringify({
    phase: receipt.status === "success" ? "confirmed" : "reverted",
    transactionHash: receipt.transactionHash,
    gasCostWei: (receipt.gasUsed * receipt.effectiveGasPrice).toString(),
    classifiedDonation: donations.length > 0,
    observedEthDeltaWei: (afterEth - beforeEth).toString(),
    observedUsdcDelta: (afterUsdc - beforeUsdc).toString(),
    realizedProfit:
      "unknown: block balance deltas are not transaction-attributed",
  }));
  if (receipt.status !== "success") throw new Error("TRANSACTION_REVERTED");
}

export async function startWatcher(
  rpc: string,
  privateKey: string,
  onStatus: (status: string) => void,
  signal: AbortSignal,
): Promise<{ finished: Promise<void> }> {
  if (!/^0x[0-9a-fA-F]{64}$/.test(privateKey)) {
    throw new Error("CONFIGURATION_INVALID: PRIVATE_KEY");
  }
  const signer = privateKeyToAccount(privateKey as Hex);
  const lock = await Deno.open(LOCK, { write: true, createNew: true });
  let keepLock = true;
  const finished = (async () => {
    try {
      keepLock = await runWatchLoop(
        signal,
        (onSubmission, onConfirmed, setPhase) =>
          attempt(signer, rpc, signal, onSubmission, onConfirmed, setPhase),
        onStatus,
      );
    } finally {
      lock.close();
      if (!keepLock) await Deno.remove(LOCK);
    }
  })();
  return { finished };
}

type Attempt = (
  onSubmission: () => void,
  onConfirmed: () => void,
  setPhase: (phase: string) => void,
) => Promise<void>;

async function waitForNextAttempt(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return;
  await new Promise<void>((resolve) => {
    const stop = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
      resolve();
    };
    const timer = setTimeout(stop, 10_000);
    signal.addEventListener("abort", stop, { once: true });
    if (signal.aborted) stop();
  });
}

export async function runWatchLoop(
  signal: AbortSignal,
  perform: Attempt,
  onStatus: (status: string) => void,
  wait: (signal: AbortSignal) => Promise<void> = waitForNextAttempt,
): Promise<boolean> {
  let keepLock = false;
  let phase = "bloqueo";
  let previous = "";
  const report = (status: string) => {
    onStatus(status);
    if (status !== previous) console.log(status);
    previous = status;
  };
  while (!signal.aborted) {
    try {
      await perform(
        () => {
          keepLock = true;
        },
        () => {
          keepLock = false;
        },
        (value) => {
          phase = value;
        },
      );
      if (!signal.aborted) report("Swap confirmado; monitorizando.");
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      const safe = /^[A-Z_]+(?:: [A-Z_]+)?$/.test(message)
        ? message
        : "RPC_OR_EXECUTION_FAILED";
      if (safe === "STOPPED" && signal.aborted) return keepLock;
      report(`Monitor: ${safe} (${phase}).`);
      if (safe === "RECONCILIATION_FAILED") keepLock = true;
      if (keepLock) {
        report(
          "Envío pendiente o incierto. Monitor detenido; revisa el nonce y el recibo antes de quitar el bloqueo.",
        );
        return true;
      }
      if (safe === "APPROVAL_FAILED" || safe === "TRANSACTION_REVERTED") {
        report("Transacción revertida. Monitor detenido para revisión.");
        return false;
      }
    }
    if (!signal.aborted) await wait(signal);
  }
  return keepLock;
}
