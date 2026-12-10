import { isCategorySupportedForMl } from "./categoryScope";

// Título (coluna B) não pode passar de 60 caracteres — e, depois da
// primeira venda, não pode mais ser editado (ver docs/mercadolivre) —, por
// isso o relatório de pendências bloqueia ANTES de gerar o arquivo, nunca
// depois.
export const ML_TITLE_MAX_LENGTH = 60;

export type MlPendencyCode =
  | "categoria_nao_suportada"
  | "sem_nome"
  | "titulo_muito_longo"
  | "sem_preco"
  | "sem_cor"
  | "sem_pedra"
  | "sem_foto"
  | "foto_nao_publica";

export interface MlPendencyReason {
  code: MlPendencyCode;
  message: string;
}

export interface MlPendencyResult {
  productId: string;
  // Hoje toda pendência bloqueia (nenhuma é "recomendada, mas opcional") —
  // campo explícito mesmo assim, para o relatório/UI nunca precisar inferir
  // isso de "reasons.length > 0" por conta própria.
  blocking: boolean;
  reasons: MlPendencyReason[];
}

export interface MlPendencyProductInput {
  id: string;
  name: string | null;
  price: unknown; // Prisma.Decimal | number | null — só usamos != null e Number()
  color: string | null;
  gemstoneName: string | null;
  category: { name: string } | null;
  images: { url: string }[]; // ordenadas por position; a primeira é a foto principal
}

export interface MlPendencyOverrides {
  // Título efetivo desta exportação, se o admin editou na pré-visualização
  // (ver prompt original "as edições valem para essa exportação") — sem
  // override, usa product.name.
  title?: string | null;
}

function isPublicHttpsUrl(url: string | undefined): boolean {
  if (!url) return false;
  return url.startsWith("https://");
}

export function computeMlPendency(product: MlPendencyProductInput, overrides: MlPendencyOverrides = {}): MlPendencyResult {
  const reasons: MlPendencyReason[] = [];

  const categoryName = product.category?.name ?? null;
  if (!isCategorySupportedForMl(categoryName)) {
    reasons.push({
      code: "categoria_nao_suportada",
      message: categoryName
        ? `Categoria não suportada (${categoryName})`
        : "Categoria não suportada (peça sem categoria)",
    });
  }

  const effectiveTitle = overrides.title !== undefined ? overrides.title : product.name;
  if (!effectiveTitle || !effectiveTitle.trim()) {
    reasons.push({ code: "sem_nome", message: "Sem nome cadastrado (necessário para o título)" });
  } else if (effectiveTitle.trim().length > ML_TITLE_MAX_LENGTH) {
    reasons.push({
      code: "titulo_muito_longo",
      message: `Título com ${effectiveTitle.trim().length} caracteres (máximo ${ML_TITLE_MAX_LENGTH})`,
    });
  }

  if (product.price === null || product.price === undefined) {
    reasons.push({ code: "sem_preco", message: "Sem preço cadastrado" });
  }

  if (!product.color || !product.color.trim()) {
    reasons.push({ code: "sem_cor", message: "Sem cor definida" });
  }

  if (!product.gemstoneName || !product.gemstoneName.trim()) {
    reasons.push({ code: "sem_pedra", message: "Sem nome da pedra definido" });
  }

  const mainPhotoUrl = product.images[0]?.url;
  if (!mainPhotoUrl) {
    reasons.push({ code: "sem_foto", message: "Peça sem foto" });
  } else if (!isPublicHttpsUrl(mainPhotoUrl)) {
    reasons.push({ code: "foto_nao_publica", message: "A foto principal não tem uma URL pública (https)" });
  }

  return { productId: product.id, blocking: reasons.length > 0, reasons };
}

export function computeMlPendencies(
  products: MlPendencyProductInput[],
  overridesByProductId: Record<string, MlPendencyOverrides> = {}
): MlPendencyResult[] {
  return products.map((product) => computeMlPendency(product, overridesByProductId[product.id] ?? {}));
}
