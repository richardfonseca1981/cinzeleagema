import { Router } from "express";
import { requireAuth } from "../middleware/auth";
import { asyncHandler } from "../utils/asyncHandler";
import { prisma } from "../lib/prisma";
import { listOrdersQuerySchema } from "../schemas/orderAdmin.schema";
import { maskDocument } from "../lib/orderMasking";

export const orderAdminRouter = Router();

orderAdminRouter.use(requireAuth);

// Lista (feat/admin-pedidos-lista, PR 1) — nunca o endereço/e-mail completo
// nem o documento sem máscara: dados completos só existirão no detalhe
// (PR 2). `document` é selecionado aqui só para ser mascarado antes de sair
// na resposta, nunca repassado bruto.
const ORDER_LIST_SELECT = {
  id: true,
  createdAt: true,
  customerName: true,
  customerPhone: true,
  channel: true,
  status: true,
  document: true,
  totalEstimate: true,
  totalAmount: true,
  requiresManualReview: true,
  manualReviewReason: true,
} as const;

orderAdminRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const { status, channel, page, pageSize } = listOrdersQuerySchema.parse(req.query);
    const where = {
      ...(status ? { status } : {}),
      ...(channel ? { channel } : {}),
    };

    const [orders, total] = await Promise.all([
      prisma.order.findMany({
        where,
        select: ORDER_LIST_SELECT,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.order.count({ where }),
    ]);

    res.json({
      items: orders.map((order) => ({
        id: order.id,
        createdAt: order.createdAt,
        customerName: order.customerName,
        customerPhone: order.customerPhone,
        channel: order.channel,
        status: order.status,
        documentMasked: maskDocument(order.document),
        // Pedido do WhatsApp (sem checkout) nunca tem totalAmount — cai no
        // totalEstimate que o próprio cliente mandou (ver order.routes.ts).
        total: Number(order.totalAmount ?? order.totalEstimate),
        requiresManualReview: order.requiresManualReview ?? false,
        manualReviewReason: order.manualReviewReason,
      })),
      total,
      page,
      pageSize,
    });
  })
);

// Contador do menu (mesmo padrão de GET /api/admin/mercadolivre/pause-alerts,
// ver mlExport.routes.ts): "pago" é, por definição, todo pedido que ainda
// não foi marcado como enviado (o PATCH de envio, que transiciona
// pago -> enviado, só chega no PR 2) — sem campo novo necessário aqui.
orderAdminRouter.get(
  "/pending-shipment-count",
  asyncHandler(async (_req, res) => {
    const count = await prisma.order.count({ where: { status: "pago" } });
    res.json({ count });
  })
);
