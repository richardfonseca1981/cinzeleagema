import { clearSession, getSession } from "./auth";
import type {
  AdminSession,
  AdminShippingRate,
  AdminShippingSimulation,
  AdminOrderDetail,
  AdminOrderListResponse,
  AdminShippingZone,
  AdminUserSummary,
  BulkCategoryItem,
  BulkCategoryResult,
  BulkCategoryUndoStatus,
  Category,
  CategoryTree,
  CategoryTreeNode,
  SubcategoryTreeNode,
  CatalogJobRequest,
  CatalogJobStatusResponse,
  CatalogOptionsCategory,
  ColorEnhanceLevel,
  CreateOrderResult,
  IdentificationProposal,
  MlCutTreatment,
  MlFieldSuggestion,
  MlGenerateResult,
  MlPauseAlertItem,
  MlPreviewItem,
  MlTemplateStatus,
  OrderStatus,
  PhotoTreatmentPreviewResult,
  PhotoTreatmentRawPreviewResult,
  Product,
  ProductIdentification,
  ProductImage,
  ProductListResponse,
  ShippingStatus,
  TreatmentPreviewRequest,
} from "../types";
import type { PostalCodeLookup, ShippingQuoteRequest, ShippingQuoteResult } from "./shipping/types";
import type { ShippingQuoteSnapshot } from "./shipping/summary";
import type { NewEntry } from "./imageStaging";
import { rawFormFields } from "./treatmentRequest";
import type { CheckoutRequest, CheckoutResult, CheckoutStatusResult } from "./payments/types";

const API_URL = import.meta.env.VITE_API_URL;

class ApiError extends Error {
  status: number;
  details?: unknown;
  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const session = getSession();

  const res = await fetch(`${API_URL}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(session ? { Authorization: `Bearer ${session.token}` } : {}),
      ...options.headers,
    },
  });

  if (res.status === 401) {
    clearSession();
    window.location.href = "/admin";
    throw new ApiError(401, "Sessão expirada");
  }

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new ApiError(res.status, body.error ?? "Erro na requisição", body.details);
  }

  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

export const api = {
  login: (username: string, password: string) =>
    request<AdminSession>("/api/auth/login", { method: "POST", body: JSON.stringify({ username, password }) }),

  listAdminUsers: () => request<AdminUserSummary[]>("/api/admin-users"),
  createAdminUser: (data: { username: string; password: string }) =>
    request<AdminUserSummary>("/api/admin-users", { method: "POST", body: JSON.stringify(data) }),
  deactivateAdminUser: (id: string) =>
    request<AdminUserSummary>(`/api/admin-users/${id}/deactivate`, { method: "PATCH" }),

  listCategories: () => request<Category[]>("/api/categories"),

  // `source` é novo (live | stale | fallback); pode faltar num backend antigo.
  getExchangeRate: () => request<{ rate: number; updatedAt: string; source?: string }>("/api/exchange-rate"),

  getShippingStatus: () => request<ShippingStatus>("/api/shipping/status"),
  // Frete do comprador (rotas públicas). O endpoint de cotação tem limite de
  // 20 requisições/min por IP: 429 é tratado na interface.
  getShippingQuote: (body: ShippingQuoteRequest, signal?: AbortSignal) =>
    request<ShippingQuoteResult>("/api/shipping/quote", { method: "POST", body: JSON.stringify(body), signal }),
  lookupPostalCode: (code: string, signal?: AbortSignal) =>
    request<PostalCodeLookup>(`/api/shipping/postal-code/${code}`, { signal }),

  // Frete internacional por tabela (admin)
  listShippingZones: () => request<AdminShippingZone[]>("/api/admin/shipping/zones"),
  createShippingZone: (data: { name: string; countries: string[]; active: boolean }) =>
    request<AdminShippingZone>("/api/admin/shipping/zones", { method: "POST", body: JSON.stringify(data) }),
  updateShippingZone: (id: string, data: { name?: string; countries?: string[]; active?: boolean }) =>
    request<AdminShippingZone>(`/api/admin/shipping/zones/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
  deleteShippingZone: (id: string) => request<void>(`/api/admin/shipping/zones/${id}`, { method: "DELETE" }),
  createShippingRate: (zoneId: string, data: Record<string, unknown>) =>
    request<AdminShippingRate>(`/api/admin/shipping/zones/${zoneId}/rates`, { method: "POST", body: JSON.stringify(data) }),
  updateShippingRate: (zoneId: string, rateId: string, data: Record<string, unknown>) =>
    request<AdminShippingRate>(`/api/admin/shipping/zones/${zoneId}/rates/${rateId}`, { method: "PATCH", body: JSON.stringify(data) }),
  deleteShippingRate: (zoneId: string, rateId: string) =>
    request<void>(`/api/admin/shipping/zones/${zoneId}/rates/${rateId}`, { method: "DELETE" }),
  simulateShipping: (data: { country: string; weightGrams: number }) =>
    request<AdminShippingSimulation>("/api/admin/shipping/simulate", { method: "POST", body: JSON.stringify(data) }),

  listProducts: (
    params: {
      active?: boolean;
      categoryId?: string;
      subcategoryId?: string;
      uncategorized?: boolean;
      q?: string;
      page?: number;
      pageSize?: number;
      sort?: string;
    } = {}
  ) => {
    const query = new URLSearchParams();
    if (params.q) query.set("q", params.q);
    if (params.active !== undefined) query.set("active", String(params.active));
    if (params.uncategorized) query.set("uncategorized", "true");
    else {
      if (params.categoryId) query.set("categoryId", params.categoryId);
      if (params.subcategoryId) query.set("subcategoryId", params.subcategoryId);
    }
    if (params.page !== undefined) query.set("page", String(params.page));
    if (params.pageSize !== undefined) query.set("pageSize", String(params.pageSize));
    // "default" é o valor padrão do backend — não precisa ir na querystring.
    if (params.sort && params.sort !== "default") query.set("sort", params.sort);
    return request<ProductListResponse>(`/api/products?${query.toString()}`);
  },
  // Admin: quantas peças já têm a capa em 9:16.
  getPhotoStats: () => request<{ total: number; portrait: number }>("/api/products/photo-stats"),
  getProduct: (id: string) => request<Product>(`/api/products/${id}`),
  // Rota pública usada por /catalogo/:slugComId — acha a peça pelo sufixo do
  // id (ver backend lib/publicSlug.ts), funciona tanto com o slug novo
  // quanto com a URL antiga (cuid puro). `canonicalSlug` é o slug ATUAL
  // (derivado do nome de agora) — ProductDetail redireciona quando o
  // parâmetro da URL não bate com ele (peça renomeada ou link antigo).
  // `available`: mesma regra de elegibilidade do sitemap (ver
  // backend/src/lib/sitemapEligibility.ts) — peça vendida/inativa/sem
  // estoque/placeholder. ProductDetail usa para `noindex` e para decidir se
  // monta o Product JSON-LD (ver lib/jsonLd.ts).
  getProductBySlug: (slugComId: string) =>
    request<{ product: Product; canonicalSlug: string; available: boolean }>(`/api/products/by-slug/${slugComId}`),

  createOrder: (data: {
    customerName: string;
    customerPhone: string;
    items: { productId: string; name: string; quantity: number; unitPrice: number }[];
    totalEstimate: number;
    // Seguro opcional (feat/seguro-opcional) — null quando não se aplica.
    shippingInsurance?: { included: boolean; valueBRL: number | null } | null;
    // Snapshot do frete nacional visto no carrinho (fix/pedido-whatsapp-
    // frete-snapshot) — null sem frete definitivo nacional (ver
    // shippingQuoteSnapshot em lib/shipping/summary.ts).
    shippingQuote?: ShippingQuoteSnapshot | null;
  }) => request<CreateOrderResult>("/api/orders", { method: "POST", body: JSON.stringify(data) }),

  // Checkout com pagamento (Pix, provedor fake) — feat/pagamento-checkout-api
  // (backend) / feat/pagamento-checkout-frontend. Atrás de VITE_PAYMENTS_ENABLED
  // no frontend E de PAYMENTS_ENABLED no backend; ver lib/payments/flags.ts.
  createCheckout: (data: CheckoutRequest) => request<CheckoutResult>("/api/checkout", { method: "POST", body: JSON.stringify(data) }),
  // orderId aqui é o publicToken (nunca o id interno do Order) — ver
  // lib/payments/session.ts.
  getCheckoutStatus: (orderId: string) => request<CheckoutStatusResult>(`/api/checkout/${orderId}/status`),

  // Admin: lista de pedidos (feat/admin-pedidos-lista, PR 1) — somente
  // leitura, nunca endereço/e-mail/documento sem máscara (ver
  // orderAdmin.routes.ts). O detalhe completo é um PR futuro.
  listOrders: (
    params: {
      status?: OrderStatus;
      channel?: string;
      orderNumber?: number;
      requiresManualReview?: boolean;
      page?: number;
      pageSize?: number;
    } = {}
  ) => {
    const query = new URLSearchParams();
    if (params.status) query.set("status", params.status);
    if (params.channel) query.set("channel", params.channel);
    // Busca por número de exibição (feat/order-number) — combinável com
    // status/channel, mesmo padrão dos outros filtros desta lista.
    if (params.orderNumber !== undefined) query.set("orderNumber", String(params.orderNumber));
    // Filtro "Revisão manual" (feat/pix-prontidao-aviso-analytics) — só manda
    // o parâmetro quando marcado (nunca "false": listOrdersQuerySchema usa
    // z.coerce.boolean(), que coerce QUALQUER string não vazia para true).
    if (params.requiresManualReview) query.set("requiresManualReview", "true");
    if (params.page !== undefined) query.set("page", String(params.page));
    if (params.pageSize !== undefined) query.set("pageSize", String(params.pageSize));
    return request<AdminOrderListResponse>(`/api/admin/orders?${query.toString()}`);
  },
  // Contador do menu: pedidos pagos que ainda não foram marcados como
  // enviados (ver GET /api/admin/orders/pending-shipment-count).
  getPendingShipmentCount: () => request<{ count: number }>("/api/admin/orders/pending-shipment-count"),
  // Detalhe completo (feat/admin-pedidos-detalhe, PR 2) — e-mail/documento/
  // endereço sem máscara, só nesta tela.
  getOrder: (id: string) => request<AdminOrderDetail>(`/api/admin/orders/${id}`),
  markOrderShipped: (id: string, trackingCode: string) =>
    request<{ id: string; status: OrderStatus; trackingCode: string | null; shippedAt: string | null }>(
      `/api/admin/orders/${id}/ship`,
      { method: "PATCH", body: JSON.stringify({ trackingCode }) }
    ),
  updateOrderNotes: (id: string, internalNotes: string) =>
    request<{ id: string; internalNotes: string | null }>(`/api/admin/orders/${id}/notes`, {
      method: "PATCH",
      body: JSON.stringify({ internalNotes }),
    }),

  createProduct: (data: Record<string, unknown>) =>
    request<Product>("/api/products", { method: "POST", body: JSON.stringify(data) }),
  updateProduct: (id: string, data: Record<string, unknown>) =>
    request<Product>(`/api/products/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
  deactivateProduct: (id: string) => request<Product>(`/api/products/${id}/deactivate`, { method: "PATCH" }),
  // Exclusão DEFINITIVA (só peça inativa): uma peça por vez, com confirmação no admin.
  deleteProduct: (id: string) =>
    request<{ deleted: true; photosRemoved: number; filesFailed: number }>(`/api/products/${id}`, { method: "DELETE" }),
  activateProduct: (id: string) => request<Product>(`/api/products/${id}/activate`, { method: "PATCH" }),

  reorderImages: (productId: string, order: string[]) =>
    request<ProductImage[]>(`/api/products/${productId}/images/reorder`, {
      method: "PATCH",
      body: JSON.stringify({ order }),
    }),
  deleteImage: (productId: string, imageId: string) =>
    request<void>(`/api/products/${productId}/images/${imageId}`, { method: "DELETE" }),

  previewPhotoTreatment: (productId: string, imageId: string, body: TreatmentPreviewRequest) =>
    request<PhotoTreatmentPreviewResult>(`/api/products/${productId}/images/${imageId}/treatment/preview`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  confirmPhotoTreatment: (
    productId: string,
    imageId: string,
    previewUrl: string,
    previewKey: string,
    colorEnhance?: { colorEnhanced: boolean; colorEnhanceLevel: ColorEnhanceLevel | null }
  ) =>
    request<ProductImage>(`/api/products/${productId}/images/${imageId}/treatment/confirm`, {
      method: "POST",
      body: JSON.stringify({
        previewUrl,
        previewKey,
        ...(colorEnhance?.colorEnhanced
          ? { colorEnhanced: true, colorEnhanceLevel: colorEnhance.colorEnhanceLevel ?? undefined }
          : {}),
      }),
    }),
  discardPhotoTreatment: (productId: string, imageId: string, previewKey: string) =>
    request<void>(`/api/products/${productId}/images/${imageId}/treatment/discard`, {
      method: "POST",
      body: JSON.stringify({ previewKey }),
    }),
  undoPhotoTreatment: (productId: string, imageId: string) =>
    request<ProductImage>(`/api/products/${productId}/images/${imageId}/undo`, { method: "POST" }),

  // Identificação de catálogo por IA (triagem visual, não é laudo) — rotas
  // autenticadas separadas das públicas (ver product.routes.ts).
  getProductIdentification: (productId: string) =>
    request<ProductIdentification>(`/api/admin/products/${productId}/identification`),
  generateProductIdentification: (productId: string) =>
    request<IdentificationProposal>(`/api/admin/products/${productId}/identification/generate`, { method: "POST" }),
  saveProductIdentification: (productId: string, data: ProductIdentification) =>
    request<ProductIdentification>(`/api/admin/products/${productId}/identification`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),

  // Catálogo em PDF (Etapa B) — geração em segundo plano, consultada por
  // polling (ver pages/CatalogGenerator.tsx).
  getCatalogOptions: () => request<{ categories: CatalogOptionsCategory[] }>("/api/admin/catalog/options"),
  createCatalogJob: (data: CatalogJobRequest) =>
    request<{ id: string }>("/api/admin/catalog/jobs", { method: "POST", body: JSON.stringify(data) }),
  getCatalogJob: (id: string) => request<CatalogJobStatusResponse>(`/api/admin/catalog/jobs/${id}`),

  // Tela de categorização (admin) — árvore com contagem + mover em lote +
  // desfazer. CRUD de categoria/subcategoria (criar/renomear/apagar) tem
  // suas próprias funções, adicionadas junto com a UI inline que as usa.
  getCategoryTree: () => request<CategoryTree>("/api/admin/categories/tree"),
  bulkMoveCategory: (items: BulkCategoryItem[]) =>
    request<BulkCategoryResult>("/api/admin/products/bulk-category", { method: "PATCH", body: JSON.stringify({ items }) }),
  undoBulkCategory: () => request<BulkCategoryResult>("/api/admin/products/bulk-category/undo", { method: "POST" }),
  getBulkCategoryUndoStatus: () => request<BulkCategoryUndoStatus>("/api/admin/products/bulk-category/undo-status"),
  createCategory: (name: string) =>
    request<CategoryTreeNode>("/api/admin/categories", { method: "POST", body: JSON.stringify({ name }) }),
  renameCategory: (id: string, name: string) =>
    request<{ id: string; name: string; slug: string }>(`/api/admin/categories/${id}`, { method: "PATCH", body: JSON.stringify({ name }) }),
  deleteCategory: (id: string, moveAffectedToUncategorized = false) =>
    request<{ deleted: true; productsMoved: number }>(`/api/admin/categories/${id}`, {
      method: "DELETE",
      body: JSON.stringify({ moveAffectedToUncategorized }),
    }),
  createSubcategory: (categoryId: string, name: string) =>
    request<SubcategoryTreeNode & { categoryId: string }>(`/api/admin/categories/${categoryId}/subcategories`, {
      method: "POST",
      body: JSON.stringify({ name }),
    }),
  renameSubcategory: (id: string, name: string) =>
    request<{ id: string; name: string; slug: string }>(`/api/admin/categories/subcategories/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ name }),
    }),
  deleteSubcategory: (id: string, moveAffectedToUncategorized = false) =>
    request<{ deleted: true; productsMoved: number }>(`/api/admin/categories/subcategories/${id}`, {
      method: "DELETE",
      body: JSON.stringify({ moveAffectedToUncategorized }),
    }),

  // Exportação para o Mercado Livre (feat/exportar-mercado-livre, PR B) —
  // tela /admin/mercado-livre. Upload/download do modelo/planilha são
  // funções separadas abaixo (multipart/blob, mesmo padrão de
  // uploadImageToR2/downloadCatalogJob).
  getMlTemplateStatus: () => request<{ template: MlTemplateStatus | null }>("/api/admin/mercadolivre/template"),
  getMlPreview: (productIds: string[], overrides?: Record<string, { title?: string | null; description?: string | null }>) =>
    request<{ items: MlPreviewItem[] }>("/api/admin/mercadolivre/preview", {
      method: "POST",
      body: JSON.stringify({ productIds, overrides }),
    }),
  getMlSuggestions: (productIds: string[]) =>
    request<{ suggestions: Record<string, MlFieldSuggestion> }>("/api/admin/mercadolivre/suggestions", {
      method: "POST",
      body: JSON.stringify({ productIds }),
    }),
  confirmMlFields: (
    items: { productId: string; color: string | null; gemstoneName: string | null; shape: string | null; cutTreatment: MlCutTreatment | null }[]
  ) => request<{ updated: number }>("/api/admin/mercadolivre/fields", { method: "PATCH", body: JSON.stringify({ items }) }),
  generateMlExport: (data: {
    productIds: string[];
    listingType: "Clássico" | "Premium";
    force?: boolean;
    overrides?: Record<string, { title?: string | null; description?: string | null }>;
  }) => request<MlGenerateResult>("/api/admin/mercadolivre/generate", { method: "POST", body: JSON.stringify(data) }),
  markMlExported: (productIds: string[]) =>
    request<{ updated: number }>("/api/admin/mercadolivre/mark-exported", { method: "POST", body: JSON.stringify({ productIds }) }),
  getMlPauseAlerts: () => request<{ items: MlPauseAlertItem[] }>("/api/admin/mercadolivre/pause-alerts"),
  markSoldOnMl: (productId: string) => request<Product>(`/api/products/${productId}/sold-on-ml`, { method: "PATCH" }),
};

// Versão stateless do tratamento por IA, para fotos staged (sem productId/
// imageId reais ainda) — envia o arquivo bruto por multipart e recebe a
// imagem já tratada embutida na resposta; nunca grava nada no backend.
export async function previewPhotoTreatmentRaw(
  file: File,
  body: TreatmentPreviewRequest
): Promise<PhotoTreatmentRawPreviewResult> {
  const session = getSession();
  const formData = new FormData();
  formData.append("file", file);
  // multipart não tem JSON aninhado nativo: "operations" vai como string
  // JSON mesma (o backend faz o parse manual — ver imageTreatmentRaw.routes.ts).
  for (const [name, value] of rawFormFields(body)) formData.append(name, value);

  const res = await fetch(`${API_URL}/api/images/treatment-preview-raw`, {
    method: "POST",
    headers: session ? { Authorization: `Bearer ${session.token}` } : {},
    body: formData,
  });

  if (res.status === 401) {
    clearSession();
    window.location.href = "/admin";
    throw new ApiError(401, "Sessão expirada");
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new ApiError(res.status, body.error ?? "Erro na requisição", body.details);
  }
  return res.json();
}

// Exporta TODOS os produtos (ativos e inativos, sem paginação/filtro) em
// .xlsx — o endpoint exige o mesmo token do admin, então não dá pra usar um
// <a href> direto; baixa via fetch+blob e devolve o arquivo já pronto para
// salvar (mesmo padrão de autenticação de uploadImageToR2 abaixo).
export interface OrderItem {
  id: string;
  name: string | null;
  sku: string | null;
  active: boolean;
  categoryId: string | null;
  images: { url: string }[];
}

export function listProductOrder() {
  return request<{ items: OrderItem[]; total: number }>("/api/admin/products/order");
}

export function saveProductOrder(order: string[]) {
  return request<{ items: OrderItem[]; total: number }>("/api/admin/products/order", {
    method: "PUT",
    body: JSON.stringify({ order }),
  });
}

// Baixa o PDF de um catálogo já pronto (status "done") — mesmo padrão
// autenticado de exportProductsXlsx (fetch+blob, já que o endpoint exige o
// token do admin e por isso não dá pra usar um <a href> direto).
export async function downloadCatalogJob(id: string): Promise<{ blob: Blob; filename: string }> {
  const session = getSession();

  const res = await fetch(`${API_URL}/api/admin/catalog/jobs/${id}/download`, {
    headers: session ? { Authorization: `Bearer ${session.token}` } : {},
  });

  if (res.status === 401) {
    clearSession();
    window.location.href = "/admin";
    throw new ApiError(401, "Sessão expirada");
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new ApiError(res.status, body.error ?? "Não foi possível baixar o catálogo", body.details);
  }

  const disposition = res.headers.get("Content-Disposition") ?? "";
  const match = /filename="?([^"]+)"?/.exec(disposition);
  const filename = match?.[1] ?? `catalogo-cinzel-${new Date().toISOString().slice(0, 10)}.pdf`;

  return { blob: await res.blob(), filename };
}

export async function exportProductsXlsx(): Promise<{ blob: Blob; filename: string }> {
  const session = getSession();

  const res = await fetch(`${API_URL}/api/admin/products/export`, {
    headers: session ? { Authorization: `Bearer ${session.token}` } : {},
  });

  if (res.status === 401) {
    clearSession();
    window.location.href = "/admin";
    throw new ApiError(401, "Sessão expirada");
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new ApiError(res.status, body.error ?? "Não foi possível exportar os produtos", body.details);
  }

  // Nome definido pelo backend (pecas-AAAA-MM-DD.xlsx, data do servidor);
  // fallback só para o caso improvável do header não vir.
  const disposition = res.headers.get("Content-Disposition") ?? "";
  const match = /filename="?([^"]+)"?/.exec(disposition);
  const filename = match?.[1] ?? `pecas-${new Date().toISOString().slice(0, 10)}.xlsx`;

  return { blob: await res.blob(), filename };
}

// Baixa o backup da categorização atual (id, sku, nome, categoria,
// subcategoria) — mesmo padrão autenticado de exportProductsXlsx (fetch+blob,
// o endpoint exige o token do admin).
export async function exportCategoryCsv(): Promise<{ blob: Blob; filename: string }> {
  const session = getSession();

  const res = await fetch(`${API_URL}/api/admin/products/category-export.csv`, {
    headers: session ? { Authorization: `Bearer ${session.token}` } : {},
  });

  if (res.status === 401) {
    clearSession();
    window.location.href = "/admin";
    throw new ApiError(401, "Sessão expirada");
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new ApiError(res.status, body.error ?? "Não foi possível exportar a categorização", body.details);
  }

  const disposition = res.headers.get("Content-Disposition") ?? "";
  const match = /filename="?([^"]+)"?/.exec(disposition);
  const filename = match?.[1] ?? `categorizacao-${new Date().toISOString().slice(0, 10)}.csv`;

  return { blob: await res.blob(), filename };
}

// Envia a foto staged ao servidor, que a coloca no formato final 9:16 em pé
// (sem EXIF/GPS, lado maior ≤ 1920 px), grava no R2 e cria o ProductImage.
// Recebe a NewEntry inteira (não só o File) para repassar colorEnhanced/
// colorEnhanceLevel, caso a foto staged já tenha passado por realce de cor.
export async function uploadImageToR2(productId: string, entry: NewEntry): Promise<ProductImage> {
  const session = getSession();
  const formData = new FormData();
  formData.append("file", entry.file);
  formData.append("colorEnhanced", String(entry.colorEnhanced));
  if (entry.colorEnhanced && entry.colorEnhanceLevel) formData.append("colorEnhanceLevel", entry.colorEnhanceLevel);

  const res = await fetch(`${API_URL}/api/products/${productId}/images/upload`, {
    method: "POST",
    headers: session ? { Authorization: `Bearer ${session.token}` } : {},
    body: formData,
  });

  if (res.status === 401) {
    clearSession();
    window.location.href = "/admin";
    throw new ApiError(401, "Sessão expirada");
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new ApiError(res.status, body.error ?? "Falha ao enviar a foto", body.details);
  }
  return res.json();
}

// Sobe o modelo "Anunciar em massa" baixado da ML (multipart) — mesmo
// padrão autenticado de uploadImageToR2 acima.
export async function uploadMlTemplate(file: File): Promise<MlTemplateStatus> {
  const session = getSession();
  const formData = new FormData();
  formData.append("file", file);

  const res = await fetch(`${API_URL}/api/admin/mercadolivre/template`, {
    method: "POST",
    headers: session ? { Authorization: `Bearer ${session.token}` } : {},
    body: formData,
  });

  if (res.status === 401) {
    clearSession();
    window.location.href = "/admin";
    throw new ApiError(401, "Sessão expirada");
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new ApiError(res.status, body.error ?? "Não foi possível subir o modelo", body.details);
  }
  return res.json();
}

// Baixa o .xlsx já gerado — mesmo padrão autenticado de downloadCatalogJob
// (fetch+blob, o endpoint exige o token do admin).
export async function downloadMlExport(batchId: string): Promise<{ blob: Blob; filename: string }> {
  const session = getSession();

  const res = await fetch(`${API_URL}/api/admin/mercadolivre/generate/${batchId}/download`, {
    headers: session ? { Authorization: `Bearer ${session.token}` } : {},
  });

  if (res.status === 401) {
    clearSession();
    window.location.href = "/admin";
    throw new ApiError(401, "Sessão expirada");
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new ApiError(res.status, body.error ?? "Não foi possível baixar a planilha", body.details);
  }

  const disposition = res.headers.get("Content-Disposition") ?? "";
  const match = /filename="?([^"]+)"?/.exec(disposition);
  const filename = match?.[1] ?? `mercadolivre-cinzel-${new Date().toISOString().slice(0, 10)}.xlsx`;

  return { blob: await res.blob(), filename };
}

export { ApiError };
