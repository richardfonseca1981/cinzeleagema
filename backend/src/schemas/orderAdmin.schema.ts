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
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().positive().max(100).default(20),
});

export type ListOrdersQuery = z.infer<typeof listOrdersQuerySchema>;
