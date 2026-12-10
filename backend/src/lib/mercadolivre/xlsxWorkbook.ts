import JSZip from "jszip";
import { HttpError } from "../../middleware/errorHandler";

// Nome da aba de dados no modelo oficial do Mercado Livre ("Anunciar em
// massa" > categoria "Pedra Preciosa e Semipreciosa") — ver
// backend/docs/mercadolivre. Validado em todo upload de modelo novo
// (mlTemplate.ts).
export const ML_SHEET_NAME = "Pedra Preciosa e Semipreciosa";

// Primeira linha de dados real (linhas 1-8 são título/cabeçalho/ajuda) e
// última linha com fórmulas pré-construídas no modelo oficial (C/O/AP/AQ só
// existem até a linha 1001) — confirmado inspecionando o XML do modelo e da
// fixture de 8 peças aceitas. Gerar numa linha fora dessa faixa produziria
// um arquivo sem as fórmulas de apoio (LEN do título, resumo de erros).
export const ML_FIRST_DATA_ROW = 9;
export const ML_LAST_DATA_ROW = 1001;
export const ML_MAX_PRODUCTS = ML_LAST_DATA_ROW - ML_FIRST_DATA_ROW + 1;

export interface LoadedWorkbook {
  zip: JSZip;
  sheetPath: string;
  sheetXml: string;
  sharedStringsPath: string;
  sharedStringsXml: string;
  sharedStrings: string[];
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

export function escapeXmlText(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// Resolve o caminho do XML de uma aba pelo NOME (não pela posição física
// sheetN.xml — no modelo oficial a aba de dados é sheet3.xml, não sheet1,
// então nunca assuma a posição) usando workbook.xml + workbook.xml.rels.
export async function resolveSheetPath(zip: JSZip, sheetName: string): Promise<string> {
  const workbookXml = await zip.file("xl/workbook.xml")?.async("string");
  if (!workbookXml) throw new HttpError(400, "Arquivo .xlsx inválido (xl/workbook.xml ausente)");

  const sheetMatch = workbookXml.match(new RegExp(`<sheet[^>]*name="${escapeRegex(sheetName)}"[^>]*r:id="([^"]+)"`));
  // Alguns exportadores colocam r:id antes de name — tenta a ordem inversa também.
  const rId =
    sheetMatch?.[1] ??
    workbookXml.match(new RegExp(`<sheet[^>]*r:id="([^"]+)"[^>]*name="${escapeRegex(sheetName)}"`))?.[1];
  if (!rId) {
    throw new HttpError(400, `Aba "${sheetName}" não encontrada no arquivo enviado`);
  }

  const relsXml = await zip.file("xl/_rels/workbook.xml.rels")?.async("string");
  if (!relsXml) throw new HttpError(400, "Arquivo .xlsx inválido (workbook.xml.rels ausente)");

  const targetMatch = relsXml.match(new RegExp(`<Relationship Id="${rId}"[^>]*Target="([^"]+)"`));
  const target =
    targetMatch?.[1] ?? relsXml.match(new RegExp(`Target="([^"]+)"[^>]*Id="${rId}"`))?.[1];
  if (!target) {
    throw new HttpError(400, "Arquivo .xlsx inválido (relação da aba não encontrada)");
  }

  return `xl/${target.replace(/^\/?xl\//, "")}`;
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function parseSharedStrings(sharedStringsXml: string): string[] {
  const entries = sharedStringsXml.match(/<si>[\s\S]*?<\/si>/g) ?? [];
  return entries.map((entry) => {
    const parts = entry.match(/<t[^>]*>([\s\S]*?)<\/t>/g) ?? [];
    return decodeXmlEntities(parts.map((p) => p.replace(/<t[^>]*>/, "").replace(/<\/t>/, "")).join(""));
  });
}

export async function loadWorkbook(buffer: Buffer, sheetName: string): Promise<LoadedWorkbook> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new HttpError(400, "Não foi possível abrir o arquivo — confira se é um .xlsx válido");
  }

  const sheetPath = await resolveSheetPath(zip, sheetName);
  const sheetFile = zip.file(sheetPath);
  if (!sheetFile) throw new HttpError(400, "Arquivo .xlsx inválido (aba de dados ausente)");
  const sheetXml = await sheetFile.async("string");

  const sharedStringsPath = "xl/sharedStrings.xml";
  const sharedStringsFile = zip.file(sharedStringsPath);
  const sharedStringsXml = sharedStringsFile ? await sharedStringsFile.async("string") : `<?xml version="1.0" encoding="UTF-8"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="0" uniqueCount="0"></sst>`;

  return {
    zip,
    sheetPath,
    sheetXml,
    sharedStringsPath,
    sharedStringsXml,
    sharedStrings: parseSharedStrings(sharedStringsXml),
  };
}
