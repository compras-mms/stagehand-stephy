import assert from "node:assert/strict";
import { test } from "node:test";
import { nops, runWithWebhooks } from "./test-run-fixture.js";

test("un HTTP 403 en la lectura termina en ERROR sin buscar ni guardar", async () => {
  const run = await runWithWebhooks({ read: { status: 403 } });
  assert.equal(run.exitCode, 1, "el proceso debe fallar");
  assert.match(run.mail.asunto, /ERROR/);
  assert.match(run.mail.cuerpo, /Error:\s+.*nops-con-tracking.*HTTP 403/);
  assert.match(run.mail.html, /<b>Error:<\/b> .*nops-con-tracking.*HTTP 403/);
  assert.equal(run.telemetry.corrida.estado, "error");
  assert.equal(run.telemetry.corrida.exit_code, 1);
  assert.equal(run.telemetry.corrida.search_ran, false);
  assert.deepEqual(run.writes, []);
});

test("una cola vacía válida termina en OK", async () => {
  const run = await runWithWebhooks({ read: { body: nops() } });
  assert.equal(run.exitCode, 0);
  assert.match(run.mail.asunto, /OK/);
  assert.equal(run.telemetry.corrida.nops_total, 0);
  assert.equal(run.telemetry.corrida.estado, "ok");
  assert.deepEqual(run.writes, []);
});

test("HTTP 403 y 503 dejan dos lotes sin guardar y la corrida termina en ERROR", async () => {
  const run = await runWithWebhooks({
    read: { body: nops("T1", "T2", "T3") },
    batchSize: 1,
    writes: [
      { status: 403 },
      { status: 503 },
      { body: { detalle_actualizados: 1, grupos_actualizados: 1 } },
    ],
  });
  assert.equal(run.writes.length, 3, "un lote fallido no debe parar el resto");
  assert.equal(run.exitCode, 1, "el proceso debe fallar");
  assert.match(run.mail.asunto, /ERROR/);
  assert.match(run.mail.cuerpo, /Error:\s+.*actualizar-receipts.*2 lote\(s\) sin guardar/);
  assert.match(run.mail.html, /<b>Error:<\/b> .*actualizar-receipts.*2 lote\(s\) sin guardar/);
  assert.equal(run.telemetry.corrida.estado, "error");
  assert.equal(run.telemetry.corrida.exit_code, 1);
  assert.equal(run.telemetry.corrida.persist_failed, true);
  assert.equal(run.telemetry.corrida.detalle_actualizados, 1);
});
