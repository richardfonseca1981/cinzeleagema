import { Prisma } from "@prisma/client";
import type { Payment } from "@prisma/client";
import { prisma } from "../prisma";
import { assertTransition } from "../orderStatus";
import { hasActiveReservation } from "../reservation/reservationService";
import { getPaymentProvider } from "./providerFactory";
import { canApplyPaymentStatus } from "./paymentStatus";
import { computeOrderTotals, isShippingQuoteFresh, parseOrderItems } from "./orderTotals";
import { MissingReservationError, OrderNotFoundError, PaymentNotFoundError } from "./errors";
import type { NormalizedWebhookEvent } from "./types";

// Serviço de pagamento SEM HTTP (feat/pagamento-interface, PR 3, e
// feat/pagamento-frete-pedido, PR 4, do pagamento — ver CONTEXT.md). Nenhuma
// rota chama isto ainda; é só a lógica que uma rota de checkout e um
// endpoint de webhook vão usar depois.

function isUniqueConstraintViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
}

// Cria (ou devolve, se já existir) o Payment PENDING de um pedido e a
// cobrança Pix correspondente no provedor configurado. Idempotente: se já
// existe um Payment com status=pending para este orderId, devolve ele sem
// chamar o provedor de novo (nenhuma segunda cobrança é criada). Exige que
// TODA peça do pedido tenha uma Reservation ACTIVE ainda válida para este
// MESMO orderId (ver lib/reservation/reservationService.ts, PR 2) — sem
// isso, outra pessoa poderia estar reservando/comprando a mesma peça única
// ao mesmo tempo.
export async function createPixPayment(orderId: string, now: Date = new Date()): Promise<Payment> {
  const order = await prisma.order.findUnique({ where: { id: orderId } });
  if (!order) throw new OrderNotFoundError(orderId);

  const existingPending = await prisma.payment.findFirst({ where: { orderId, status: "pending" } });
  if (existingPending) return existingPending;

  // Falha cedo com o erro certo (InvalidOrderTransitionError) se o pedido
  // não estiver em "criado" — nunca cria um Payment para um pedido que já
  // está pago/cancelado/etc.
  assertTransition(order.status, "aguardando_pagamento");

  const items = parseOrderItems(order.items);
  if (items.length === 0) throw new Error(`Pedido ${orderId} não tem itens — não é possível cobrar`);

  for (const item of items) {
    if (!(await hasActiveReservation(item.productId, orderId, now))) {
      throw new MissingReservationError(orderId, item.productId);
    }
  }

  // O Pix nunca pode durar mais que a reserva mais curta do pedido — se a
  // peça for liberada antes, o QR não deveria continuar válido.
  const reservations = await prisma.reservation.findMany({
    where: { orderId, status: "ACTIVE", expiresAt: { gt: now } },
    select: { expiresAt: true },
  });
  const chargeExpiresAt = reservations.reduce((min, r) => (r.expiresAt < min ? r.expiresAt : min), reservations[0].expiresAt);

  // Total congelado (itens + frete + seguro, feat/pagamento-frete-pedido) —
  // recalcula só se estiver velho (TTL de lib/payment/orderTotals.ts) ou se
  // este pedido nunca teve um total congelado ainda. NUNCA cobra
  // Order.totalEstimate (o que o cliente mandou em POST /api/orders).
  let current = order;
  if (!isShippingQuoteFresh(current, now)) {
    await computeOrderTotals(orderId, now);
    current = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
  }
  // Garantido não-nulo: computeOrderTotals sempre grava totalAmount junto
  // com shippingQuotedAt — se um está preenchido, o outro está também.
  const amount = current.totalAmount as Prisma.Decimal;

  const provider = getPaymentProvider();

  let payment: Payment;
  try {
    payment = await prisma.payment.create({
      data: { orderId, provider: provider.name, status: "pending", amount, method: "PIX" },
    });
  } catch (err) {
    // Corrida: duas chamadas concorrentes para o MESMO pedido — o índice
    // único parcial (orderId) WHERE status='pending' (ver migration) deixa só
    // uma passar. A perdedora nunca vê o erro cru do Postgres/Prisma: busca
    // o Payment pending que a vencedora acabou de criar e devolve ele —
    // idêntico ao caminho idempotente do início desta função.
    if (isUniqueConstraintViolation(err)) {
      const existing = await prisma.payment.findFirst({ where: { orderId, status: "pending" } });
      if (existing) return existing;
    }
    throw err;
  }

  const charge = await provider.createCharge({
    orderId,
    amount: Number(amount),
    description: `Pedido ${orderId} — Cinzel e a Gema`,
    payer: { name: order.customerName, email: order.email, document: order.document },
    expiresAt: chargeExpiresAt,
    idempotencyKey: payment.id,
  });

  return prisma.$transaction(async (tx) => {
    const updatedPayment = await tx.payment.update({
      where: { id: payment.id },
      data: {
        providerPaymentId: charge.providerPaymentId,
        status: charge.status,
        pixCopyPaste: charge.pixCopyPaste,
        pixQrCode: charge.pixQrCode,
        expiresAt: charge.expiresAt,
      },
    });

    if (order.status === "criado") {
      await tx.order.update({ where: { id: orderId }, data: { status: "aguardando_pagamento" } });
    }

    return updatedPayment;
  });
}

export interface ApplyPaymentEventResult {
  applied: boolean;
  payment: Payment;
}

// Aplica um NormalizedWebhookEvent (já validado/parseado por
// provider.parseWebhook) ao Payment/Order/Reservation correspondentes.
// Idempotente por (provider, providerPaymentId) + status: o mesmo evento
// repetido não reaplica efeito colateral duas vezes (updateMany condicional,
// nunca um update incondicional); um evento fora de ordem (ex.: "expired"
// chegando depois de "approved" já aplicado) é IGNORADO e logado, nunca
// regride o Payment nem o Order.
export async function applyPaymentEvent(event: NormalizedWebhookEvent): Promise<ApplyPaymentEventResult> {
  return prisma.$transaction(async (tx) => {
    const payment = await tx.payment.findUnique({
      where: { provider_providerPaymentId: { provider: event.provider, providerPaymentId: event.providerPaymentId } },
    });
    if (!payment) throw new PaymentNotFoundError(event.provider, event.providerPaymentId);

    if (!canApplyPaymentStatus(payment.status, event.status)) {
      console.warn(
        `[payment] evento ignorado (fora de ordem ou regressivo): payment=${payment.id} atual=${payment.status} evento=${event.status}`
      );
      return { applied: false, payment };
    }

    const updatedPayment = await tx.payment.update({
      where: { id: payment.id },
      data: {
        status: event.status,
        paidAt: event.status === "approved" ? event.occurredAt : payment.paidAt,
      },
    });

    const order = await tx.order.findUnique({ where: { id: payment.orderId } });

    if (event.status === "approved") {
      // updateMany (não update por id em loop): idempotente por natureza —
      // reaplicar num evento duplicado só encontra 0 linhas ACTIVE a mudar.
      await tx.reservation.updateMany({ where: { orderId: payment.orderId, status: "ACTIVE" }, data: { status: "CONSUMED" } });
      if (order && order.status !== "pago") {
        assertTransition(order.status, "pago");
        await tx.order.update({ where: { id: order.id }, data: { status: "pago" } });
      }
    } else if (event.status === "rejected" || event.status === "expired" || event.status === "cancelled") {
      await tx.reservation.updateMany({ where: { orderId: payment.orderId, status: "ACTIVE" }, data: { status: "RELEASED" } });
      const targetOrderStatus = event.status === "expired" ? "expirado" : "cancelado";
      if (order && order.status !== targetOrderStatus) {
        assertTransition(order.status, targetOrderStatus);
        await tx.order.update({ where: { id: order.id }, data: { status: targetOrderStatus } });
      }
    } else if (event.status === "refunded") {
      if (order && order.status !== "reembolsado") {
        assertTransition(order.status, "reembolsado");
        await tx.order.update({ where: { id: order.id }, data: { status: "reembolsado" } });
      }
    }

    return { applied: true, payment: updatedPayment };
  });
}
