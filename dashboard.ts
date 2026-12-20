export function dashboardPage(readOnly: boolean): string {
  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#101419">
  <meta name="color-scheme" content="dark">
  <title>Mynter Rebate Monitor</title>
  <style>
    :root {
      color-scheme: dark;
      --bg: #101419; --bg-secondary: #151c23; --surface: #1b232b;
      --border: #35414c; --accent: #b8f36b; --text: #e8edf0;
      --secondary: #a4afb9; --muted: #82909c; --danger: #f0a8a0;
      --sans: Geist, Inter, "Segoe UI", "Helvetica Neue", Arial, sans-serif;
      --mono: "Geist Mono", "IBM Plex Mono", "SFMono-Regular", Consolas, monospace;
    }
    * { box-sizing: border-box; }
    html { min-width: 320px; background: var(--bg); }
    body { margin: 0; color: var(--text); font-family: var(--sans); font-size: 14px; -webkit-font-smoothing: antialiased; }
    a { color: inherit; text-decoration: none; }
    a:focus-visible { outline: 2px solid var(--accent); outline-offset: 4px; border-radius: 2px; }
    .mono, .eyebrow, .section-index, .metric-value, .route-value, .metadata-value, .tag, .status-code { font-family: var(--mono); font-variant-numeric: tabular-nums; }
    .shell { max-width: 1280px; margin: 0 auto; padding: 0 32px; }
    .topbar { border-bottom: 1px solid var(--border); background: var(--bg); }
    .topbar-inner { height: 72px; display: flex; align-items: center; justify-content: space-between; gap: 20px; }
    .brand { display: inline-flex; align-items: center; gap: 12px; font-size: 19px; font-weight: 650; letter-spacing: -.05em; }
    .brand-divider { width: 1px; height: 23px; background: var(--border); margin: 0 4px; }
    .brand-product { color: var(--secondary); font-size: 13px; font-weight: 500; letter-spacing: 0; }
    .top-right { display: flex; align-items: center; gap: 24px; }
    .top-link { color: var(--secondary); font-size: 13px; transition: color .15s ease; }
    .top-link:hover { color: var(--text); }
    .network { display: flex; align-items: center; gap: 8px; padding: 9px 11px; border: 1px solid var(--border); border-radius: 5px; color: var(--text); font-size: 12px; white-space: nowrap; }
    .network-mark { color: #b5c2cb; font-size: 13px; line-height: 1; }
    main { padding-top: 57px; padding-bottom: 76px; }
    .breadcrumb { display: flex; align-items: center; gap: 9px; color: var(--muted); font-size: 11px; letter-spacing: .025em; }
    .breadcrumb span:last-child { color: var(--secondary); }
    .heading-row { display: flex; justify-content: space-between; align-items: flex-end; gap: 24px; margin: 25px 0 34px; }
    .eyebrow { color: var(--accent); font-size: 10px; letter-spacing: .13em; text-transform: uppercase; }
    h1 { margin: 11px 0 9px; font-size: clamp(30px, 3.6vw, 40px); letter-spacing: -.045em; line-height: 1.12; font-weight: 550; }
    .intro { margin: 0; max-width: 600px; color: var(--secondary); line-height: 1.65; }
    .feed-status { display: flex; align-items: center; gap: 9px; color: var(--secondary); font-family: var(--mono); font-size: 11px; white-space: nowrap; padding-bottom: 5px; }
    .dot { width: 7px; height: 7px; background: var(--muted); border-radius: 50%; flex: none; }
    .dot.is-live { background: var(--accent); box-shadow: 0 0 0 3px rgba(184,243,107,.1); }
    .dot.is-error { background: var(--danger); box-shadow: none; }
    .layout { display: grid; grid-template-columns: minmax(0, 1fr) 310px; gap: 16px; align-items: start; }
    .stack { display: grid; gap: 16px; min-width: 0; }
    .panel { min-width: 0; border: 1px solid var(--border); border-radius: 7px; background: var(--bg-secondary); }
    .panel-head { min-height: 58px; display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 0 24px; border-bottom: 1px solid var(--border); }
    .panel-title { display: flex; align-items: center; gap: 10px; font-size: 13px; font-weight: 600; }
    .section-index { color: var(--muted); font-size: 10px; }
    .tag { display: inline-flex; align-items: center; gap: 7px; padding: 7px 9px; border: 1px solid var(--border); border-radius: 4px; color: var(--secondary); font-size: 10px; white-space: nowrap; }
    .tag-dot { width: 5px; height: 5px; background: var(--accent); border-radius: 50%; }
    .market-body { padding: 28px 24px 24px; }
    .market-top { display: flex; justify-content: space-between; gap: 20px; }
    .label { color: var(--secondary); font-size: 12px; }
    .metric-value { display: flex; align-items: baseline; gap: 8px; margin: 13px 0 9px; font-size: clamp(42px, 5vw, 54px); line-height: 1; letter-spacing: -.075em; font-weight: 500; }
    .unit { font-family: var(--mono); font-size: 13px; letter-spacing: 0; color: var(--muted); font-weight: 400; }
    .metric-note { color: var(--secondary); font-size: 12px; line-height: 1.5; }
    .signal { display: flex; align-items: flex-start; gap: 9px; color: var(--secondary); font-size: 12px; text-align: right; line-height: 1.5; }
    .signal-icon { width: 25px; height: 25px; display: grid; place-items: center; flex: none; border: 1px solid var(--border); border-radius: 50%; color: var(--secondary); }
    .signal.is-qualified { color: var(--accent); }
    .signal.is-qualified .signal-icon { border-color: #789c51; color: var(--accent); }
    .threshold { margin-top: 34px; }
    .threshold-labels { display: flex; justify-content: space-between; gap: 12px; color: var(--muted); font-family: var(--mono); font-size: 10px; }
    .track { height: 5px; margin: 12px 0; overflow: hidden; border-radius: 5px; background: #303b44; }
    .track-fill { height: 100%; width: 0; background: var(--accent); transition: width .3s ease; }
    .threshold-bottom { display: flex; justify-content: space-between; color: var(--muted); font-family: var(--mono); font-size: 10px; }
    .direction-heading { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; margin: 28px 0 12px; }
    .direction-heading h3 { margin: 0; font-size: 12px; font-weight: 600; }
    .direction-heading span { color: var(--muted); font-size: 11px; }
    .routes { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .route { padding: 17px; border: 1px solid var(--border); border-radius: 5px; background: var(--bg); }
    .route-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 18px; }
    .route-label { color: var(--secondary); font-size: 11px; }
    .route-arrow { color: var(--muted); font-family: var(--mono); font-size: 15px; }
    .route-bottom { display: flex; align-items: end; justify-content: space-between; gap: 8px; }
    .route-value { font-size: 23px; letter-spacing: -.04em; }
    .route-pair { color: var(--muted); font-family: var(--mono); font-size: 10px; white-space: nowrap; }
    .route.selected { border-color: #6d8d4e; }
    .route.selected .route-arrow { color: var(--accent); }
    .snapshot { display: grid; grid-template-columns: 1fr 1fr 1fr; }
    .snapshot-item { padding: 20px 24px; min-width: 0; }
    .snapshot-item + .snapshot-item { border-left: 1px solid var(--border); }
    .metadata-label { color: var(--muted); font-size: 11px; }
    .metadata-value { display: block; margin-top: 9px; color: var(--text); font-size: 12px; overflow-wrap: anywhere; }
    a.metadata-value:hover { color: var(--accent); }
    .aside-body { padding: 22px 24px 24px; }
    .executor-heading { display: flex; gap: 10px; align-items: flex-start; }
    .executor-icon { display: grid; place-items: center; width: 30px; height: 30px; flex: none; border: 1px solid var(--border); border-radius: 4px; color: var(--accent); font-family: var(--mono); }
    .executor-name { font-size: 13px; font-weight: 600; line-height: 1.3; }
    .executor-sub { color: var(--muted); margin-top: 4px; font-size: 11px; }
    .status-box { margin-top: 21px; padding: 13px 14px; border: 1px solid var(--border); border-left: 2px solid #7e8f9b; border-radius: 3px; background: var(--bg); }
    .status-box.is-error { border-left-color: var(--danger); }
    .status-box.is-active { border-left-color: var(--accent); }
    .status-label { color: var(--muted); font-size: 10px; text-transform: uppercase; letter-spacing: .08em; }
    .status-text { margin-top: 8px; color: var(--text); font-size: 12px; line-height: 1.55; overflow-wrap: anywhere; }
    .status-code { margin-top: 7px; color: var(--muted); font-size: 10px; line-height: 1.5; overflow-wrap: anywhere; }
    .detail-list { margin-top: 22px; }
    .detail-row { display: flex; justify-content: space-between; gap: 14px; padding: 11px 0; border-bottom: 1px solid #2a3540; font-size: 11px; }
    .detail-row:last-child { border-bottom: 0; padding-bottom: 0; }
    .detail-row span:first-child { color: var(--muted); }
    .detail-row span:last-child { color: var(--secondary); text-align: right; }
    .about-title { margin: 0 0 10px; font-size: 14px; font-weight: 600; }
    .about-copy { margin: 0; color: var(--secondary); font-size: 12px; line-height: 1.7; }
    .about-link { display: inline-block; margin-top: 18px; color: var(--accent); font-size: 12px; }
    .about-link:hover { text-decoration: underline; }
    .risk { display: flex; gap: 11px; padding: 18px 20px; border: 1px solid var(--border); border-radius: 6px; color: var(--secondary); background: #131a20; }
    .risk-icon { color: var(--muted); flex: none; font-family: var(--mono); }
    .risk p { margin: 0; font-size: 11px; line-height: 1.65; }
    .risk strong { color: var(--text); font-weight: 550; }
    footer { border-top: 1px solid var(--border); }
    .footer-inner { min-height: 68px; display: flex; align-items: center; justify-content: space-between; gap: 16px; color: var(--muted); font-size: 11px; }
    .footer-links { display: flex; gap: 22px; }
    .footer-links a:hover { color: var(--text); }
    @media (max-width: 760px) {
      .shell { padding: 0 20px; }
      .topbar-inner { height: 64px; }
      .top-right { gap: 14px; }
      .top-link { display: none; }
      main { padding-top: 38px; padding-bottom: 48px; }
      .heading-row { align-items: flex-start; flex-direction: column; gap: 16px; margin: 22px 0 25px; }
      .layout { grid-template-columns: 1fr; }
      .snapshot-item { padding: 18px; }
    }
    @media (max-width: 430px) {
      .brand-product, .brand-divider { display: none; }
      .panel-head, .market-body, .aside-body { padding-left: 17px; padding-right: 17px; }
      .market-top { flex-direction: column; }
      .signal { text-align: left; }
      .routes { grid-template-columns: 1fr; }
      .snapshot { grid-template-columns: 1fr; }
      .snapshot-item + .snapshot-item { border-left: 0; border-top: 1px solid var(--border); }
      .footer-inner { align-items: flex-start; flex-direction: column; justify-content: center; padding-top: 20px; padding-bottom: 20px; }
    }
    @media (prefers-reduced-motion: reduce) { *, *::before, *::after { transition-duration: 0s !important; scroll-behavior: auto !important; } }
  </style>
</head>
<body>
  <header class="topbar">
    <div class="shell topbar-inner">
      <a class="brand" href="https://mynter.xyz/" aria-label="Mynter, ir al sitio principal">
        <span>Mynter</span><span class="brand-divider" aria-hidden="true"></span><span class="brand-product">Rebate monitor</span>
      </a>
      <div class="top-right">
        <a class="top-link" href="https://docs.mynter.xyz/en/rebates" target="_blank" rel="noopener noreferrer">Documentación <span aria-hidden="true">↗</span></a>
        <div class="network"><span class="network-mark" aria-hidden="true">◆</span> Ethereum Mainnet</div>
      </div>
    </div>
  </header>
  <main class="shell">
    <div class="breadcrumb"><span>Herramientas</span><span aria-hidden="true">/</span><span>Rebate monitor</span></div>
    <div class="heading-row">
      <div>
        <div class="eyebrow">Monitoreo onchain / ETH · USDC</div>
        <h1>Rebate monitor<span style="color:var(--accent)">.</span></h1>
        <p class="intro">Supervisa el spread y las condiciones de ejecución del rebate de Mynter, directamente desde Ethereum.</p>
      </div>
      <div class="feed-status"><span class="dot" id="feed-dot" aria-hidden="true"></span><span id="feed-status">Conectando con el RPC</span></div>
    </div>
    <div class="layout">
      <div class="stack">
        <section class="panel" aria-labelledby="market-title">
          <div class="panel-head">
            <div class="panel-title"><span class="section-index">01 /</span><h2 id="market-title" style="font:inherit;margin:0">Spread del mercado</h2></div>
            <span class="tag"><span class="tag-dot" aria-hidden="true"></span> ETH / USDC</span>
          </div>
          <div class="market-body">
            <div class="market-top">
              <div><div class="label">Spread máximo</div><div class="metric-value"><span id="spread">—</span><span class="unit">bps</span></div><div class="metric-note">Mayor spread direccional ajustado</div></div>
              <div class="signal" id="signal"><span class="signal-icon" aria-hidden="true">↗</span><span id="status" role="status">Esperando datos<br>del mercado</span></div>
            </div>
            <div class="threshold">
              <div class="threshold-labels"><span>SPREAD ACTUAL</span><span>UMBRAL DE REFERENCIA</span></div>
              <div class="track" role="progressbar" aria-label="Spread respecto al umbral de 10 puntos básicos" aria-valuemin="0" aria-valuemax="10" aria-valuetext="Esperando datos" id="threshold"><div class="track-fill" id="threshold-fill"></div></div>
              <div class="threshold-bottom"><span>0 BPS</span><span>10 BPS</span></div>
            </div>
            <div class="direction-heading"><h3>Spread por dirección</h3><span>Valores en puntos básicos</span></div>
            <div class="routes">
              <div class="route" id="forward-route"><div class="route-top"><span class="route-label">Forward</span><span class="route-arrow" aria-hidden="true">↗</span></div><div class="route-bottom"><div><span class="route-value" id="forward">—</span> <span class="unit">bps</span></div><span class="route-pair">ETH → USDC</span></div></div>
              <div class="route" id="reverse-route"><div class="route-top"><span class="route-label">Reverse</span><span class="route-arrow" aria-hidden="true">↙</span></div><div class="route-bottom"><div><span class="route-value" id="reverse">—</span> <span class="unit">bps</span></div><span class="route-pair">USDC → ETH</span></div></div>
            </div>
          </div>
        </section>
        <section class="panel" aria-labelledby="snapshot-title">
          <div class="panel-head"><div class="panel-title"><span class="section-index">02 /</span><h2 id="snapshot-title" style="font:inherit;margin:0">Última lectura onchain</h2></div><span class="tag">RPC PROPIO</span></div>
          <div class="snapshot">
            <div class="snapshot-item"><span class="metadata-label">Bloque</span><a id="block" class="metadata-value" target="_blank" rel="noopener noreferrer">—</a></div>
            <div class="snapshot-item"><span class="metadata-label">Hora del bloque</span><span class="metadata-value" id="block-time">—</span></div>
            <div class="snapshot-item"><span class="metadata-label">Dirección seleccionada</span><span class="metadata-value" id="direction">—</span></div>
          </div>
        </section>
        <div class="risk"><span class="risk-icon" aria-hidden="true">ⓘ</span><p><strong>Una señal no es una ganancia.</strong> ${
    readOnly
      ? "Modo solo lectura: no se firman ni envían transacciones."
      : "El ejecutor puede enviar swaps y aprobaciones automáticamente."
  } El spread no incluye gas ni garantiza un rebate; una operación puede resultar en pérdida.</p></div>
      </div>
      <aside class="stack" aria-label="Estado del ejecutor e información">
        <section class="panel" aria-labelledby="executor-title">
          <div class="panel-head"><div class="panel-title"><span class="section-index">03 /</span><h2 id="executor-title" style="font:inherit;margin:0">Ejecutor</h2></div></div>
          <div class="aside-body">
            <div class="executor-heading"><div class="executor-icon" aria-hidden="true">⌁</div><div><div class="executor-name">${
    readOnly ? "Solo lectura" : "Monitor automático"
  }</div><div class="executor-sub">Estado informado por el proceso</div></div></div>
            <div class="status-box" id="executor-box" role="status"><div class="status-label">Estado actual</div><div class="status-text" id="execution">Esperando información del ejecutor.</div><div class="status-code" id="execution-code"></div></div>
            <div class="detail-list">
              <div class="detail-row"><span>Modo de envío</span><span>${
    readOnly ? "Desactivado" : "Flashbots privado"
  }</span></div>
              <div class="detail-row"><span>Tipo de operación</span><span>Exact input</span></div>
              <div class="detail-row"><span>Entrada por intento</span><span>1 unidad base</span></div>
              <div class="detail-row"><span>Actualización</span><span>Cada 10 segundos</span></div>
            </div>
          </div>
        </section>
        <section class="panel">
          <div class="aside-body"><div class="eyebrow">Sobre esta herramienta</div><h2 class="about-title" style="margin-top:13px">Señales, no promesas.</h2><p class="about-copy">El Hook compara precios para identificar posibles rebates. La cotización, el gas y la simulación determinan si el ejecutor puede continuar.</p><a class="about-link" href="https://docs.mynter.xyz/en/rebates" target="_blank" rel="noopener noreferrer">Entender el rebate <span aria-hidden="true">↗</span></a></div>
        </section>
      </aside>
    </div>
  </main>
  <footer><div class="shell footer-inner"><span>Mynter <span aria-hidden="true">/</span> Infraestructura de liquidez onchain</span><div class="footer-links"><a href="https://docs.mynter.xyz/en/rebates" target="_blank" rel="noopener noreferrer">Documentación ↗</a><a href="https://etherscan.io/address/0x52bf1A8075581C2E40854D3ECe7181e1Fb41258B" target="_blank" rel="noopener noreferrer">Hook ↗</a></div></div></footer>
  <script>
    const byId = (id) => document.getElementById(id);
    const messages = {
      BELOW_THRESHOLD: "El spread está por debajo del umbral. El monitor continúa observando.",
      ZERO_OR_INVALID_OUTPUT: "La cotización o la salida mínima es cero. No se envió el swap.",
      NOT_PROFITABLE: "La cotización no cubre los costes estimados. No se envió el swap.",
      MIN_PROFIT_NOT_MET: "El beneficio estimado no alcanza el mínimo configurado.",
      INSUFFICIENT_BALANCE: "Saldo insuficiente para continuar. Revisa la wallet y el gas.",
      GAS_LIMIT_EXCEEDED: "El coste estimado de gas supera el límite configurado.",
      STALE_BLOCK_OR_QUOTE: "La lectura cambió o quedó desactualizada. Se volverá a consultar.",
      SPREAD_CHANGED: "El spread o la dirección cambiaron durante la comprobación.",
      BUNDLE_NOT_INCLUDED: "El bundle no se incluyó. El monitor continúa observando.",
      RELAY_SIMULATION_FAILED: "La simulación privada no se completó correctamente.",
      RELAY_UNAVAILABLE: "El relay privado no está disponible.",
      NONCE_CONFLICT: "Hay un conflicto de nonce. Revisa las transacciones de la wallet."
    };
    function renderExecution(status) {
      const match = status.match(/^Monitor: ([A-Z_]+)(?: \\(([^)]+)\\))?\\.$/);
      byId("execution").textContent = match ? (messages[match[1]] || "El ejecutor informó una condición. Revisa el código de estado.") : status;
      byId("execution-code").textContent = match ? match[1] + (match[2] ? " / " + match[2] : "") : "";
      const box = byId("executor-box");
      box.classList.toggle("is-error", /detenido|incierto|revertida/i.test(status));
      box.classList.toggle("is-active", /Swap confirmado/.test(status));
    }
    async function refresh() {
      try {
        const response = await fetch("/api/opportunity", { cache: "no-store" });
        const data = await response.json();
        if (!response.ok) throw new Error(data.message || "Snapshot no disponible.");
        const snapshot = data.snapshot;
        const spread = BigInt(snapshot.spread);
        byId("spread").textContent = snapshot.spread;
        byId("forward").textContent = snapshot.forward;
        byId("reverse").textContent = snapshot.reverse;
        byId("status").textContent = data.opportunity ? "Umbral alcanzado · señal indicativa" : "Por debajo del umbral";
        byId("signal").classList.toggle("is-qualified", data.opportunity);
        byId("forward-route").classList.toggle("selected", data.direction === "forward");
        byId("reverse-route").classList.toggle("selected", data.direction === "reverse");
        const progress = spread > 10n ? 10 : Number(spread);
        byId("threshold-fill").style.width = (progress * 10) + "%";
        byId("threshold").setAttribute("aria-valuenow", String(progress));
        byId("threshold").setAttribute("aria-valuetext", snapshot.spread + " bps; umbral 10 bps");
        byId("block").textContent = "#" + snapshot.blockNumber + " ↗";
        byId("block").href = "https://etherscan.io/block/" + encodeURIComponent(snapshot.blockNumber);
        byId("block-time").textContent = new Date(snapshot.timestamp).toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
        byId("direction").textContent = data.direction === "forward" ? "Forward · ETH → USDC" : data.direction === "reverse" ? "Reverse · USDC → ETH" : "Sin selección";
        renderExecution(data.execution.status);
        byId("feed-dot").className = "dot is-live";
        byId("feed-status").textContent = "RPC conectado · actualiza cada 10 s";
      } catch (error) {
        byId("status").textContent = "Datos no disponibles";
        byId("signal").classList.remove("is-qualified");
        for (const id of ["spread", "forward", "reverse", "block", "block-time", "direction"]) byId(id).textContent = "—";
        byId("block").removeAttribute("href");
        for (const id of ["forward-route", "reverse-route"]) byId(id).classList.remove("selected");
        byId("threshold-fill").style.width = "0";
        byId("threshold").removeAttribute("aria-valuenow");
        byId("threshold").setAttribute("aria-valuetext", "Datos no disponibles");
        byId("execution").textContent = "Estado del ejecutor no disponible; revisa la consola.";
        byId("execution-code").textContent = "";
        byId("executor-box").classList.remove("is-active");
        byId("executor-box").classList.add("is-error");
        byId("feed-dot").className = "dot is-error";
        byId("feed-status").textContent = error instanceof Error ? error.message : "Error al consultar el RPC.";
      }
    }
    refresh();
    setInterval(refresh, 10_000);
  </script>
</body>
</html>`;
}
