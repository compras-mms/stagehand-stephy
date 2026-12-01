/**
 * Prueba del orden de la cola (caso 2026-12-01, sin navegador):
 * nunca buscados primero, luego lo que lleva más tiempo sin buscarse, la venta
 * más vieja como desempate, y un tracking repetido se busca una sola vez.
 *
 *   npx tsx src/test-cola.ts
 */
import assert from "node:assert/strict";

import { fanOut, planIncrementalSearch, recordResults, type SearchState } from "./search-state.js";

const now = Date.parse("2026-12-01T12:00:00Z");
const iso = (h: number) => new Date(now - h * 3600_000).toISOString();
const st = (lastH: number, nextH: number) => ({
  firstSeen: iso(100),
  lastSearched: iso(lastH),
  attempts: 1,
  nextEligible: iso(nextH),
  lastResult: "no-receipt" as const,
});

const state: SearchState = {
  version: 1,
  updated: iso(0),
  trackings: {
    RECIENTE: st(7, 1), // buscado hace 7 h, vencido
    VIEJO: st(40, 1), // buscado hace 40 h, vencido
    EN_BACKOFF: st(2, -4), // vuelve en 4 h
    YA_NO_VIENE: st(10, 1), // n8n ya no lo trae → se depura
  },
};

// n8n entrega por id_venta DESC, como en producción.
const plan = planIncrementalSearch(
  {
    nops_detalle: [
      { nop: "N1", id_venta: 120000, tracking_proveedor: "NUEVO_ALTO" },
      { nop: "N2", id_venta: 119000, tracking_proveedor: "RECIENTE" },
      { nop: "N3", id_venta: 118000, tracking_proveedor: "EN_BACKOFF" },
      { nop: "N3b", id_venta: 1000, tracking_proveedor: "EN_BACKOFF" }, // repetido en backoff: no cuenta
      { nop: "N4", id_venta: 117000, tracking_proveedor: ["VIEJO"] },
      { nop: "N5", id_venta: 116000, tracking_proveedor: "" },
      { nop: "N6", id_venta: [90000, 95000], tracking_proveedor: "NUEVO_BAJO" },
      { nop: "N7", id_venta: 85000, tracking_proveedor: " NUEVO_ALTO " }, // repetido
    ],
  },
  state,
  now,
);

assert.deepEqual(
  plan.dueDetalle.map((d) => d.nop),
  ["N1", "N6", "N4", "N2", "N5"],
  "orden: nunca buscados (venta vieja primero, contando la del NOP repetido N7), más tiempo sin buscar, sin tracking al final",
);
assert.equal(plan.duplicates, 1);
assert.equal(plan.skipped, 1);
assert.equal(plan.considered, 8);
assert.equal(plan.pruned, 1);
assert.ok(!("YA_NO_VIENE" in state.trackings));

// El NOP repetido recibe su copia del resultado (histórico y telemetría).
const filas = fanOut(
  [{ nop: "N1", id_venta: 120000, tracking_proveedor: "NUEVO_ALTO", receipt: "R1" }],
  plan.sharedBy,
);
assert.deepEqual(
  filas.map((f) => [f.nop, f.id_venta, f.receipt]),
  [["N1", 120000, "R1"], ["N7", 85000, "R1"]],
);

// Un recibo hallado queda en backoff: si el webhook no lo movió, no vuelve al
// frente de la cola como «nunca buscado».
recordResults(state, { encontrados: [{ ...filas[0] }], noEncontrados: [] }, now);
assert.equal(state.trackings.NUEVO_ALTO.lastResult, "receipt");
assert.ok(Date.parse(state.trackings.NUEVO_ALTO.nextEligible) > now);

console.log("✓ test-cola: orden por antigüedad y tracking único");
