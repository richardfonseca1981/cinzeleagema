import { Prisma } from "@prisma/client";
import type { Payment } from "@prisma/client";
import { prisma } from "../prisma";
import { assertTransition } from "../orderStatus";
import { hasActiveReservation } from "../reservation/reservationService";
import { getPaymentProvider } from "./providerFactory";
import { canApplyPaymentStatus } from "./paymentStatus";
import { ChargeCreationError, MissingReservationError, OrderNotFoundError, PaymentNotFoundError } from "./errors";
import type { NormalizedWebhookEvent } from "./types";

// Serviço de pagamento SEM HTTP (feat/pagamento-interface, PR 3 do
// pagamento — ver CONTEXT.md "Pagamento – interface e provedor fake").
// Nenhuma rota chama isto ainda; é só a lógica que uma rota de checkout e um
// endpoint de webhook vão usar depois.

interface OrderItemSnapshot {
  productId: string;
  name: string;
  quantity: number;
  unitPrice: number;
}

// `Order.items` é Json solto (snapshot gravado em order.routes.ts, confiado
// ao cliente — ver investigação de pagamento). Aqui validamos só a FORMA
// (nunca o unitPrice, que é ignorado de propósito: ver recalculateAmount).
function parseOrderItems(raw: Prisma.JsonValue): OrderItemSnapshot[] {
  if (!Array.isArray(raw)) throw new Error("Order.items não é um array — dado corrompido");
  return raw.map((entry) => {
    if (
      typeof entry !== "object" ||
      entry === null ||
      typeof (entry as Record<string, unknown>).productId !== "string" ||
      typeof (entry as Record<string, unknown>).quantity !== "number"
    ) {
      throw new Error("Order.items tem um item em formato inesperado — dado corrompido");
    }
    const e = entry as Record<string, unknown>;
    return { productId: e.productId as string, name: String(e.name ?? ""), quantity: e.quantity as number, unitPrice: Number(e.unitPrice ?? 0) };
  });
}

// Recalcula o valor a cobrar a partir do PREÇO ATUAL do produto no banco —
// NUNCA de item.unitPrice (snapshot gravado a partir do que o cliente mandou
// em POST /api/orders, sem validação servidor — ver investigação de
// pagamento) nem de Order.totalEstimate (mesma origem não confiável). Só
// itens — frete/seguro ainda não têm um campo congelado e confiável em Order
// (pendência já registrada no PR 1), por isso NÃO entram no valor cobrado
// aqui; ver CONTEXT.md "Pagamento – interface e provedor fake".
async function recalculateAmount(items: OrderItemSnapshot[]): Promise<Prisma.Decimal> {
  const products = await prisma.product.findMany({
    where: { id: { in: items.map((i) => i.productId) } },
    select: { id: true, price: true },
  });
  const priceById = new Map(products.map((p) => [p.id, p.price]));

  let total = new Prisma.Decimal(0);
  for (const item of items) {
    const price = priceById.get(item.productId);
    if (price === null || price === undefined) {
      throw new ChargeCreationError(item.productId, new Error(`Produto ${item.productId} não existe ou não tem preço real cadastrado`));
    }
    total = total.plus(price.times(item.quantity));
  }
  return total;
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

  const amount = await recalculateAmount(items);
  const provider = getPaymentProvider();

  const payment = await prisma.payment.create({
    data: { orderId, provider: provider.name, status: "pending", amount, method: "PIX" },
  });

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
