import { page } from "./dashboard.ts";
import { startWatcher } from "./execute.ts";
import { makeClient, readSnapshot, type Snapshot } from "./rebate.ts";

function unavailable(code: string, message: string, status = 503): Response {
  return Response.json(
    { status: "unavailable", code, message },
    { status, headers: { "cache-control": "no-store" } },
  );
}

async function getOpportunity(
  getSnapshot: () => Promise<Snapshot>,
  getStatus: () => string,
): Promise<Response> {
  let snapshot: Snapshot;
  try {
    snapshot = await getSnapshot();
  } catch (error) {
    const knownCodes = [
      "CHAIN_MISMATCH",
      "CONTRACT_MISMATCH",
      "POOL_ID_MISMATCH",
      "STALE_BLOCK_OR_QUOTE",
      "INVALID_PRICE",
      "INVALID_TARGET",
    ];
    const message = error instanceof Error ? error.message : "";
    const code = knownCodes.includes(message)
      ? message
      : message.startsWith("CONFIGURATION_MISSING")
      ? "CONFIGURATION_MISSING"
      : "RPC_UNAVAILABLE";
    return unavailable(
      code,
      `No se pudo obtener un snapshot on-chain válido (${code}).`,
    );
  }

  const qualifies = snapshot.spread >= 10n;
  const direction = qualifies
    ? snapshot.zeroForOne ? "forward" : "reverse"
    : null;

  return Response.json(
    {
      status: "available",
      snapshot: {
        timestamp: Number(snapshot.timestamp) * 1000,
        blockNumber: snapshot.blockNumber.toString(),
        blockHash: snapshot.blockHash,
        spread: snapshot.spread.toString(),
        forward: snapshot.forward.toString(),
        reverse: snapshot.reverse.toString(),
      },
      opportunity: qualifies,
      direction,
      execution: {
        status: getStatus(),
      },
    },
    { headers: { "cache-control": "no-store" } },
  );
}

export async function handler(
  req: Request,
  getSnapshot: () => Promise<Snapshot> = configuredSnapshot,
  getStatus: () => string = () => "Monitor automático no iniciado.",
): Promise<Response> {
  const url = new URL(req.url);
  if (url.pathname === "/api/opportunity") {
    return await getOpportunity(getSnapshot, getStatus);
  }

  if (url.pathname === "/") {
    return new Response(page, {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
      },
    });
  }

  return new Response("Not found", { status: 404 });
}

async function configuredSnapshot(): Promise<Snapshot> {
  const rpcUrl = Deno.env.get("RPC_URL");
  if (!rpcUrl) throw new Error("CONFIGURATION_MISSING: RPC_URL");
  return await readSnapshot(makeClient(rpcUrl));
}

export function dashboardPort(value: string | undefined): number {
  if (value === undefined) return 8787;
  if (!/^\d+$/.test(value)) throw new Error("CONFIGURATION_INVALID: PORT");
  const port = Number(value);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
    throw new Error("CONFIGURATION_INVALID: PORT");
  }
  return port;
}

export async function startService(
  port: number,
  controller: AbortController,
  start: () => Promise<{ finished: Promise<void> }>,
  requestHandler: (req: Request) => Promise<Response>,
): Promise<void> {
  const server = Deno.serve(
    { hostname: "127.0.0.1", port, signal: controller.signal },
    requestHandler,
  );
  let watcher: { finished: Promise<void> } | undefined;
  try {
    watcher = await start();
    await Promise.all([server.finished, watcher.finished]);
  } finally {
    controller.abort();
    await Promise.allSettled([
      server.finished,
      ...(watcher ? [watcher.finished] : []),
    ]);
  }
}

if (import.meta.main) {
  const rpc = Deno.env.get("RPC_URL");
  const privateKey = Deno.env.get("PRIVATE_KEY");
  if (!rpc || !privateKey) {
    console.error("Configura RPC_URL y PRIVATE_KEY en .env.");
    Deno.exit(1);
  }
  const controller = new AbortController();
  let status = "Iniciando monitor automático…";
  const stop = () => controller.abort();
  let port: number | undefined;
  try {
    port = dashboardPort(Deno.env.get("PORT"));
    Deno.addSignalListener("SIGINT", stop);
    Deno.addSignalListener("SIGTERM", stop);
    await startService(
      port,
      controller,
      () =>
        startWatcher(rpc, privateKey, (value) => {
          status = value;
        }, controller.signal),
      (req) => handler(req, configuredSnapshot, () => status),
    );
  } catch (error) {
    const code = error instanceof Deno.errors.AlreadyExists
      ? "Existe un bloqueo; revisa las transacciones pendientes antes de quitarlo."
      : error instanceof Deno.errors.AddrInUse
      ? `El puerto ${port} está ocupado. Configura otro PORT en .env.`
      : error instanceof Error &&
          /^CONFIGURATION_INVALID: [A-Z_]+$/.test(error.message)
      ? error.message
      : error instanceof Deno.errors.PermissionDenied ||
          error instanceof Deno.errors.NotCapable
      ? "Faltan permisos para iniciar el monitor. Ejecuta deno task start."
      : "No se pudo iniciar el monitor. Comprueba la configuración y permisos.";
    console.error(code);
    Deno.exitCode = 1;
  } finally {
    controller.abort();
  }
}
