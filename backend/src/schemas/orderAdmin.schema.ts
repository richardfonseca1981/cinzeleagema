import { z } from "zod";

// Mesmos 8 valores de OrderStatus (schema.prisma) — repetido aqui (não
// importado do @prisma/client) porque é só uma string de query, mesmo
// padrão de outros schemas de query deste projeto (ver listProductsQuerySchema).
const ORDER_STATUS_VALUES = [
  "criado",
  "aguardando_pagamento",
  "pago",
  "enviado",
  "entregue",
  "expirado",
  "cancelado",
  "reembolsado",
] as const;

export const listOrdersQuerySchema = z.object({
  status: z.enum(ORDER_STATUS_VALUES).optional(),
  // Texto livre (Order.channel não é enum, ver schema.prisma) — hoje só
  // "whatsapp" existe de verdade, mas o filtro não trava num valor fixo.
  channel: z.string().min(1).optional(),
  // Busca pelo número de exibição do pedido (feat/order-number) — combinável
  // com status/channel (vira mais uma condição no `where`, ver
  // orderAdmin.routes.ts). `coerce` porque chega como string na querystring.
  orderNumber: z.coerce.number().int().positive().optional(),
  // Filtro "Revisão manual" (feat/pix-prontidao-aviso-analytics) — combinável
  // com status/channel/orderNumber, mesmo padrão dos outros filtros desta
  // lista. z.coerce.boolean() vira `Boolean(string)`, então QUALQUER string
  // não vazia (inclusive "false"!) coerce para `true` — por isso o frontend
  // NUNCA manda este parâmetro como "false": ou manda "true" (filtro
  // marcado), ou omite o parâmetro inteiro (sem filtro, mostra tudo).
  requiresManualReview: z.coerce.boolean().optional(),
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().positive().max(100).default(20),
});

export type ListOrdersQuery = z.infer<typeof listOrdersQuerySchema>;

// PATCH /api/admin/orders/:id/ship (feat/admin-pedidos-detalhe, PR 2) —
// trim tira espaços só (rastreio "   " nunca passa por min(1) depois do
// trim); 100 é bem acima de qualquer código de rastreio real (Correios usa
// 13, transportadoras privadas variam, mas nenhuma chega perto disso) —
// só um teto contra abuso, não uma validação de formato.
export const markOrderShippedSchema = z.object({
  trackingCode: z
    .string()
    .trim()
    .min(1, "Código de rastreio não pode ser vazio")
    .max(100, "Código de rastreio muito longo (máximo 100 caracteres)"),
});

export type MarkOrderShippedInput = z.infer<typeof markOrderShippedSchema>;

// PATCH /api/admin/orders/:id/notes — string vazia é válida (limpa a nota).
// 5000 cobre bem qualquer observação interna razoável do Felipe.
export const updateOrderNotesSchema = z.object({
  internalNotes: z.string().max(5000, "Nota muito longa (máximo 5000 caracteres)"),
});

export type UpdateOrderNotesInput = z.infer<typeof updateOrderNotesSchema>;
