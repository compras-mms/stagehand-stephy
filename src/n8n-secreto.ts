export type ClaseN8n = "escritura" | "lectura" | "avisos";

const clases = {
  escritura: ["N8N_ESCRITURA_SECRET", "X-Mamasan-Escritura-Secret"],
  lectura: ["N8N_LECTURA_SECRET", "X-Mamasan-Lectura-Secret"],
  avisos: ["N8N_AVISO_SECRET", "X-Mamasan-Aviso-Secret"],
} as const;
const avisadas = new Set<ClaseN8n>();

export function headersN8n(clase: ClaseN8n): Record<string, string> {
  const [variable, header] = clases[clase];
  const secreto = process.env[variable]?.trim();
  if (secreto) return { [header]: secreto };
  if (!avisadas.has(clase)) {
    avisadas.add(clase);
    console.warn(`⚠ falta ${variable}: cuando n8n lo exija, esta llamada dará 403`);
  }
  return {};
}

export function pistaN8n(status: number, clase: ClaseN8n): string {
  return status === 401 || status === 403
    ? `; revisa ${clases[clase][0]} en el .env`
    : "";
}
