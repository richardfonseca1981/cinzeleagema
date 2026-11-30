import { z } from "zod";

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
});

export type CreateOrderInput = z.infer<typeof createOrderSchema>;
