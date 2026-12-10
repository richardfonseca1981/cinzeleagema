import { HttpError } from "../../middleware/errorHandler";
import { ML_FIRST_DATA_ROW, ML_MAX_PRODUCTS, ML_SHEET_NAME, loadWorkbook } from "./xlsxWorkbook";
import { writeProductRows, type ProductRowInput } from "./xlsxRowWriter";
import { buildMlRowValues, type MlListingType, type MlRowOverrides, type MlRowProductInput } from "./rowMapping";

export interface GenerateMlWorkbookItem {
  product: MlRowProductInput;
  overrides?: MlRowOverrides;
}

export interface GenerateMlWorkbookParams {
  templateBuffer: Buffer;
  // null = modelo nunca usado; qualquer outra data = já usado numa geração
  // anterior (ver docs/mercadolivre — a ML rejeita reenviar o mesmo modelo).
  templateUsedAt: Date | null;
  force: boolean;
  items: GenerateMlWorkbookItem[];
  listingType: MlListingType;
}

export const ML_TEMPLATE_ALREADY_USED_MESSAGE =
  'O Mercado Livre não aceita o mesmo modelo duas vezes ("planilha já utilizada"). Baixe um modelo novo no Mercado Livre e suba-o de novo antes de gerar, ou confirme que quer forçar o reenvio.';

export async function generateMlWorkbook(params: GenerateMlWorkbookParams): Promise<Buffer> {
  if (params.templateUsedAt && !params.force) {
    throw new HttpError(409, ML_TEMPLATE_ALREADY_USED_MESSAGE);
  }
  if (params.items.length === 0) {
    throw new HttpError(400, "Nenhuma peça para gerar — todas ficaram de fora por pendência, ou nenhuma foi selecionada.");
  }
  if (params.items.length > ML_MAX_PRODUCTS) {
    throw new HttpError(400, `Máximo de ${ML_MAX_PRODUCTS} peças por geração (limite de linhas prontas do modelo).`);
  }

  const workbook = await loadWorkbook(params.templateBuffer, ML_SHEET_NAME);

  const rows: ProductRowInput[] = params.items.map((item, index) => ({
    rowNumber: ML_FIRST_DATA_ROW + index,
    values: buildMlRowValues(item.product, params.listingType, item.overrides),
  }));

  const { sheetXml, sharedStringsXml } = writeProductRows(
    workbook.sheetXml,
    workbook.sharedStringsXml,
    workbook.sharedStrings.length,
    rows
  );

  workbook.zip.file(workbook.sheetPath, sheetXml);
  workbook.zip.file(workbook.sharedStringsPath, sharedStringsXml);

  return workbook.zip.generateAsync({ type: "nodebuffer" });
}
