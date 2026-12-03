import assert from "node:assert/strict";
import { test } from "node:test";
import { planIncrementalSearch, type SearchState } from "./search-state.js";
import { nops, runWithWebhooks } from "./test-run-fixture.js";
import type { NopsResponse } from "./nops-con-tracking.js";

function eligibleNextRun(input: NopsResponse, state: SearchState | undefined) {
  assert.ok(state, "la corrida debe guardar el estado");
  const nextRun = Date.parse(state.updated) + 2 * 3600_000;
  return planIncrementalSearch(input, state, nextRun).dueDetalle.map((d) => d.tracking_proveedor);
}

test("un lote mixto registra lo que n8n movió y lo que descartó por tracking", async () => {
  const input = nops("RECIBO", "DESCARTE", "DESCARTE", "ESTATUS", "SIN_RESULTADO");
  const run = await runWithWebhooks({
    read: { body: input },
    // La respuesta de n8n puede venir envuelta en un array.
    writes: [{ body: [{
      detalle_actualizados: 2,
      detalle: [{ tracking_proveedor: "RECIBO" }],
      detalle_pa: [{ tracking_proveedor: "ESTATUS" }],
      descartados: [
        { tp: "DESCARTE", motivo: "tp_multi_cliente" },
        { tp: "ESTATUS", motivo: "receipt_ya_de_otro_cliente" },
      ],
    }] }],
  });
  assert.equal(run.exitCode, 0);
  assert.deepEqual(run.writes, [[
    { tracking_proveedor: "RECIBO", receipt: "R-RECIBO" },
    { tracking_proveedor: "DESCARTE", receipt: "R-DESCARTE" },
    { tracking_proveedor: "ESTATUS", receipt: "R-ESTATUS" },
    { tracking_proveedor: "SIN_RESULTADO", receipt: "R-SIN_RESULTADO" },
  ]]);
  assert.deepEqual(
    run.telemetry.items.map(({ nop, persistido_db }) => [nop, persistido_db]),
    [["N1", true], ["N2", false], ["N3", false], ["N4", true], ["N5", false]],
  );
  assert.deepEqual(eligibleNextRun(input, run.state), []);
});

for (const { label, write, exitCode, expectedQueue } of [
  {
    label: "una respuesta válida sin filas",
    write: { body: {
      detalle_actualizados: 0, grupos_actualizados: 0, detalle: [], detalle_pa: [], descartados: [],
    } },
    exitCode: 0,
    expectedQueue: ["OTRO_TRACKING"],
  },
  {
    label: "un HTTP 503",
    write: { status: 503 },
    exitCode: 1,
    expectedQueue: ["PRE_ALERTA", "OTRO_TRACKING"],
  },
  {
    label: "una respuesta inválida",
    write: { body: { message: "Workflow was started" } },
    exitCode: 1,
    expectedQueue: ["PRE_ALERTA", "OTRO_TRACKING"],
  },
]) {
  test(`cola de la próxima corrida para una pre-alerta ya avanzada tras ${label}`, async () => {
    const input = nops("PRE_ALERTA");
    const run = await runWithWebhooks({ read: { body: input }, writes: [write] });
    assert.deepEqual(run.writes, [[
      { tracking_proveedor: "PRE_ALERTA", receipt: null, pre_alerta: true },
    ]]);
    assert.deepEqual(run.telemetry.items.map((m) => m.persistido_db), [false]);
    assert.deepEqual(eligibleNextRun(nops("PRE_ALERTA", "OTRO_TRACKING"), run.state), expectedQueue);
    assert.equal(run.exitCode, exitCode);
  });
}

for (const { label, write, preview, exitCode } of [
  { label: "HTTP 503", write: { status: 503 }, preview: false, exitCode: 1 },
  { label: "corte de red", write: { disconnect: true }, preview: false, exitCode: 1 },
  {
    label: "preview",
    write: { body: { preview: true, detalle: [{ tracking_proveedor: "PENDIENTE" }] } },
    preview: true,
    exitCode: 0,
  },
]) {
  test(`un recibo pendiente sigue elegible en la próxima corrida tras ${label}`, async () => {
    const input = nops("PENDIENTE");
    const run = await runWithWebhooks({ read: { body: input }, writes: [write], preview });
    assert.equal(run.exitCode, exitCode);
    assert.equal(run.writes.length, 1);
    assert.deepEqual(run.telemetry.items.map((m) => m.persistido_db), [false]);
    assert.deepEqual(eligibleNextRun(input, run.state), ["PENDIENTE"]);
  });
}
