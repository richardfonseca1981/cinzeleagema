import { Router } from "express";
import { requireAuth } from "../middleware/auth";
import { asyncHandler } from "../utils/asyncHandler";
import { HttpError } from "../middleware/errorHandler";
import { prisma } from "../lib/prisma";
import { listOrdersQuerySchema, markOrderShippedSchema, updateOrderNotesSchema } from "../schemas/orderAdmin.schema";
import { maskDocument } from "../lib/orderMasking";
import { parseOrderItemsForDisplay } from "../lib/orderAdminItems";

export const orderAdminRouter = Router();

orderAdminRouter.use(requireAuth);

// Lista (feat/admin-pedidos-lista, PR 1) — nunca o endereço/e-mail completo
// nem o documento sem máscara: dados completos só existirão no detalhe
// (PR 2). `document` é selecionado aqui só para ser mascarado antes de sair
// na resposta, nunca repassado bruto.
const ORDER_LIST_SELECT = {
  id: true,
  orderNumber: true,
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
    const { status, channel, orderNumber, requiresManualReview, page, pageSize } = listOrdersQuerySchema.parse(req.query);
    const where = {
      ...(status ? { status } : {}),
      ...(channel ? { channel } : {}),
      ...(orderNumber ? { orderNumber } : {}),
      ...(requiresManualReview !== undefined ? { requiresManualReview } : {}),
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
        orderNumber: order.orderNumber,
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
// não foi marcado como enviado (ver PATCH /:id/ship abaixo, que transiciona
// pago -> enviado) — sem campo novo necessário aqui.
orderAdminRouter.get(
  "/pending-shipment-count",
  asyncHandler(async (_req, res) => {
    const count = await prisma.order.count({ where: { status: "pago" } });
    res.json({ count });
  })
);

// Detalhe (feat/admin-pedidos-detalhe, PR 2) — ao contrário da lista, aqui
// SIM saem e-mail/documento/endereço completos: é a única tela pensada para
// isso (nunca a lista, nunca uma resposta pública). `items` passa pelo
// parser TOLERANTE (nunca lança em pedido antigo/formato inesperado — ver
// lib/orderAdminItems.ts); `payments` nunca inclui pixCopyPaste/pixQrCode
// (irrelevante para o admin e reduz superfície de dado sensível exposto).
orderAdminRouter.get(
  "/:id",
  asyncHandler(async (req, res) => {
    const order = await prisma.order.findUnique({
      where: { id: req.params.id },
      include: { payments: { orderBy: { createdAt: "asc" } } },
    });
    if (!order) throw new HttpError(404, "pedido_nao_encontrado");

    res.json({
      id: order.id,
      orderNumber: order.orderNumber,
      createdAt: order.createdAt,
      updatedAt: order.updatedAt,
      customerName: order.customerName,
      customerPhone: order.customerPhone,
      channel: order.channel,
      status: order.status,
      email: order.email,
      document: order.document,
      postalCode: order.postalCode,
      street: order.street,
      addressNumber: order.addressNumber,
      complement: order.complement,
      neighborhood: order.neighborhood,
      city: order.city,
      state: order.state,
      country: order.country,
      items: parseOrderItemsForDisplay(order.items),
      shippingInsurance: order.shippingInsurance,
      totalEstimate: Number(order.totalEstimate),
      itemsTotal: order.itemsTotal !== null ? Number(order.itemsTotal) : null,
      shippingCost: order.shippingCost !== null ? Number(order.shippingCost) : null,
      insuranceCost: order.insuranceCost !== null ? Number(order.insuranceCost) : null,
      shippingService: order.shippingService,
      shippingDeadlineDays: order.shippingDeadlineDays,
      totalAmount: order.totalAmount !== null ? Number(order.totalAmount) : null,
      trackingCode: order.trackingCode,
      shippedAt: order.shippedAt,
      deliveredAt: order.deliveredAt,
      internalNotes: order.internalNotes,
      requiresManualReview: order.requiresManualReview ?? false,
      manualReviewReason: order.manualReviewReason,
      payments: order.payments.map((payment) => ({
        id: payment.id,
        provider: payment.provider,
        method: payment.method,
        status: payment.status,
        amount: Number(payment.amount),
        createdAt: payment.createdAt,
        paidAt: payment.paidAt,
        expiresAt: payment.expiresAt,
      })),
    });
  })
);

// "Marcar como enviado" — transiciona pago -> enviado (única saída de "pago"
// além de "reembolsado", ver lib/orderStatus.ts) e grava trackingCode+
// shippedAt juntos, num único UPDATE condicional (nunca um SELECT seguido de
// UPDATE separado): a condição `status: "pago"` no WHERE é o que garante que
// duas requisições concorrentes (duplo clique, ou duas abas) NUNCA aplicam o
// efeito duas vezes — a segunda sempre encontra 0 linhas (o status já
// mudou) e cai no ramo de erro abaixo, nunca sobrescreve um shippedAt/
// trackingCode que a primeira já gravou.
orderAdminRouter.patch(
  "/:id/ship",
  asyncHandler(async (req, res) => {
    const { trackingCode } = markOrderShippedSchema.parse(req.body);

    const result = await prisma.order.updateMany({
      where: { id: req.params.id, status: "pago" },
      data: { status: "enviado", trackingCode, shippedAt: new Date() },
    });

    if (result.count === 0) {
      const existing = await prisma.order.findUnique({ where: { id: req.params.id }, select: { status: true } });
      if (!existing) throw new HttpError(404, "pedido_nao_encontrado");
      throw new HttpError(
        409,
        `Pedido não pode ser marcado como enviado: status atual é "${existing.status}" (só pedidos "pago" podem ser enviados)`
      );
    }

    const order = await prisma.order.findUniqueOrThrow({ where: { id: req.params.id } });
    res.json({ id: order.id, status: order.status, trackingCode: order.trackingCode, shippedAt: order.shippedAt });
  })
);

// Notas internas — texto livre do Felipe, sem transição de status associada
// (pode ser editado em qualquer status do pedido). updateMany (não
// `update` por id) pelo mesmo motivo do endpoint acima: um 404 claro sem
// precisar de try/catch em torno do erro cru do Prisma (P2025).
orderAdminRouter.patch(
  "/:id/notes",
  asyncHandler(async (req, res) => {
    const { internalNotes } = updateOrderNotesSchema.parse(req.body);

    const result = await prisma.order.updateMany({
      where: { id: req.params.id },
      data: { internalNotes },
    });
    if (result.count === 0) throw new HttpError(404, "pedido_nao_encontrado");

    const order = await prisma.order.findUniqueOrThrow({ where: { id: req.params.id } });
    res.json({ id: order.id, internalNotes: order.internalNotes });
  })
);
