import { randomUUID } from "crypto";
import { prisma } from "../prisma";
import { HttpError } from "../../middleware/errorHandler";
import { getObject, isR2Configured, putObject } from "../r2";
import { loadWorkbook, ML_SHEET_NAME } from "./xlsxWorkbook";

export const ML_TEMPLATE_MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25MB — o modelo oficial tem ~6MB; folga generosa.

// Prefixo esperado na linha 3 (cabeçalho) de cada coluna que o gerador usa —
// prefixo, não o texto completo: a ML costuma colocar texto de ajuda longo
// depois do cabeçalho na mesma célula, e pode alterar esse texto de apoio
// entre uma versão do modelo e outra sem mudar o significado da coluna.
// Extraído do modelo oficial (ver backend/docs/mercadolivre) — se a ML
// renomear uma destas colunas de verdade, a validação deve falhar ANTES de
// qualquer peça ser exportada.
export const EXPECTED_HEADER_PREFIXES: Record<string, string> = {
  B: "Título",
  D: "Condição",
  E: "Código universal de produto",
  F: "Varia por: Nome comercial da cor",
  G: "Fotos",
  H: "SKU",
  I: "Estoque",
  J: "Preço",
  K: "Formato de venda",
  M: "Descrição",
  N: "Tipo de anúncio",
  P: "Forma de envio",
  Q: "Custo de envio",
  R: "Retirar pessoalmente",
  S: "Tipo de garantia",
  V: "Nombre da pedra",
  W: "Classificação da pedra",
  X: "Marca",
  Y: "Modelo",
  Z: "Forma da pedra",
  AA: "Peso",
  AB: "Unidade de Peso",
  AE: "Dureza",
  AG: "Tratamento da pedra",
  AH: "Altura",
  AI: "Unidade de Altura",
  AJ: "Comprimento",
  AK: "Unidade de Comprimento",
  AL: "Largura",
  AM: "Unidade de Largura",
};

export interface MlTemplateStatus {
  id: string;
  uploadedAt: Date;
  usedAt: Date | null;
  sheetName: string;
}

// Lê a linha 3 (cabeçalhos) da aba de dados e confere, coluna a coluna, que
// o texto começa com o esperado — não exige igualdade total (ver comentário
// em EXPECTED_HEADER_PREFIXES).
function extractHeaderCell(sheetXml: string, col: string): string | null {
  const match = sheetXml.match(new RegExp(`<c r="${col}3"[^>]*t="s"[^>]*><v>(\\d+)</v></c>`));
  return match ? match[1] : null;
}

export async function validateTemplateBuffer(buffer: Buffer): Promise<void> {
  const workbook = await loadWorkbook(buffer, ML_SHEET_NAME);

  if (!workbook.sheetXml.includes(`<row r="9"`)) {
    throw new HttpError(400, "Modelo do Mercado Livre não reconhecido (linha 9 — primeira linha de dados — ausente).");
  }

  const problems: string[] = [];
  for (const [col, expectedPrefix] of Object.entries(EXPECTED_HEADER_PREFIXES)) {
    const sharedIndex = extractHeaderCell(workbook.sheetXml, col);
    const text = sharedIndex !== null ? workbook.sharedStrings[Number(sharedIndex)] : null;
    if (!text || !text.startsWith(expectedPrefix)) {
      problems.push(`coluna ${col} (esperado algo como "${expectedPrefix}")`);
    }
  }

  if (problems.length > 0) {
    throw new HttpError(
      400,
      `Modelo do Mercado Livre não reconhecido — cabeçalhos diferentes do esperado: ${problems.join(", ")}. Baixe o modelo mais recente direto do Mercado Livre e tente de novo.`
    );
  }
}

export async function uploadMlTemplate(buffer: Buffer): Promise<MlTemplateStatus> {
  if (buffer.byteLength > ML_TEMPLATE_MAX_UPLOAD_BYTES) {
    throw new HttpError(413, "Arquivo muito grande para ser o modelo do Mercado Livre.");
  }
  if (!isR2Configured()) {
    throw new HttpError(503, "Upload de modelo não configurado (variáveis R2 ausentes)");
  }

  await validateTemplateBuffer(buffer);

  const key = `mercadolivre/templates/${randomUUID()}.xlsx`;
  await putObject(key, buffer, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");

  const record = await prisma.mlTemplate.create({
    data: { r2Key: key, sheetName: ML_SHEET_NAME },
  });

  return { id: record.id, uploadedAt: record.uploadedAt, usedAt: record.usedAt, sheetName: record.sheetName };
}

// "O modelo atual" é sempre o de uploadedAt mais recente — sem campo
// isActive redundante (ver comentário no schema).
export async function getCurrentMlTemplate() {
  return prisma.mlTemplate.findFirst({ orderBy: { uploadedAt: "desc" } });
}

export async function getCurrentMlTemplateStatus(): Promise<MlTemplateStatus | null> {
  const template = await getCurrentMlTemplate();
  if (!template) return null;
  return { id: template.id, uploadedAt: template.uploadedAt, usedAt: template.usedAt, sheetName: template.sheetName };
}

export async function getMlTemplateBuffer(r2Key: string): Promise<Buffer> {
  if (!isR2Configured()) {
    throw new HttpError(503, "Leitura do modelo não configurada (variáveis R2 ausentes)");
  }
  return getObject(r2Key);
}

export async function markMlTemplateUsed(id: string): Promise<void> {
  await prisma.mlTemplate.update({ where: { id }, data: { usedAt: new Date() } });
}
