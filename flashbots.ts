import { type Hex, keccak256, toBytes, toHex } from "viem";
import { type PrivateKeyAccount } from "viem/accounts";

const RELAY = "https://relay.flashbots.net";
type RelayMethod = "eth_callBundle" | "eth_sendBundle";

async function relayRequest(
  account: PrivateKeyAccount,
  method: RelayMethod,
  params: unknown[],
  fetcher: typeof fetch,
): Promise<unknown> {
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method, params });
  const signature = await account.signMessage({
    message: keccak256(toBytes(body)),
  });
  let response: Response;
  try {
    response = await fetcher(RELAY, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "X-Flashbots-Signature": `${account.address}:${signature}`,
      },
      body,
      signal: AbortSignal.timeout(8_000),
    });
  } catch {
    throw new Error("RELAY_UNAVAILABLE");
  }
  if (!response.ok) throw new Error("RELAY_UNAVAILABLE");
  let json: unknown;
  try {
    json = await response.json();
  } catch {
    throw new Error("RELAY_INVALID_RESPONSE");
  }
  if (
    typeof json !== "object" || json === null || !("result" in json) ||
    ("error" in json && json.error !== null)
  ) {
    throw new Error(
      method === "eth_callBundle"
        ? "RELAY_SIMULATION_FAILED"
        : "RELAY_REJECTED",
    );
  }
  return json.result;
}

export async function simulateBundle(
  account: PrivateKeyAccount,
  signedTx: Hex,
  stateBlock: bigint,
  fetcher: typeof fetch = fetch,
): Promise<void> {
  const result = await relayRequest(account, "eth_callBundle", [{
    txs: [signedTx],
    blockNumber: toHex(stateBlock + 1n),
    stateBlockNumber: toHex(stateBlock),
  }], fetcher);
  if (
    typeof result !== "object" || result === null || !("results" in result) ||
    !Array.isArray(result.results) || result.results.length !== 1 ||
    ("firstRevert" in result && result.firstRevert)
  ) throw new Error("RELAY_SIMULATION_FAILED");
  const tx = result.results[0];
  if (
    !("stateBlockNumber" in result) ||
    (typeof result.stateBlockNumber !== "number" &&
      typeof result.stateBlockNumber !== "string") ||
    !/^(?:\d+|0x[0-9a-fA-F]+)$/.test(String(result.stateBlockNumber)) ||
    BigInt(result.stateBlockNumber) !== stateBlock ||
    typeof tx !== "object" || tx === null || !("txHash" in tx) ||
    typeof tx.txHash !== "string" ||
    tx.txHash.toLowerCase() !== keccak256(signedTx).toLowerCase() ||
    !("gasUsed" in tx) ||
    (typeof tx.gasUsed !== "number" && typeof tx.gasUsed !== "string") ||
    !/^(?:\d+|0x[0-9a-fA-F]+)$/.test(String(tx.gasUsed)) ||
    BigInt(tx.gasUsed) <= 0n ||
    ("error" in tx && tx.error) || ("revert" in tx && tx.revert)
  ) throw new Error("RELAY_SIMULATION_FAILED");
}

export async function sendBundle(
  account: PrivateKeyAccount,
  signedTx: Hex,
  targetBlock: bigint,
  fetcher: typeof fetch = fetch,
): Promise<void> {
  const result = await relayRequest(account, "eth_sendBundle", [{
    txs: [signedTx],
    blockNumber: toHex(targetBlock),
  }], fetcher);
  if (
    typeof result !== "object" || result === null ||
    !("bundleHash" in result) ||
    typeof result.bundleHash !== "string" ||
    !/^0x[0-9a-fA-F]{64}$/.test(result.bundleHash)
  ) throw new Error("RELAY_INVALID_RESPONSE");
}
