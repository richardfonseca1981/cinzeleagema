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
  // opção escolhida). Único registro persistido do pedido além da mensagem
  // de WhatsApp: quando o FluxioDesk está configurado, esta é a forma de a
  // escolha chegar até ele (ver order.routes.ts, que repassa "data" inteiro).
  shippingInsurance: z
    .object({ included: z.boolean(), valueBRL: z.number().nonnegative().nullable() })
    .nullable()
    .optional(),
});
