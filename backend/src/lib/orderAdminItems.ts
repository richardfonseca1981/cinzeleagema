import type { Prisma } from "@prisma/client";

// Versão TOLERANTE de leitura de Order.items, só para EXIBIÇÃO no detalhe do
// admin (feat/admin-pedidos-detalhe, PR 2) — diferente de
// lib/payment/orderTotals.ts parseOrderItems, que lança em qualquer formato
// inesperado (correto para cálculo de cobrança, errado para uma tela que
// precisa renderizar pedidos antigos/com dado incompleto sem quebrar).
// Nunca lança: campo ausente/tipo errado em qualquer item vira null nesse
// campo, item que não é nem objeto é descartado, e um `items` que não é
// array vira lista vazia.
export interface DisplayOrderItem {
  productId: string | null;
  name: string | null;
  quantity: number | null;
  unitPrice: number | null;
}

export function parseOrderItemsForDisplay(raw: Prisma.JsonValue): DisplayOrderItem[] {
  if (!Array.isArray(raw)) return [];

  const items: DisplayOrderItem[] = [];
  for (const entry of raw) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) continue;
    const e = entry as Record<string, unknown>;
    items.push({
      productId: typeof e.productId === "string" ? e.productId : null,
      name: typeof e.name === "string" ? e.name : null,
      quantity: typeof e.quantity === "number" && Number.isFinite(e.quantity) ? e.quantity : null,
      unitPrice: typeof e.unitPrice === "number" && Number.isFinite(e.unitPrice) ? e.unitPrice : null,
    });
  }
  return items;
}
