import { z } from "zod";
import { operationsSchema } from "../lib/imageOperations";
import { SORT_VALUES } from "../lib/productSort";

// Nome, preço e categoria são opcionais (ver CONTEXT.md "campos opcionais") —
// null é um valor válido e intencional, diferente de ausente (undefined):
// `.nullable()` sozinho (sem `.optional()`) exige a chave no payload, mas
// aceita null nela; o frontend sempre manda a chave (nunca omite), então essa
// é a forma mais estrita que ainda aceita null. "slug" NUNCA vem do cliente —
// é sempre gerado no backend (ver product.routes.ts) e ignorado se enviado.
export const createProductSchema = z.object({
  name: z.string().trim().min(1).nullable(),
  description: z.string().optional().nullable(),
  categoryId: z.string().min(1).nullable(),
  subcategoryId: z.string().optional().nullable(),
  price: z.coerce.number().nonnegative().nullable(),
  sku: z.string().optional().nullable(),
  // nonnegative (não positive): 0 é o sentinel já usado pelo site público
  // para "peso/tamanho ausente" (ver lib/format.ts no frontend) — o próprio
  // default do banco. Positive rejeitava até esse 0 legítimo.
  weightGrams: z.coerce.number().nonnegative().optional(),
  sizeCm: z.coerce.number().nonnegative().optional(),
  trackStock: z.boolean().default(false),
  stockQty: z.coerce.number().int().nonnegative().optional().nullable(),
  // OBSOLETO: o frete usa sempre a caixa fixa (lib/shipping/shipment.ts).
  // Continuam aceitos só para não quebrar clientes antigos; são ignorados.
  packageLengthCm: z.coerce.number().positive().optional().nullable(),
  packageWidthCm: z.coerce.number().positive().optional().nullable(),
  packageHeightCm: z.coerce.number().positive().optional().nullable(),
  // Medidas reais da peça (feat/frete-caixa-por-peca) — opcionais, nunca
  // substituem sizeCm/weightGrams. Só mudam o resultado do frete quando a
  // peça (pedido de 1 item) não cabe na caixa padrão pela regra do cubo de
  // sempre (ver lib/shipping/shipment.ts).
  realLengthCm: z.coerce.number().positive().optional().nullable(),
  realWidthCm: z.coerce.number().positive().optional().nullable(),
  realHeightCm: z.coerce.number().positive().optional().nullable(),
});

export const updateProductSchema = createProductSchema.partial();

export const listProductsQuerySchema = z
  .object({
    active: z
      .enum(["true", "false"])
      .optional()
      .transform((v) => (v === undefined ? undefined : v === "true")),
    categoryId: z.string().min(1).optional(),
    subcategoryId: z.string().min(1).optional(),
    // Peça SEM categoria (categoryId IS NULL) — usado pela tela de
    // categorização do admin (visão padrão "Sem categoria"); o catálogo
    // público nunca manda isto. Mutuamente exclusivo com categoryId/
    // subcategoryId (não faz sentido pedir os dois).
    uncategorized: z
      .enum(["true"])
      .optional()
      .transform((v) => v === "true"),
    // Busca (painel admin): contém, sem diferenciar maiúsculas de minúsculas,
    // em name e sku. Vazio/só espaços = sem busca (comportamento anterior).
    q: z
      .string()
      .trim()
      .max(100)
      .optional()
      .transform((v) => (v ? v : undefined)),
    page: z.coerce.number().int().positive().default(1),
    pageSize: z.coerce.number().int().positive().max(100).default(20),
    // Ordenação do catálogo público (ver lib/productSort.ts); valor fora da
    // lista é 400 (ZodError, tratado em errorHandler.ts).
    sort: z.enum(SORT_VALUES).default("default"),
  })
  .refine((v) => !(v.uncategorized && (v.categoryId || v.subcategoryId)), {
    message: "uncategorized não pode ser combinado com categoryId/subcategoryId",
    path: ["uncategorized"],
  });

// Lista COMPLETA de ids na nova ordem (sem repetidos).
export const reorderProductsSchema = z
  .object({ order: z.array(z.string().min(1)).min(1) })
  .refine((v) => new Set(v.order).size === v.order.length, { message: "Ids repetidos na ordem", path: ["order"] });

export const reorderImagesSchema = z.object({
  order: z.array(z.string().min(1)).min(1),
});

// Item de PATCH /api/admin/products/bulk-category: destino POR peça (não
// obrigatoriamente o mesmo destino para todas — "mover N peças para a mesma
// categoria" é só o caso mais comum, o shape já aceita destinos
// heterogêneos, usado também pelo /undo e pelo script restore:categories).
// subcategoryId sem categoryId não faz sentido (peça não pode ter
// subcategoria sem categoria).
const bulkCategoryItemSchema = z
  .object({
    id: z.string().min(1),
    categoryId: z.string().min(1).nullable(),
    subcategoryId: z.string().min(1).nullable(),
  })
  .refine((item) => !(item.subcategoryId && !item.categoryId), {
    message: "subcategoryId exige categoryId",
    path: ["subcategoryId"],
  });

// Limite de 500 — folga confortável acima das ~200 peças reais do catálogo
// (ver CONTEXT.md), mas ainda um teto explícito (nenhum endpoint em lote do
// projeto fica sem um, ver MAX_QUERY_LENGTH/MAX_PAGE_PARAM no restante do
// código).
export const bulkCategorySchema = z.object({
  items: z.array(bulkCategoryItemSchema).min(1).max(500),
});

// Nível fechado — qualquer outro valor é rejeitado (mesmo enum do parâmetro
// "level" da operação enhance_color, ver lib/imageOperations.ts).
const colorEnhanceLevelSchema = z.enum(["leve", "medio", "forte"]);

// Atalhos do admin (botões "Realçar cores"/"Mais nitidez"/"Remover fundo")
// mandam "operations" prontas, sem passar pela Claude API — texto livre
// continua mandando só "instruction". Mutuamente exclusivos. Exportados
// separados (além da união) para a rota stateless (multipart, sem JSON body
// nativo) poder validar cada campo que recebe individualmente.
export const treatmentInstructionSchema = z.object({ instruction: z.string().min(1).max(500) });
export const treatmentOperationsRequestSchema = z.object({ operations: operationsSchema });

export const treatmentPreviewSchema = z.union([treatmentInstructionSchema, treatmentOperationsRequestSchema]);

export const treatmentConfirmSchema = z.object({
  previewUrl: z.string().min(1),
  previewKey: z.string().min(1),
  // true quando as operações do preview confirmado incluíam enhance_color —
  // o frontend decide isso inspecionando o array "operations" que já tem em
  // mãos (devolvido pelo próprio /treatment/preview), não há necessidade de
  // o backend adivinhar a partir da imagem.
  colorEnhanced: z.boolean().optional(),
  colorEnhanceLevel: colorEnhanceLevelSchema.optional(),
});

export const treatmentDiscardSchema = z.object({
  previewKey: z.string().min(1),
});

// Identificação de catálogo por IA (PARTE identificação) — listas fechadas,
// a mesma validação serve tanto para a resposta da IA (lib/productIdentification.ts)
// quanto para o corpo do PUT salvo pelo admin.
export const identificationConfidenceSchema = z.enum(["ALTA", "MEDIA", "BAIXA"]);
export const identificationTreatmentSchema = z.enum(["NATURAL", "TINGIDA", "POSSIVEL_TINGIMENTO", "SEM_INDICIO"]);

// Resposta bruta da IA, validada de novo aqui antes de devolver o preview ao
// admin — nunca confiamos no JSON da ferramenta sem checar a lista fechada.
export const identificationProposalSchema = z.object({
  identificationPt: z.string().trim().min(1).max(60),
  identificationEn: z.string().trim().min(1).max(60),
  confidence: identificationConfidenceSchema,
  treatment: identificationTreatmentSchema,
  note: z.string().trim().max(500).optional().nullable(),
});

// PUT /api/admin/products/:id/identification — o admin manda sempre o estado
// completo da seção (nullable, não optional: aceita limpar qualquer campo,
// mesmo padrão de createProductSchema para campos opcionais do produto).
export const identificationSaveSchema = z.object({
  identificationPt: z.string().trim().min(1).max(60).nullable(),
  identificationEn: z.string().trim().min(1).max(60).nullable(),
  confidence: identificationConfidenceSchema.nullable(),
  treatment: identificationTreatmentSchema.nullable(),
  note: z.string().trim().max(500).nullable(),
});
