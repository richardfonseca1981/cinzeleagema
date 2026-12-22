import { Router } from "express";
import { Prisma } from "@prisma/client";
import { asyncHandler } from "../utils/asyncHandler";
import { createOrderSchema } from "../schemas/order.schema";
import { prisma } from "../lib/prisma";
import { notifyNewOrderInBackground } from "../lib/orderNotification";
import { HttpError } from "../middleware/errorHandler";
import { isAvailableForReservation } from "../lib/reservation/reservationService";

export const orderRouter = Router();

// Rota pública: o site não tem checkout com pagamento nem integração de
// entrega de pedido a terceiro (decisão definitiva: este projeto não usa o
// FluxioDesk, ver CONTEXT.md "FluxioDesk removido"). Grava o pedido no banco
// (Order) e avisa o lojista por e-mail se configurado (ver
// lib/orderNotification.ts) — só para registro/atendimento da loja. SEMPRE
// responde delivered=false, para o frontend cair no link do WhatsApp; nem a
// gravação nem o e-mail podem atrasar ou derrubar essa resposta.
// orderNumber (feat/order-number, PR 2) vai ao lado do orderId (cuid) só
// para exibição humana — WhatsApp e e-mail usam ele na linha/assunto do
// pedido, com fallback para o cuid se vier null (gravação falhou).
orderRouter.post(
  "/",
  asyncHandler(async (req, res) => {
    const data = createOrderSchema.parse(req.body);
    const shippingInsurance = data.shippingInsurance ?? null;
    const shippingQuote = data.shippingQuote ?? null;
    // Soma dos itens que o próprio cliente mandou (quantidade × unitPrice do
    // snapshot) — mesmo nível de confiança que `totalEstimate` já tem hoje
    // neste fluxo (nunca validado contra Product.price, diferente do
    // checkout Pix). Só para a tela admin não mostrar "—" em "Itens".
    const itemsTotal = data.items.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0);

    // Peça vendida (pelo Pix do site ou pelo próprio WhatsApp — admin
    // desativa manualmente) vira active:false (fix/peca-vendida-apos-
    // pagamento) — mesmo sinal que reservePiece já usa no checkout de
    // pagamento. ANTES de gravar: tudo ou nada, qualquer peça do pedido já
    // vendida recusa o pedido inteiro. Produto não encontrado NÃO bloqueia
    // aqui (nunca bloqueou — esta rota sempre confiou no snapshot de itens
    // mandado pelo cliente, ver comentário abaixo; só a disponibilidade de
    // um produto que EXISTE é checada).
    const products = await prisma.product.findMany({
      where: { id: { in: data.items.map((item) => item.productId) } },
      select: { id: true, active: true, trackStock: true, stockQty: true },
    });
    const productById = new Map(products.map((p) => [p.id, p]));
    for (const item of data.items) {
      const product = productById.get(item.productId);
      if (product && !isAvailableForReservation(product)) {
        throw new HttpError(409, "peca_vendida");
      }
    }

    let orderId: string | null = null;
    let orderNumber: number | null = null;
    try {
      const order = await prisma.order.create({
        data: {
          customerName: data.customerName,
          customerPhone: data.customerPhone,
          items: data.items,
          totalEstimate: data.totalEstimate,
          shippingInsurance: shippingInsurance ?? Prisma.DbNull,
          itemsTotal,
          // Snapshot do frete nacional visto no carrinho (fix/pedido-
          // whatsapp-frete-snapshot) — nunca recalculado/confirmado pelo
          // servidor (diferente de computeOrderTotals, só do checkout Pix).
          // Ausente quando o carrinho não tinha frete definitivo nacional;
          // os campos ficam null, igual ao comportamento de antes.
          ...(shippingQuote
            ? {
                shippingCost: shippingQuote.shippingCost,
                insuranceCost: shippingQuote.insuranceCost,
                shippingService: shippingQuote.service,
                shippingDeadlineDays: shippingQuote.deliveryDays,
                shippingPostalCode: shippingQuote.postalCode,
                shippingQuotedAt: new Date(),
              }
            : {}),
        },
      });
      orderId = order.id;
      orderNumber = order.orderNumber;
    } catch (err) {
      console.error("Falha ao gravar pedido no banco:", err);
    }

    res.json({ delivered: false, orderId, orderNumber });

    if (orderId) {
      notifyNewOrderInBackground({ ...data, shippingInsurance, id: orderId, orderNumber });
    }
  })
);
