import { Router } from "express";
import { Prisma } from "@prisma/client";
import { asyncHandler } from "../utils/asyncHandler";
import { createOrderSchema } from "../schemas/order.schema";
import { prisma } from "../lib/prisma";
import { notifyNewOrderInBackground } from "../lib/orderNotification";

export const orderRouter = Router();

// Rota pública: o site não tem checkout com pagamento nem integração de
// entrega de pedido a terceiro (decisão definitiva: este projeto não usa o
// FluxioDesk, ver CONTEXT.md "FluxioDesk removido"). Grava o pedido no banco
// (Order) e avisa o lojista por e-mail se configurado (ver
// lib/orderNotification.ts) — só para registro/atendimento da loja. SEMPRE
// responde delivered=false, para o frontend cair no link do WhatsApp; nem a
// gravação nem o e-mail podem atrasar ou derrubar essa resposta.
orderRouter.post(
  "/",
  asyncHandler(async (req, res) => {
    const data = createOrderSchema.parse(req.body);
    const shippingInsurance = data.shippingInsurance ?? null;

    let orderId: string | null = null;
    try {
      const order = await prisma.order.create({
        data: {
          customerName: data.customerName,
          customerPhone: data.customerPhone,
          items: data.items,
          totalEstimate: data.totalEstimate,
          shippingInsurance: shippingInsurance ?? Prisma.DbNull,
        },
      });
      orderId = order.id;
    } catch (err) {
      console.error("Falha ao gravar pedido no banco:", err);
    }

    res.json({ delivered: false, orderId });

    if (orderId) {
      notifyNewOrderInBackground({ ...data, shippingInsurance, id: orderId });
    }
  })
);
