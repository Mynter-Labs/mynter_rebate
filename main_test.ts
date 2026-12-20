import { assertEquals, assertRejects, assertThrows } from "@std/assert";
import {
  decodeAbiParameters,
  decodeFunctionData,
  parseAbi,
  parseAbiParameters,
} from "viem";
import type { PublicClient } from "viem";
import {
  buildSwapData,
  estimatedProfit,
  planApprovals,
  runWatchLoop,
} from "./execute.ts";
import {
  dashboardPort,
  handler,
  startReadOnlyService,
  startService,
} from "./main.ts";
import {
  assertFreshBlock,
  PERMIT2,
  POOL_KEY,
  readSnapshot,
  ROUTER,
  type Snapshot,
  spreadForPrices,
  verifyPoolId,
} from "./rebate.ts";

const snapshot: Snapshot = {
  timestamp: 1_800_000_000n,
  blockNumber: 23_000_000n,
  blockHash: `0x${"12".repeat(32)}`,
  poolPrice: 1_000_000n,
  p0: 1_001_000n,
  p1: 1_000_000n,
  targetZeroForOne: 1_001_000n,
  targetOneForZero: 1_000_000n,
  forward: 10n,
  reverse: 10n,
  spread: 10n,
  zeroForOne: true,
};

Deno.test("validates the optional dashboard port", () => {
  assertEquals(dashboardPort(undefined), 8787);
  assertEquals(dashboardPort("8001"), 8001);
  for (const value of ["", "0", "65536", "abc"]) {
    assertThrows(
      () => dashboardPort(value),
      Error,
      "CONFIGURATION_INVALID: PORT",
    );
  }
});

Deno.test("does not start the watcher if the dashboard port is occupied", async () => {
  const listener = Deno.listen({ hostname: "127.0.0.1", port: 0 });
  const controller = new AbortController();
  let started = false;
  try {
    await assertRejects(
      () =>
        startService(
          listener.addr.port,
          controller,
          () => {
            started = true;
            return Promise.resolve({ finished: Promise.resolve() });
          },
          (req) => handler(req),
        ),
      Deno.errors.AddrInUse,
    );
    assertEquals(started, false);
  } finally {
    controller.abort();
    listener.close();
  }
});

Deno.test("stops the dashboard if the watcher cannot start", async () => {
  const listener = Deno.listen({ hostname: "127.0.0.1", port: 0 });
  const port = listener.addr.port;
  listener.close();
  const controller = new AbortController();
  await assertRejects(
    () =>
      startService(
        port,
        controller,
        () => Promise.reject(new Error("WATCHER_START_FAILED")),
        (req) => handler(req),
      ),
    Error,
    "WATCHER_START_FAILED",
  );
  assertEquals(controller.signal.aborted, true);
  const restarted = Deno.listen({ hostname: "127.0.0.1", port });
  restarted.close();
});

Deno.test("serves the dashboard after the watcher starts and shuts down cleanly", async () => {
  const listener = Deno.listen({ hostname: "127.0.0.1", port: 0 });
  const port = listener.addr.port;
  listener.close();
  const controller = new AbortController();
  let watcherStarted!: () => void;
  const started = new Promise<void>((resolve) => {
    watcherStarted = resolve;
  });
  const service = startService(
    port,
    controller,
    () => {
      watcherStarted();
      return Promise.resolve({
        finished: new Promise<void>((resolve) => {
          controller.signal.addEventListener("abort", () => resolve(), {
            once: true,
          });
        }),
      });
    },
    (req) => handler(req),
  );
  try {
    await started;
    const response = await fetch(`http://127.0.0.1:${port}/`);
    assertEquals(response.status, 200);
    await response.body?.cancel();
  } finally {
    controller.abort();
    await service;
  }
});

Deno.test("serves the local monitoring dashboard", async () => {
  const res = await handler(new Request("http://localhost/"));
  assertEquals(res.headers.get("content-type"), "text/html; charset=utf-8");
  assertEquals((await res.text()).includes("Mynter Rebate Monitor"), true);
});

Deno.test("read-only dashboard reports that execution is disabled", async () => {
  const res = await handler(
    new Request("http://localhost/"),
    () => Promise.resolve(snapshot),
    () => "Solo lectura: ejecutor desactivado.",
    true,
  );
  const html = await res.text();
  assertEquals(
    html.includes("Modo solo lectura: no se firman ni envían transacciones."),
    true,
  );
  assertEquals(html.includes("Modo de envío</span><span>Desactivado"), true);
  assertEquals(
    html.includes(
      "El ejecutor puede enviar swaps y aprobaciones automáticamente.",
    ),
    false,
  );
  const api = await handler(
    new Request("http://localhost/api/opportunity"),
    () => Promise.resolve(snapshot),
    () => "Solo lectura: ejecutor desactivado.",
    true,
  );
  assertEquals(
    (await api.json()).execution.status,
    "Solo lectura: ejecutor desactivado.",
  );
});

Deno.test("read-only service serves snapshots and stops without a watcher", async () => {
  const listener = Deno.listen({ hostname: "127.0.0.1", port: 0 });
  const port = listener.addr.port;
  listener.close();
  const controller = new AbortController();
  const service = startReadOnlyService(
    port,
    controller,
    (req) =>
      handler(req, () => Promise.resolve(snapshot), () => "Solo lectura", true),
  );
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/opportunity`);
    assertEquals(response.status, 200);
    assertEquals((await response.json()).execution.status, "Solo lectura");
  } finally {
    controller.abort();
    await service;
  }
});

Deno.test("presents a qualifying on-chain snapshot without losing integer precision", async () => {
  const res = await handler(
    new Request("http://localhost/api/opportunity"),
    () => Promise.resolve(snapshot),
  );
  const data = await res.json();
  assertEquals(data.opportunity, true);
  assertEquals(data.direction, "forward");
  assertEquals(data.snapshot.spread, "10");
  assertEquals(data.snapshot.blockHash, snapshot.blockHash);
  assertEquals(data.execution.status, "Monitor automático no iniciado.");
});

Deno.test("reports below threshold and reverse direction correctly", async () => {
  for (
    const [spread, zeroForOne, expected] of [
      [9n, true, null],
      [10n, false, "reverse"],
    ] as const
  ) {
    const res = await handler(
      new Request("http://localhost/api/opportunity"),
      () => Promise.resolve({ ...snapshot, spread, zeroForOne }),
    );
    assertEquals((await res.json()).direction, expected);
  }
});

Deno.test("reports RPC failures without leaking endpoint or credentials", async () => {
  const res = await handler(
    new Request("http://localhost/api/opportunity"),
    () => Promise.reject(new Error("secret RPC URL")),
  );
  const data = await res.json();
  assertEquals(res.status, 503);
  assertEquals(data.code, "RPC_UNAVAILABLE");
  assertEquals(JSON.stringify(data).includes("secret"), false);
});

Deno.test("calculates directional spread from equilibrium targets", () => {
  assertEquals(spreadForPrices(1_000_000n, 1_001_000n, 1_000_000n), {
    forward: 20n,
    reverse: 0n,
    spread: 20n,
    zeroForOne: true,
  });
  assertEquals(spreadForPrices(1_000_000n, 1_000_000n, 999_000n), {
    forward: 0n,
    reverse: 20n,
    spread: 20n,
    zeroForOne: false,
  });
  assertEquals(
    spreadForPrices(1_000_000n, 1_000_000n, 1_000_000n).zeroForOne,
    true,
  );
  assertThrows(() => spreadForPrices(0n, 1n, 1n), Error, "INVALID_PRICE");
  assertThrows(
    () => spreadForPrices(1n, 0n, 1n),
    Error,
    "INVALID_TARGET",
  );
});

Deno.test("reads market data and equilibrium targets at the snapshot block", async () => {
  const reads: {
    functionName: string;
    args: readonly unknown[];
    blockNumber?: bigint;
  }[] = [];
  const blockHash = `0x${"34".repeat(32)}` as const;
  const client = {
    getChainId: () => 1,
    getBlock: () => ({
      hash: blockHash,
      timestamp: 1_800_000_000n,
      number: 100n,
    }),
    getCode: () => "0x01",
    readContract: (
      { functionName, args = [], blockNumber }: {
        functionName: string;
        args?: readonly unknown[];
        blockNumber?: bigint;
      },
    ) => {
      reads.push({ functionName, args, blockNumber });
      switch (functionName) {
        case "token0":
          return POOL_KEY.currency0;
        case "token1":
          return POOL_KEY.currency1;
        case "poolMarketData":
          return [
            1_000_000n,
            [
              {
                sqrtPriceX96: 1n,
                effectivePrice041X96: 1_000_500n,
                effectivePrice140X96: 999_500n,
                activeLiquidity: 1n,
                fee: 0n,
                spread041Bps: 0n,
                spread140Bps: 0n,
              },
              {
                sqrtPriceX96: 2n,
                effectivePrice041X96: 1_001_000n,
                effectivePrice140X96: 999_000n,
                activeLiquidity: 0n,
                fee: 0n,
                spread041Bps: 0n,
                spread140Bps: 0n,
              },
            ],
          ];
        case "estimateEquilibriumTarget":
          return args[0] === true ? 1_002_000n : 999_000n;
        default:
          throw new Error(`Unexpected read: ${functionName}`);
      }
    },
  } as unknown as PublicClient;

  const result = await readSnapshot(client, 1_800_000_010n);
  assertEquals(result.targetZeroForOne, 1_002_000n);
  assertEquals(result.targetOneForZero, 999_000n);
  assertEquals(result.p0, 1_001_000n);
  assertEquals(result.p1, 999_000n);
  assertEquals(result.forward, 40n);
  assertEquals(result.reverse, 20n);
  assertEquals(
    reads.filter((read) => read.functionName === "estimateEquilibriumTarget")
      .map((read) => read.args),
    [[true], [false]],
  );
  assertEquals(
    reads.some((read) => read.functionName === "poolMarketData"),
    true,
  );
  assertEquals(reads.every((read) => read.blockNumber === 100n), true);
});

Deno.test("the configured pool key hashes to the published pool ID", () => {
  verifyPoolId();
});

Deno.test("rejects future and stale blocks, but accepts the 60-second boundary", () => {
  assertFreshBlock(940n, 1_000n);
  assertThrows(
    () => assertFreshBlock(939n, 1_000n),
    Error,
    "STALE_BLOCK_OR_QUOTE",
  );
  assertThrows(
    () => assertFreshBlock(1_001n, 1_000n),
    Error,
    "STALE_BLOCK_OR_QUOTE",
  );
});

Deno.test("profit check accounts for gas, input and both direction formulas", () => {
  const price = 1n << 96n;
  assertEquals(
    estimatedProfit({ zeroForOne: true, p0: price, p1: price }, 20n, 5n),
    14n,
  );
  assertEquals(
    estimatedProfit({ zeroForOne: false, p0: price, p1: price }, 20n, 5n),
    14n,
  );
  assertThrows(
    () => estimatedProfit({ zeroForOne: true, p0: price, p1: price }, 6n, 5n),
    Error,
    "NOT_PROFITABLE",
  );
});

Deno.test("builds exact one-unit swaps with bounded output in both directions", () => {
  for (const forward of [true, false]) {
    const data = buildSwapData(forward, 3n, 100n);
    const decoded = decodeFunctionData({
      abi: parseAbi([
        "function execute(bytes commands,bytes[] inputs,uint256 deadline) payable",
      ]),
      data,
    });

    assertEquals(decoded.args[0], "0x10");
    assertEquals(decoded.args[1].length, 1);
    assertEquals(decoded.args[2], 100n);
    const [actions, inputs] = decodeAbiParameters(
      parseAbiParameters("bytes, bytes[]"),
      decoded.args[1][0],
    );
    assertEquals(actions, "0x060c0f");
    const [swap] = decodeAbiParameters(
      parseAbiParameters(
        "((address currency0,address currency1,uint24 fee,int24 tickSpacing,address hooks) poolKey,bool zeroForOne,uint128 amountIn,uint128 amountOutMinimum,uint256 minHopPriceX36,bytes hookData)",
      ),
      inputs[0],
    );
    assertEquals(swap.poolKey, POOL_KEY);
    assertEquals(swap.zeroForOne, forward);
    assertEquals(swap.amountIn, 1n);
    assertEquals(swap.amountOutMinimum, 3n);
    const [input, amount] = decodeAbiParameters(
      parseAbiParameters("address, uint256"),
      inputs[1],
    );
    const [output, minimum] = decodeAbiParameters(
      parseAbiParameters("address, uint256"),
      inputs[2],
    );
    assertEquals(input, forward ? POOL_KEY.currency0 : POOL_KEY.currency1);
    assertEquals(output, forward ? POOL_KEY.currency1 : POOL_KEY.currency0);
    assertEquals(amount, 1n);
    assertEquals(minimum, 3n);
  }
  assertThrows(
    () => buildSwapData(true, 0n, 100n),
    Error,
    "INVALID_SWAP_BOUNDS",
  );
});

Deno.test("plans only missing one-unit approvals and bounds Permit2 expiration", () => {
  const approvals = planApprovals(0n, 0n, 0n, 1_000n);
  assertEquals(approvals.length, 2);
  assertEquals(approvals[0].to, POOL_KEY.currency1);
  const tokenApproval = decodeFunctionData({
    abi: parseAbi([
      "function approve(address spender,uint256 amount) returns (bool)",
    ]),
    data: approvals[0].data,
  });
  assertEquals(tokenApproval.args[0].toLowerCase(), PERMIT2.toLowerCase());
  assertEquals(tokenApproval.args[1], 1n);
  assertEquals(approvals[1].to, PERMIT2);
  const permitApproval = decodeFunctionData({
    abi: parseAbi([
      "function approve(address token,address spender,uint160 amount,uint48 expiration)",
    ]),
    data: approvals[1].data,
  });
  assertEquals(
    permitApproval.args[0].toLowerCase(),
    POOL_KEY.currency1.toLowerCase(),
  );
  assertEquals(permitApproval.args[1].toLowerCase(), ROUTER.toLowerCase());
  assertEquals(permitApproval.args.slice(2), [1n, 1_600]);
  assertEquals(planApprovals(1n, 1n, 1_120n, 1_000n), []);
  assertEquals(planApprovals(1n, 1n, 1_119n, 1_000n).length, 1);
});

Deno.test("continues monitoring after a read-only blocker and stops on uncertain submission", async () => {
  const controller = new AbortController();
  const statuses: string[] = [];
  let attempts = 0;
  const keepLock = await runWatchLoop(
    controller.signal,
    (submitted) => {
      attempts++;
      if (attempts === 1) {
        return Promise.reject(new Error("ZERO_OR_INVALID_OUTPUT"));
      }
      submitted();
      return Promise.reject(new Error("relay timeout with sensitive details"));
    },
    (status) => statuses.push(status),
    () => Promise.resolve(),
  );
  assertEquals(attempts, 2);
  assertEquals(keepLock, true);
  assertEquals(
    statuses.some((status) => status.includes("ZERO_OR_INVALID_OUTPUT")),
    true,
  );
  assertEquals(
    statuses.some((status) => status.includes("sensitive details")),
    false,
  );
  assertEquals(statuses.at(-1)?.includes("incierto"), true);
});

Deno.test("releases the lock when a submitted bundle is known not to be included", async () => {
  const controller = new AbortController();
  const keepLock = await runWatchLoop(
    controller.signal,
    (submitted, confirmed) => {
      submitted();
      confirmed();
      return Promise.reject(new Error("BUNDLE_NOT_INCLUDED"));
    },
    () => {},
    () => {
      controller.abort();
      return Promise.resolve();
    },
  );
  assertEquals(keepLock, false);
});
