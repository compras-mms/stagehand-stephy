import assert from "node:assert/strict";
import { mock } from "node:test";
import type { TelemetryPayload } from "./telemetry.js";

process.env.N8N_LECTURA_SECRET = "credencial-ficticia-lectura";
process.env.N8N_ESCRITURA_SECRET = "credencial-ficticia-escritura";
process.env.N8N_AVISO_SECRET = "credencial-ficticia-aviso";
process.env.STEPHY_EMAIL = "1";
process.env.STEPHY_TELEMETRY = "1";
process.env.NOPS_TRACKING_WEBHOOK_URL = "https://n8n.invalid/webhook/nops-con-tracking";
process.env.ACTUALIZAR_RECEIPTS_WEBHOOK_URL = "https://n8n.invalid/webhook/actualizar-receipts";
process.env.REGISTRAR_CORRIDA_WEBHOOK_URL = "https://n8n.invalid/webhook/registrar-corrida-stephy";
process.env.ENVIAR_LOG_WEBHOOK_URL = "https://n8n.invalid/webhook/enviar-log-stephy";

const fetchMock = mock.method(globalThis, "fetch", async () => new Response(null, { status: 403 }));
try {
  const { runNopsConTracking, persistMatches } = await import("./nops-con-tracking.js");
  const { postRunTelemetry } = await import("./telemetry.js");
  const { sendRunLog } = await import("./email-log.js");

  await runNopsConTracking();
  await persistMatches([{ nop: "prueba", id_venta: null, tracking_proveedor: "prueba", receipt: "prueba" }]);
  await postRunTelemetry({ corrida: { corrida_id: "prueba" }, items: [] } as unknown as TelemetryPayload);
  await sendRunLog("Prueba", "Prueba");

  const requests = fetchMock.mock.calls.map(({ arguments: [url, options] }) => [
    new URL(String(url)).pathname,
    options?.headers,
  ]);
  assert.deepEqual(requests, [
    ["/webhook/nops-con-tracking", {
      "Content-Type": "application/json", "X-Mamasan-Lectura-Secret": "credencial-ficticia-lectura",
    }],
    ["/webhook/actualizar-receipts", {
      "Content-Type": "application/json", "X-Mamasan-Escritura-Secret": "credencial-ficticia-escritura",
    }],
    ["/webhook/registrar-corrida-stephy", {
      "Content-Type": "application/json", "X-Mamasan-Escritura-Secret": "credencial-ficticia-escritura",
    }],
    ["/webhook/enviar-log-stephy", {
      "Content-Type": "application/json", "X-Mamasan-Aviso-Secret": "credencial-ficticia-aviso",
    }],
  ]);
  console.log("Las cuatro llamadas envían el header de su clase.");
} finally {
  fetchMock.mock.restore();
}
