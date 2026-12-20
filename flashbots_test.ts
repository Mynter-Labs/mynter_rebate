import { assertEquals, assertRejects } from "@std/assert";
import { type Hex, keccak256, recoverMessageAddress, toBytes } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { sendBundle, simulateBundle } from "./flashbots.ts";

Deno.test("authenticates and submits a simulated single-block private bundle", async () => {
  const signer = privateKeyToAccount(generatePrivateKey());
  const signedTx = "0x1234";
  const methods: string[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    assertEquals(input, "https://relay.flashbots.net");
    const body = String(init?.body);
    const payload = JSON.parse(body);
    const header = new Headers(init?.headers).get("X-Flashbots-Signature");
    if (!header) throw new Error("Missing authentication");
    const [address, signature] = header.split(":");
    assertEquals(address, signer.address);
    assertEquals(
      await recoverMessageAddress({
        message: keccak256(toBytes(body)),
        signature: signature as Hex,
      }),
      signer.address,
    );
    assertEquals(payload.params[0].txs, [signedTx]);
    assertEquals(payload.params[0].blockNumber, "0x65");
    methods.push(payload.method);
    return Response.json({
      result: payload.method === "eth_callBundle"
        ? {
          stateBlockNumber: 100,
          results: [{ txHash: keccak256(signedTx), gasUsed: 21_000 }],
        }
        : { bundleHash: `0x${"12".repeat(32)}` },
    });
  };
  await simulateBundle(signer, signedTx, 100n, fetcher);
  await sendBundle(signer, signedTx, 101n, fetcher);
  assertEquals(methods, ["eth_callBundle", "eth_sendBundle"]);
});

Deno.test("rejects failed, malformed, or mismatched private simulations", async () => {
  const signer = privateKeyToAccount(generatePrivateKey());
  for (
    const result of [
      { error: { message: "reverted" } },
      {
        result: {
          stateBlockNumber: 100,
          results: [{
            txHash: keccak256("0x1234"),
            error: "revert",
            gasUsed: 20,
          }],
        },
      },
      {
        result: {
          stateBlockNumber: 101,
          results: [{ txHash: keccak256("0x1234"), gasUsed: 20 }],
        },
      },
      {
        result: {
          stateBlockNumber: 100,
          results: [{ txHash: keccak256("0x1234") }],
        },
      },
    ]
  ) {
    const fetcher: typeof fetch = () => Promise.resolve(Response.json(result));
    await assertRejects(
      () => simulateBundle(signer, "0x1234", 100n, fetcher),
      Error,
      "RELAY_SIMULATION_FAILED",
    );
  }
});

Deno.test("does not treat a rejected bundle as submitted", async () => {
  const signer = privateKeyToAccount(generatePrivateKey());
  const fetcher: typeof fetch = () =>
    Promise.resolve(Response.json({ error: { message: "rejected" } }));
  await assertRejects(
    () => sendBundle(signer, "0x1234", 101n, fetcher),
    Error,
    "RELAY_REJECTED",
  );
});
