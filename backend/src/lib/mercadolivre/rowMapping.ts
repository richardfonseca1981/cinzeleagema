import type { MlCellValue, MlRowValues } from "./xlsxRowWriter";
import { ML_TITLE_MAX_LENGTH } from "./pendencies";

export const ML_LISTING_TYPES = ["Clássico", "Premium"] as const;
export type MlListingType = (typeof ML_LISTING_TYPES)[number];
export const ML_DEFAULT_LISTING_TYPE: MlListingType = "Clássico";

// Decimal do Prisma chega como objeto com toString() (ou já number/string em
// alguns pontos dos testes) — normaliza para number puro, nunca manda um
// objeto Decimal para o XML.
function toNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const num = Number(value as number | string);
  return Number.isFinite(num) ? num : null;
}

function str(value: string): MlCellValue {
  return { type: "string", value };
}
function num(value: number): MlCellValue {
  return { type: "number", value };
}

export interface MlRowProductInput {
  name: string | null;
  description: string | null;
  sku: string | null;
  price: unknown;
  color: string | null;
  gemstoneName: string | null;
  shape: string | null;
  cutTreatment: string | null;
  weightGrams: unknown;
  realHeightCm: unknown;
  realLengthCm: unknown;
  realWidthCm: unknown;
  images: { url: string }[];
}

export interface MlRowOverrides {
  title?: string | null;
  description?: string | null;
}

// Monta os valores de UMA linha (colunas obrigatórias/constantes + as que o
// produto tiver) — ver backend/docs/mercadolivre e o mapeamento confirmado
// célula a célula contra a fixture de 8 peças aceitas pela ML em
// xlsxGenerator.test.ts. Produtos com pendência bloqueante NUNCA devem
// chegar aqui (ver pendencies.ts) — mesmo assim, campos obrigatórios
// ausentes aqui simplesmente não escrevem a coluna (sem checagem redundante;
// quem chama é responsável por já ter filtrado).
export function buildMlRowValues(
  product: MlRowProductInput,
  listingType: MlListingType,
  overrides: MlRowOverrides = {}
): MlRowValues {
  const values: MlRowValues = {};

  const title = (overrides.title !== undefined ? overrides.title : product.name)?.trim();
  if (title) values.B = str(title.slice(0, ML_TITLE_MAX_LENGTH));

  values.D = str("Novo");
  values.E = str("O produto não tem código cadastrado");

  if (product.color?.trim()) values.F = str(product.color.trim());

  const mainPhotoUrl = product.images[0]?.url;
  if (mainPhotoUrl) values.G = str(mainPhotoUrl);

  if (product.sku?.trim()) values.H = str(product.sku.trim());

  values.I = num(1);

  const price = toNumber(product.price);
  if (price !== null) values.J = num(price);

  values.K = str("Unidade");

  const description = (overrides.description !== undefined ? overrides.description : product.description)?.trim();
  if (description) values.M = str(description);

  values.N = str(listingType);
  values.P = str("Mercado Envios");
  values.Q = str("Por conta do comprador");
  values.R = str("Não aceito");
  values.S = str("Sem garantia");

  if (product.gemstoneName?.trim()) values.V = str(product.gemstoneName.trim());
  values.W = str("Semipreciosa");
  values.X = str("Cinzel e a Gema");
  values.Y = str("Peça única");

  if (product.shape?.trim()) values.Z = str(product.shape.trim());

  const weight = toNumber(product.weightGrams);
  if (weight !== null && weight > 0) {
    values.AA = num(weight);
    values.AB = str("g");
  }

  values.AE = str("7 (escala de Mohs)");

  if (product.cutTreatment?.trim()) values.AG = str(product.cutTreatment.trim());

  const height = toNumber(product.realHeightCm);
  if (height !== null && height > 0) {
    values.AH = num(height);
    values.AI = str("cm");
  }
  const length = toNumber(product.realLengthCm);
  if (length !== null && length > 0) {
    values.AJ = num(length);
    values.AK = str("cm");
  }
  const width = toNumber(product.realWidthCm);
  if (width !== null && width > 0) {
    values.AL = num(width);
    values.AM = str("cm");
  }
  // Sem coluna de diâmetro (AN/AO): o Product não tem um campo de diâmetro
  // hoje (só altura/comprimento/largura) — fora do escopo desta entrega,
  // documentado no relatório do PR.

  return values;
}
