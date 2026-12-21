import { z } from "zod";

// Snapshot do frete/seguro visto pelo comprador no carrinho (fix/pedido-
// whatsapp-frete-snapshot) — NUNCA recalculado/confirmado pelo servidor
// (diferente de computeOrderTotals, usado só pelo checkout Pix). Serve só
// para o admin ter um registro informativo do que o cliente via na tela;
// gravado em Order.shippingCost/insuranceCost/shippingService/
// shippingDeadlineDays/shippingPostalCode/shippingQuotedAt (ver
// order.routes.ts). Limites (`max`) são só para rejeitar payload absurdo/
// malformado, não uma regra de negócio: frete e seguro de verdade nunca
// deveriam chegar perto desses valores.
const shippingQuoteSchema = z.object({
  // CEP brasileiro só dígitos (sem máscara) — mesma convenção de
  // `digitsOnly`/`isCompleteBrazilianPostalCode` no frontend.
  postalCode: z.string().regex(/^\d{8}$/, "CEP inválido — informe 8 dígitos"),
  service: z.string().min(1).max(60),
  deliveryDays: z.number().int().nonnegative().max(365).nullable(),
  shippingCost: z.number().finite().nonnegative().max(100_000),
  insuranceCost: z.number().finite().nonnegative().max(100_000),
  declaredValueBRL: z.number().finite().nonnegative().max(1_000_000).nullable(),
});

export const createOrderSchema = z.object({
  customerName: z.string().min(1),
  customerPhone: z.string().min(1),
  items: z
    .array(
      z.object({
        productId: z.string().min(1),
        name: z.string().min(1),
        quantity: z.number().int().positive(),
        unitPrice: z.number().nonnegative(),
      })
    )
    .min(1),
  totalEstimate: z.number().nonnegative(),
  // Escolha do seguro do envio (feat/seguro-opcional) — null quando não se
  // aplica (frete internacional, "a combinar" ou seguro não opcional para a
  // opção escolhida). Gravado tal e qual em Order.shippingInsurance (ver
  // lib/orderNotification.ts e feat/registrar-pedidos).
  shippingInsurance: z
    .object({ included: z.boolean(), valueBRL: z.number().nonnegative().nullable() })
    .nullable()
    .optional(),
  // Opcional: ausente/null quando o carrinho não tinha frete nacional
  // definitivo no momento de confirmar (ver shippingQuoteSnapshot no
  // frontend) — contrato antigo (sem este campo) continua aceito.
  shippingQuote: shippingQuoteSchema.nullable().optional(),
});

export type CreateOrderInput = z.infer<typeof createOrderSchema>;
