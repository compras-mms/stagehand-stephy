export type N8nClass = "escritura" | "lectura" | "avisos";

const classes = {
  escritura: ["N8N_ESCRITURA_SECRET", "X-Mamasan-Escritura-Secret"],
  lectura: ["N8N_LECTURA_SECRET", "X-Mamasan-Lectura-Secret"],
  avisos: ["N8N_AVISO_SECRET", "X-Mamasan-Aviso-Secret"],
} as const;
const warned = new Set<N8nClass>();

export function n8nHeaders(kind: N8nClass): Record<string, string> {
  const [envName, header] = classes[kind];
  const secret = process.env[envName]?.trim();
  if (secret) return { [header]: secret };
  if (!warned.has(kind)) {
    warned.add(kind);
    console.warn(`⚠ falta ${envName}: cuando n8n lo exija, esta llamada dará 403`);
  }
  return {};
}

export function n8nAuthHint(status: number, kind: N8nClass): string {
  return status === 401 || status === 403
    ? `; revisa ${classes[kind][0]} en el .env`
    : "";
}
