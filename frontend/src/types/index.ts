// Nível fechado do realce de cor (enhance_color) — mesmo enum validado no
// backend (lib/imageOperations.ts). "medio" sem acento mesmo (consistente
// com o parâmetro aceito pela API, diferente do "médio" acentuado do sharpen).
export type ColorEnhanceLevel = "leve" | "medio" | "forte";

export interface ProductImage {
  id: string;
  url: string;
  key: string;
  position: number;
  // Dimensões da foto exibida; ausentes/null em fotos antigas (proporção desconhecida).
  width?: number | null;
  height?: number | null;
  previousUrl?: string | null;
  previousKey?: string | null;
  colorEnhanced?: boolean;
  colorEnhanceLevel?: ColorEnhanceLevel | null;
}

export interface PhotoTreatmentOperation {
  operation:
    | "resize"
    | "crop"
    | "brightness"
    | "contrast"
    | "sharpen"
    | "rotate"
    | "compress"
    | "convertFormat"
    | "removeBackground"
    | "autoFit"
    | "enhance_color";
  width?: number;
  height?: number;
  aspectRatio?: "1:1" | "4:3" | "9:16";
  value?: number;
  intensity?: "leve" | "médio" | "forte";
  degrees?: 90 | 180 | 270;
  quality?: number;
  format?: "webp" | "jpeg" | "png";
  level?: ColorEnhanceLevel;
}

// Corpo de POST /treatment/preview (e multipart equivalente): texto livre
// (via Claude) OU operações prontas dos atalhos do admin — nunca os dois.
export type TreatmentPreviewRequest = { instruction: string } | { operations: PhotoTreatmentOperation[] };

// "noChange": o tratamento (ex.: "Enquadrar peça" numa foto já enquadrada) não
// alterou a imagem — não há preview, só um aviso em português (notice).
export type PhotoTreatmentNoChange = { unclear: false; noChange: true; operations: PhotoTreatmentOperation[]; notice: string };

export type PhotoTreatmentPreviewReady = {
  unclear: false;
  noChange?: undefined;
  operations: PhotoTreatmentOperation[];
  previewUrl: string;
  previewKey: string;
  notice?: string;
};

export type PhotoTreatmentPreviewResult = { unclear: true; suggestion?: string } | PhotoTreatmentNoChange | PhotoTreatmentPreviewReady;

// Resultado da rota stateless (/api/images/treatment-preview-raw), usada para
// tratar fotos staged (ainda não enviadas ao R2) — a imagem tratada volta
// embutida na resposta em vez de uma URL já hospedada.
export type PhotoTreatmentRawPreviewReady = {
  unclear: false;
  noChange?: undefined;
  operations: PhotoTreatmentOperation[];
  previewDataUrl: string;
  notice?: string;
};

export type PhotoTreatmentRawPreviewResult = { unclear: true; suggestion?: string } | PhotoTreatmentNoChange | PhotoTreatmentRawPreviewReady;

export interface Subcategory {
  id: string;
  name: string;
  slug: string;
  categoryId: string;
}

export interface Category {
  id: string;
  name: string;
  slug: string;
  subcategories: Subcategory[];
}

// Árvore de categorização do admin (GET /api/admin/categories/tree, com
// contagem de peças) — diferente de Category/Subcategory acima, que vêm do
// GET /api/categories público (sem contagem, usado pelo catálogo/menu).
export interface SubcategoryTreeNode {
  id: string;
  name: string;
  slug: string;
  position: number;
  productCount: number;
}

export interface CategoryTreeNode {
  id: string;
  name: string;
  slug: string;
  position: number;
  productCount: number;
  subcategories: SubcategoryTreeNode[];
}

export interface CategoryTree {
  categories: CategoryTreeNode[];
  uncategorized: { productCount: number };
}

// Destino de PATCH /api/admin/products/bulk-category — por peça (ver
// backend/src/lib/bulkCategory.ts), mesmo quando a tela só oferece "mover
// todas as selecionadas para o mesmo lugar" (expandido no cliente antes de
// mandar).
export interface BulkCategoryItem {
  id: string;
  categoryId: string | null;
  subcategoryId: string | null;
}

export interface BulkCategoryResult {
  updated: number;
  skipped: number;
  skippedIds: string[];
  items: BulkCategoryItem[];
}

// GET /api/admin/products/bulk-category/undo-status — estado do botão
// persistente "Desfazer última movimentação" (ver ProductCategorization.tsx).
export interface BulkCategoryUndoStatus {
  available: boolean;
  count: number;
}

export interface Product {
  id: string;
  // Null = peça sem nome ainda (ver CONTEXT.md "campos opcionais"). O site
  // público cai para SKU ou "Peça sem nome" (ver lib/format.ts); o admin
  // mostra "(sem nome)".
  name: string | null;
  slug: string;
  description: string | null;
  // Tradução automática (Claude) — null quando ainda não traduzido ou a
  // tradução falhou; o site público cai para name/description nesse caso.
  nameEn: string | null;
  descriptionEn: string | null;
  // Null = peça sem categoria ainda — aparece só na listagem geral.
  categoryId: string | null;
  subcategoryId: string | null;
  category?: { id: string; name: string; slug: string } | null;
  subcategory?: { id: string; name: string; slug: string; categoryId: string } | null;
  // Null = "Consulte o valor" (nunca entra em carrinho/total). Diferente de
  // "0", que é um preço real.
  price: string | null;
  sku: string | null;
  weightGrams: string;
  sizeCm: string;
  // OBSOLETOS (sem uso no frete) — ver backend prisma/schema.prisma.
  packageLengthCm: string | null;
  packageWidthCm: string | null;
  packageHeightCm: string | null;
  // Medidas reais da peça (feat/frete-caixa-por-peca) — opcionais; só mudam
  // o resultado do frete quando a peça (pedido de 1 item) não cabe na caixa
  // padrão pela regra do cubo de sempre (sizeCm/weightGrams continuam a
  // fonte de verdade de hoje).
  realLengthCm: string | null;
  realWidthCm: string | null;
  realHeightCm: string | null;
  trackStock: boolean;
  stockQty: number | null;
  images: ProductImage[];
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

// Identificação de catálogo por IA (triagem visual a partir das fotos, nunca
// um laudo gemológico) — listas fechadas, mesmas do backend (ver
// backend/src/schemas/product.schema.ts). Nunca vem no Product público (ver
// product.routes.ts); o admin lê/grava por rotas autenticadas separadas.
export type IdentificationConfidence = "ALTA" | "MEDIA" | "BAIXA";
export type IdentificationTreatment = "NATURAL" | "TINGIDA" | "POSSIVEL_TINGIMENTO" | "SEM_INDICIO";

export interface ProductIdentification {
  identificationPt: string | null;
  identificationEn: string | null;
  confidence: IdentificationConfidence | null;
  treatment: IdentificationTreatment | null;
  note: string | null;
}

// Proposta devolvida por POST /identification/generate — ainda não gravada.
export interface IdentificationProposal {
  identificationPt: string;
  identificationEn: string;
  confidence: IdentificationConfidence;
  treatment: IdentificationTreatment;
  note?: string | null;
}

export interface ProductListResponse {
  items: Product[];
  total: number;
  page: number;
  pageSize: number;
}

export interface AdminSession {
  token: string;
  admin: { id: string; username: string; role: string };
}

export interface AdminUserSummary {
  id: string;
  username: string;
  role: string;
  active: boolean;
  createdAt: string;
}

export interface CartItem {
  productId: string;
  // Peça sem preço nunca entra no carrinho (ver lib/format.ts
  // canAddToCart) — então, uma vez aqui, o item sempre tem nome resolvido
  // na hora de exibir (ver lib/format.ts localizeProductName), que cai
  // para o SKU quando a peça não tem nome.
  name: string | null;
  nameEn: string | null;
  sku: string | null;
  unitPrice: number;
  imageUrl: string | null;
  weightGrams: number;
  sizeCm: number;
  quantity: number;
}

export interface CreateOrderResult {
  delivered: boolean;
  // Id do pedido gravado no backend (ver feat/registrar-pedidos); null quando
  // a gravação falhou (nunca bloqueia o fallback do WhatsApp). Ausente em
  // backends antigos — por isso opcional.
  orderId?: string | null;
  // Número sequencial de exibição (feat/order-number, PR 2) — ao lado do
  // orderId (cuid), só para a linha do WhatsApp e o assunto do e-mail ao
  // lojista. null quando a gravação falhou (mesmo caso de orderId); ausente
  // em backends antigos — por isso opcional. orderId (cuid) continua a
  // chave interna; nada aqui afeta rotas públicas/checkout.
  orderNumber?: number | null;
}

// GET /api/shipping/status (admin, somente leitura) — nunca traz valores de
// variáveis, só se estão configuradas. `international` resume a tabela do
// frete internacional (cadastro em /api/admin/shipping).
export interface ShippingStatus {
  domestic: {
    melhorEnvioTokenConfigured: boolean;
    originCepConfigured: boolean;
    sandbox: boolean;
    box: { lengthCm: number; widthCm: number; heightCm: number };
    packagingWeightG: number;
    maxItemSizeCm: number;
    boxFillFactor: number;
    // Caixas extras (feat/frete-caixa-por-peca) — só entram em jogo pra
    // pedido de 1 peça com as 3 medidas reais que não cabe na caixa M acima.
    extraBoxes: { box: { lengthCm: number; widthCm: number; heightCm: number }; packagingWeightG: number }[];
    extraBoxMarginCm: number;
  };
  international: { zones: number; activeZones: number; activeCountries: number };
}

// Frete internacional por tabela (admin): /api/admin/shipping.
export interface AdminShippingRate {
  id: string;
  zoneId: string;
  serviceName: string;
  maxWeightG: number;
  priceBRL: number;
  deliveryDaysMin: number | null;
  deliveryDaysMax: number | null;
  active: boolean;
}

export interface AdminShippingZone {
  id: string;
  name: string;
  countries: string[];
  active: boolean;
  position: number;
  rates: AdminShippingRate[];
}

export interface AdminShippingSimulation {
  weightGrams: number;
  result: import("../lib/shipping/types").ShippingQuoteResult;
}

// Catálogo em PDF (Etapa B) — geração assíncrona em segundo plano (ver
// backend/src/lib/catalog/catalogJobs.ts); o admin consulta o status por
// polling até "done"/"error".
export type CatalogLanguage = "pt" | "en";
export type CatalogQuality = "standard" | "light";
// "contain": foto inteira visível, pode deixar faixas laterais ou no
// topo/base. "cover": preenche a área toda, cortando o excedente da foto.
// "trim" (default): recorta o fundo vazio do topo/base antes de aplicar
// "contain" — reduz as faixas sem nunca cortar a peça.
export type CatalogPhotoFit = "contain" | "cover" | "trim";
export type CatalogJobStatusKind = "queued" | "running" | "done" | "error";

export interface CatalogJobRequest {
  productIds?: string[];
  language: CatalogLanguage;
  showPrice: boolean;
  showRef: boolean;
  includeCategoryDividers?: boolean;
  includeContactPage: boolean;
  quality: CatalogQuality;
  photoFit: CatalogPhotoFit;
}

export interface CatalogSkippedItem {
  id: string;
  reason: string;
}

export interface CatalogWarningItem {
  id: string;
  ref: string | null;
  title: string;
  reason: string;
}

// Peça sem descrição e/ou peso e/ou tamanho (ver backend
// generateCatalogPdf.ts CatalogMissingDataEntry) — para o admin completar o
// cadastro; mesmos dados também viram backend/tmp/catalogo-faltando-dados.csv
// no servidor que gerou o catálogo.
export interface CatalogMissingDataItem {
  id: string;
  ref: string | null;
  title: string;
  missingDescription: boolean;
  missingWeight: boolean;
  missingSize: boolean;
}

export interface CatalogJobStatusResponse {
  id: string;
  status: CatalogJobStatusKind;
  progress: { done: number; total: number };
  pageCount: number | null;
  sizeBytes: number | null;
  skipped: CatalogSkippedItem[];
  warnings: CatalogWarningItem[];
  missingData: CatalogMissingDataItem[];
  rate: number | null;
  // Mesma origem/qualidade da cotação do site público (ver lib/exchangeRateQuality.ts).
  rateSource: import("../lib/exchangeRateQuality").RateSource | null;
  rateUpdatedAt: string | null;
  error: string | null;
}

export interface CatalogOptionsCategory {
  id: string;
  name: string;
  count: number;
}

// Exportação para o Mercado Livre (feat/exportar-mercado-livre) — sem
// publicação automática, sem API: o admin gera e baixa a planilha
// "Anunciar em massa" e sobe ela mesmo no Mercado Livre.
export type MlCutTreatment = "Lapidado" | "Em bruto";

export interface MlPendencyReason {
  code: string;
  message: string;
}

// POST /api/admin/mercadolivre/preview — uma linha por peça selecionada,
// com tudo que a grade de pré-visualização do admin precisa (nunca inclui
// peça não encontrada; essas só aparecem em "skipped" na geração).
export interface MlPreviewItem {
  productId: string;
  name: string | null;
  thumbnailUrl: string | null;
  price: string | null;
  color: string | null;
  gemstoneName: string | null;
  shape: string | null;
  cutTreatment: MlCutTreatment | null;
  blocking: boolean;
  reasons: MlPendencyReason[];
}

// POST /api/admin/mercadolivre/suggestions — sugestão por IA (texto, nunca
// foto) a confirmar/editar antes de gravar; qualquer campo pode vir null
// (sem sugestão possível, ex.: IA indisponível ou sem indício suficiente).
export interface MlFieldSuggestion {
  color: string | null;
  gemstoneName: string | null;
  shape: string | null;
  cutTreatment: MlCutTreatment | null;
}

export interface MlTemplateStatus {
  id: string;
  uploadedAt: string;
  usedAt: string | null;
  sheetName: string;
}

export interface MlGenerateSkippedItem {
  productId: string;
  reasons: MlPendencyReason[];
}

export interface MlGenerateResult {
  batchId: string;
  includedProductIds: string[];
  skipped: MlGenerateSkippedItem[];
}

// GET /api/admin/mercadolivre/pause-alerts — peças já exportadas e vendidas
// no site (Pix aprovado ou desativação manual), ainda sem confirmação de
// que o anúncio no Mercado Livre foi pausado.
export interface MlPauseAlertItem {
  id: string;
  name: string | null;
  sku: string | null;
  mlExportedAt: string;
  mlPauseAlertAt: string;
}

// Mesmos 8 valores do enum OrderStatus (ver backend prisma/schema.prisma).
export type OrderStatus =
  | "criado"
  | "aguardando_pagamento"
  | "pago"
  | "enviado"
  | "entregue"
  | "expirado"
  | "cancelado"
  | "reembolsado";

// GET /api/admin/orders (feat/admin-pedidos-lista, PR 1) — lista somente
// leitura, por isso só os campos necessários para a tabela: nunca endereço,
// e-mail ou o documento sem máscara (isso só existirá no detalhe, PR 2).
export interface AdminOrderListItem {
  id: string;
  // Número sequencial de exibição (feat/order-number, começa em 1001) —
  // `id` (cuid acima) continua a chave técnica de toda URL/rota; este campo
  // é só para o Felipe identificar o pedido sem copiar um cuid gigante.
  orderNumber: number;
  createdAt: string;
  customerName: string;
  customerPhone: string;
  channel: string;
  status: OrderStatus;
  documentMasked: string | null;
  total: number;
  requiresManualReview: boolean;
  manualReviewReason: string | null;
}

export interface AdminOrderListResponse {
  items: AdminOrderListItem[];
  total: number;
  page: number;
  pageSize: number;
}

// GET /api/admin/orders/:id (feat/admin-pedidos-detalhe, PR 2) — ao
// contrário da lista, aqui SIM vem tudo sem máscara (e-mail, documento,
// endereço). Pedido antigo do WhatsApp: todos os campos abaixo além de
// id/createdAt/updatedAt/customerName/customerPhone/channel/status/
// totalEstimate/items/requiresManualReview vêm null.
export interface AdminOrderDetailItem {
  productId: string | null;
  name: string | null;
  quantity: number | null;
  unitPrice: number | null;
}

export interface AdminOrderPayment {
  id: string;
  provider: string;
  method: string;
  status: string;
  amount: number;
  createdAt: string;
  paidAt: string | null;
  expiresAt: string | null;
}

export interface AdminOrderDetail {
  id: string;
  // Ver AdminOrderListItem.orderNumber acima — mesmo campo, mesma regra.
  orderNumber: number;
  createdAt: string;
  updatedAt: string;
  customerName: string;
  customerPhone: string;
  channel: string;
  status: OrderStatus;
  email: string | null;
  document: string | null;
  postalCode: string | null;
  street: string | null;
  addressNumber: string | null;
  complement: string | null;
  neighborhood: string | null;
  city: string | null;
  state: string | null;
  country: string;
  items: AdminOrderDetailItem[];
  shippingInsurance: { included: boolean; valueBRL: number | null } | null;
  totalEstimate: number;
  itemsTotal: number | null;
  shippingCost: number | null;
  insuranceCost: number | null;
  shippingService: string | null;
  shippingDeadlineDays: number | null;
  totalAmount: number | null;
  trackingCode: string | null;
  shippedAt: string | null;
  deliveredAt: string | null;
  internalNotes: string | null;
  requiresManualReview: boolean;
  manualReviewReason: string | null;
  payments: AdminOrderPayment[];
}
