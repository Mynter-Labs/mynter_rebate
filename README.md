# Mynter Rebate Monitor

Monitor y ejecutor automático del rebate ETH/USDC de Mynter, usando tu RPC de
Ethereum Mainnet. No necesita la API de Mynter ni otra API key, salvo la que
requiera tu proveedor RPC.

## Inicio

Necesitas Deno 2 y un RPC de Ethereum Mainnet. Para ejecutar también necesitas
una wallet con ETH para gas y un RPC que permita simulaciones. Las transacciones
se envían mediante el relay privado de Flashbots, sin API key adicional.

1. Clona el proyecto o reutiliza tu copia existente y verifica `deno --version`.
2. Si aún no tienes `.env`, copia `.env.example` a `.env`. Configura `RPC_URL`
   localmente; para solo lectura no necesitas una clave. No compartas la URL si
   contiene credenciales.
3. Inicia el dashboard en **solo lectura**:

   ```sh
   deno task monitor
   ```

4. Abre <http://127.0.0.1:8787>. Detén el proceso con Ctrl+C.

Este modo no carga el ejecutor, no requiere permisos para leer `PRIVATE_KEY` ni
para escribir el bloqueo, y no firma ni envía transacciones. El panel muestra el
spread por dirección y el último bloque consultado; las lecturas se actualizan
cada 10 segundos. Un spread de cero o inferior a 10 bps puede ser normal; no
significa necesariamente que los datos sean incorrectos. Una señal favorable
tampoco garantiza beneficio.

Si el puerto 8787 está ocupado, añade `PORT=8788` en `.env` y abre
<http://127.0.0.1:8788>. El monitor no inicia si el panel no puede abrirse. Ante
un RPC incorrecto o datos no disponibles, comprueba localmente la URL, la red
Ethereum Mainnet y la disponibilidad del proveedor. No publiques la URL ni sus
credenciales.

## Ejecución real

Antes de ejecutar, revisa los límites en `execute.ts`: 50 bps de slippage, 0,001
ETH de gas por intento incluyendo aprobaciones, beneficio neto estimado mínimo
de 1 wei, deadline de 120 segundos y variación máxima de spread de 10 bps. Si
cambió el código, revisa sus valores actuales. Elige una wallet dedicada con
saldo suficiente y configura `PRIVATE_KEY` localmente en `.env` (con prefijo
`0x`). Nunca compartas la clave ni el archivo.

**Solo con autorización explícita**, detén el modo de lectura e inicia:

```sh
deno task start
```

Este comando activa envíos reales automáticos, incluidas aprobaciones limitadas,
sin confirmación individual. Cada intento puede gastar gas, incluso si después
no se envía el swap. Una simulación no garantiza beneficio. Detén el proceso con
Ctrl+C. El programa imprime hashes de transacción, no la clave ni la URL.

## Funcionamiento

El monitor consulta el Hook cada 10 segundos con lecturas en un mismo bloque.
Usa `poolMarketData()` para seleccionar el mayor precio efectivo 0→1 y el menor
precio efectivo 1→0, y compara `hookPriceX96` con
`estimateEquilibriumTarget(true/false)` para obtener el spread. Estos precios
también alimentan la estimación de rentabilidad; la selección no filtra pools
por liquidez activa. Un spread de al menos 10 bps es una señal, no un beneficio.
Se elige la dirección mayor, forward en empate, y se cotiza exactamente 1 wei de
ETH o 1 unidad base de USDC. Si la cotización o el mínimo de salida son cero, no
se envía nada.

La configuración integrada usa 50 bps de slippage máximo, un límite de 0,001 ETH
de gas por intento incluyendo aprobaciones, beneficio neto estimado mayor que
cero, deadline de 120 segundos y variación máxima de spread de 10 bps entre
comprobaciones. Se usa el mínimo de salida para calcular el beneficio. Se
vuelven a leer precios y cotización, y se simula el router antes del envío.
Estos valores son límites locales, no una garantía de ejecución ni de beneficio.

Para USDC se aprueban solo las cantidades que falten: 1 unidad base a Permit2 y
1 unidad base al router con vencimiento de diez minutos. Antes de aprobar, la
rentabilidad estimada debe cubrir el presupuesto máximo de gas. Las aprobaciones
gastan gas incluso si el swap posterior no se realiza; el monitor incluye el gas
de las aprobaciones confirmadas en la evaluación del mismo intento.

El proceso verifica la cadena, las direcciones configuradas y que exista código
en ellas; **esto no verifica la versión ni garantiza la seguridad del Hook**. El
envío utiliza `viem` 2.47.10 y `@uniswap/v4-sdk` 2.5.0 con Universal Router
v2.1.1. Verifica los despliegues antes de usar fondos reales. Cada transacción
se firma localmente, se simula con `eth_callBundle` y se envía con
`eth_sendBundle` al relay `https://relay.flashbots.net`, para el siguiente
bloque. No hay envío de respaldo al mempool público. El relay puede observar la
transacción y no garantiza su inclusión ni su rentabilidad.

El monitor espera dos confirmaciones, muestra el coste de gas y clasifica el
evento Donate. También muestra diferencias de saldo entre bloques, que pueden
incluir otras operaciones; por eso no las presenta como beneficio realizado.

Un bloqueo local evita envíos simultáneos desde el mismo directorio. Si un envío
queda pendiente o incierto, el monitor se detiene y conserva
`.rebate-execution.lock`. Antes de eliminarlo, revisa el nonce y los recibos de
la cuenta. El bloqueo no coordina otras carpetas ni otras máquinas.

No se han verificado envíos reales con una wallet autorizada; prueba primero en
infraestructura de pruebas antes de utilizar fondos en Mainnet.

## Validación

```sh
deno task check
deno task test
deno fmt --check
deno lint
```
