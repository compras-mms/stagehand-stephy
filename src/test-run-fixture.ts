// Ejecuta el CLI real en un directorio temporal, con navegador y búsquedas simulados.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cp, mkdtemp, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { NopsResponse } from "./nops-con-tracking.js";
import type { SearchState } from "./search-state.js";
import type { TelemetryPayload } from "./telemetry.js";

const fakeStagehand = `
export function resolveStagehandEnv() { return {}; }
export function makeStagehand() {
  const page = {
    goto: async () => {},
    url: () => "http://localhost/dashboard",
    evaluate: async (expr) => {
      if (expr.includes("burgerOpen")) return JSON.stringify({ open: true, items: ["Search"] });
      if (expr.includes("ion-alert")) return false;
      if (expr.includes("burger-menu")) return "ok";
      throw new Error("Operación inesperada en la página simulada");
    },
  };
  return { init: async () => {}, close: async () => {}, context: { pages: () => [page] } };
}
`;

const fakeSearch = `
export * from "./search-receipts-original.js";
export async function gotoSearchViaMenu() { return true; }
export async function searchAllTrackings(_page, nops, { onBatch }) {
  const encontrados = (nops.nops_detalle ?? []).map(({ nop, id_venta, tracking_proveedor }) => ({
    nop, id_venta, tracking_proveedor,
    ...(tracking_proveedor === "PRE_ALERTA"
      ? { sin_recibo: true, resultado: "pre_alerta" }
      : { receipt: "R-" + tracking_proveedor, resultado: "encontrado" }),
  }));
  const size = Number(process.env.TEST_BATCH_SIZE);
  for (let i = 0; i < encontrados.length; i += size) {
    await onBatch({ encontrados: encontrados.slice(i, i + size), noEncontrados: [] });
  }
  return { encontrados, noEncontrados: [], sessionExpiredCount: 0, guardaD: null };
}
`;

type Reply = { status?: number; body?: unknown; disconnect?: boolean };
type Mail = { asunto: string; cuerpo: string; html: string };

export async function runWithWebhooks(opts: {
  read: Reply;
  writes?: Reply[];
  batchSize?: number;
  preview?: boolean;
}) {
  const dir = await mkdtemp(join(tmpdir(), "stephy-webhooks-"));
  const root = fileURLToPath(new URL("../", import.meta.url));
  const writes: unknown[] = [];
  let mail: Mail | undefined;
  let telemetry: TelemetryPayload | undefined;
  const server = createServer(async (req, res) => {
    switch (req.url) {
      case "/read":
        reply(opts.read);
        break;
      case "/write":
        writes.push(await body());
        reply(opts.writes?.[writes.length - 1] ?? { status: 500 });
        break;
      case "/mail":
        mail = (await body()) as Mail;
        reply({});
        break;
      case "/telemetry":
        telemetry = (await body()) as TelemetryPayload;
        reply({});
        break;
      default:
        res.writeHead(404).end();
    }
    async function body(): Promise<unknown> {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk);
      return JSON.parse(Buffer.concat(chunks).toString());
    }
    function reply({ status = 200, body = {}, disconnect }: Reply) {
      if (disconnect) {
        res.destroy();
        return;
      }
      res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));
    }
  });

  try {
    await cp(join(root, "src"), join(dir, "src"), { recursive: true });
    await cp(join(root, "package.json"), join(dir, "package.json"));
    await symlink(join(root, "node_modules"), join(dir, "node_modules"), "junction");
    await writeFile(join(dir, "src/stagehand.ts"), fakeStagehand);
    await rename(join(dir, "src/search-receipts.ts"), join(dir, "src/search-receipts-original.ts"));
    await writeFile(join(dir, "src/search-receipts.ts"), fakeSearch);
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const url = `http://127.0.0.1:${address.port}`;
    const run = await new Promise<{ exitCode: number; log: string }>((resolve, reject) => {
      execFile(process.execPath, ["--import", "tsx", "src/stephy-login.ts"], {
        cwd: dir,
        timeout: 15_000,
        env: {
          PATH: process.env.PATH,
          SystemRoot: process.env.SystemRoot,
          STEPHY_MANUAL_LOGIN: "1",
          STEPHY_SEARCH: "1",
          STEPHY_PREVIEW: opts.preview ? "1" : "0",
          TEST_BATCH_SIZE: String(opts.batchSize ?? 100),
          NOPS_TRACKING_WEBHOOK_URL: `${url}/read`,
          ACTUALIZAR_RECEIPTS_WEBHOOK_URL: `${url}/write`,
          ENVIAR_LOG_WEBHOOK_URL: `${url}/mail`,
          REGISTRAR_CORRIDA_WEBHOOK_URL: `${url}/telemetry`,
        },
      }, (error, stdout, stderr) => {
        const exitCode = error ? error.code : 0;
        if (typeof exitCode !== "number") {
          reject(error);
          return;
        }
        resolve({ exitCode, log: stdout + stderr });
      });
    });
    assert.ok(mail, run.log);
    assert.ok(telemetry, run.log);
    const state = await readFile(join(dir, "data/search-state.json"), "utf8").then(
      (raw) => JSON.parse(raw) as SearchState,
      (err) => {
        if (err.code !== "ENOENT") throw err;
        return undefined;
      },
    );
    return { ...run, mail, telemetry, writes, state };
  } finally {
    server.close();
    await rm(dir, { recursive: true, force: true });
  }
}

export function nops(...trackings: string[]): NopsResponse {
  return {
    total_nops: trackings.length,
    nops_detalle: trackings.map((tracking_proveedor, i) => ({
      nop: `N${i + 1}`, id_venta: i + 1, tracking_proveedor,
    })),
  };
}
