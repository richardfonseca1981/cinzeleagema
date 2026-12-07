import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "./setup";
import type { OrderStatus } from "@prisma/client";
import { prisma } from "../src/lib/prisma";
import { cleanDatabase } from "./helpers";
import { reservePiece } from "../src/lib/reservation/reservationService";
import { applyPaymentEvent, createPixPayment } from "../src/lib/payment/paymentService";
import { MissingReservationError, OrderNotFoundError, PaymentNotFoundError } from "../src/lib/payment/errors";
import { InvalidOrderTransitionError } from "../src/lib/orderStatus";
import type { NormalizedWebhookEvent } from "../src/lib/payment/types";

beforeEach(async () => {
  await cleanDatabase();
});

afterEach(async () => {
  await cleanDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

async function makeProduct(price = 500) {
  return prisma.product.create({
    data: { name: "Peça de teste", slug: `peca-${Math.random().toString(36).slice(2)}`, price, weightGrams: 100, sizeCm: 5 },
  });
}

async function makeOrder(productId: string, opts: { unitPrice?: number; status?: OrderStatus } = {}) {
  const unitPrice = opts.unitPrice ?? 1; // deliberadamente diferente do preço real do produto por padrão
  return prisma.order.create({
    data: {
      customerName: "Cliente Teste",
      customerPhone: "+5514999990000",
      email: "cliente@example.com",
      items: [{ productId, name: "Peça de teste", quantity: 1, unitPrice }],
      totalEstimate: unitPrice,
      ...(opts.status ? { status: opts.status } : {}),
    },
  });
}

describe("createPixPayment", () => {
  it("recalcula o valor a partir do Product.price ATUAL — nunca do unitPrice/totalEstimate do pedido", async () => {
    const product = await makeProduct(500); // preço real
    const order = await makeOrder(product.id, { unitPrice: 1 }); // pedido "mandou" R$1
    await reservePiece(product.id, order.id);

    const payment = await createPixPayment(order.id);

    expect(Number(payment.amount)).toBe(500);
  });

  it("Payment criado: provider=fake, method=PIX, status inicial preenchido pelo provedor, pix/providerPaymentId presentes", async () => {
    const product = await makeProduct(300);
    const order = await makeOrder(product.id);
    await reservePiece(product.id, order.id);

    const payment = await createPixPayment(order.id);

    expect(payment.provider).toBe("fake");
    expect(payment.method).toBe("PIX");
    expect(payment.status).toBe("pending");
    expect(payment.providerPaymentId).toMatch(/^fake_/);
    expect(payment.pixCopyPaste).toContain("FAKE");
    expect(payment.pixQrCode).not.toBeNull();
    expect(payment.expiresAt).not.toBeNull();
  });

  it("move o pedido de 'criado' para 'aguardando_pagamento'", async () => {
    const product = await makeProduct();
    const order = await makeOrder(product.id);
    await reservePiece(product.id, order.id);

    await createPixPayment(order.id);

    const reloaded = await prisma.order.findUnique({ where: { id: order.id } });
    expect(reloaded?.status).toBe("aguardando_pagamento");
  });

  it("sem reserva ativa para a peça: MissingReservationError, nenhum Payment criado", async () => {
    const product = await makeProduct();
    const order = await makeOrder(product.id); // sem reservePiece

    await expect(createPixPayment(order.id)).rejects.toBeInstanceOf(MissingReservationError);
    expect(await prisma.payment.count({ where: { orderId: order.id } })).toBe(0);
  });

  it("pedido que não está em 'criado' (ex.: já 'pago'): InvalidOrderTransitionError", async () => {
    const product = await makeProduct();
    const order = await makeOrder(product.id, { status: "pago" });
    // reserva criada direto no banco (bypassando reservePiece) só pra isolar
    // o motivo da falha (queremos testar a checagem de status do PEDIDO).
    await prisma.reservation.create({
      data: { productId: product.id, orderId: order.id, status: "ACTIVE", expiresAt: new Date(Date.now() + 15 * 60_000) },
    });

    await expect(createPixPayment(order.id)).rejects.toBeInstanceOf(InvalidOrderTransitionError);
  });

  it("pedido inexistente: OrderNotFoundError", async () => {
    await expect(createPixPayment("pedido-que-nao-existe")).rejects.toBeInstanceOf(OrderNotFoundError);
  });

  it("idempotente: chamar duas vezes devolve o MESMO Payment, sem criar uma segunda cobrança", async () => {
    const product = await makeProduct();
    const order = await makeOrder(product.id);
    await reservePiece(product.id, order.id);

    const first = await createPixPayment(order.id);
    const second = await createPixPayment(order.id);

    expect(second.id).toBe(first.id);
    expect(await prisma.payment.count({ where: { orderId: order.id } })).toBe(1);
  });
});

describe("applyPaymentEvent", () => {
  async function setupPendingPayment(price = 500) {
    const product = await makeProduct(price);
    const order = await makeOrder(product.id);
    const reservation = await reservePiece(product.id, order.id);
    const payment = await createPixPayment(order.id);
    return { product, order, reservation, payment };
  }

  function approvedEvent(payment: { providerPaymentId: string | null }, eventId = "evt-1"): NormalizedWebhookEvent {
    return { provider: "fake", providerPaymentId: payment.providerPaymentId!, status: "approved", eventId, occurredAt: new Date() };
  }

  it("approved: Payment->approved (com paidAt), Order->pago, Reservation->CONSUMED", async () => {
    const { order, reservation, payment } = await setupPendingPayment();

    const result = await applyPaymentEvent(approvedEvent(payment));

    expect(result.applied).toBe(true);
    expect(result.payment.status).toBe("approved");
    expect(result.payment.paidAt).not.toBeNull();
    expect((await prisma.order.findUnique({ where: { id: order.id } }))?.status).toBe("pago");
    expect((await prisma.reservation.findUnique({ where: { id: reservation.id } }))?.status).toBe("CONSUMED");
  });

  it("rejected: Payment->rejected, Order->cancelado, Reservation->RELEASED", async () => {
    const { order, reservation, payment } = await setupPendingPayment();

    const result = await applyPaymentEvent({
      provider: "fake",
      providerPaymentId: payment.providerPaymentId!,
      status: "rejected",
      eventId: "evt-1",
      occurredAt: new Date(),
    });

    expect(result.payment.status).toBe("rejected");
    expect((await prisma.order.findUnique({ where: { id: order.id } }))?.status).toBe("cancelado");
    expect((await prisma.reservation.findUnique({ where: { id: reservation.id } }))?.status).toBe("RELEASED");
  });

  it("expired: Payment->expired, Order->expirado, Reservation->RELEASED", async () => {
    const { order, reservation, payment } = await setupPendingPayment();

    await applyPaymentEvent({
      provider: "fake",
      providerPaymentId: payment.providerPaymentId!,
      status: "expired",
      eventId: "evt-1",
      occurredAt: new Date(),
    });

    expect((await prisma.order.findUnique({ where: { id: order.id } }))?.status).toBe("expirado");
    expect((await prisma.reservation.findUnique({ where: { id: reservation.id } }))?.status).toBe("RELEASED");
  });

  it("refunded depois de approved: Order->reembolsado", async () => {
    const { order, payment } = await setupPendingPayment();
    await applyPaymentEvent(approvedEvent(payment));

    const result = await applyPaymentEvent({
      provider: "fake",
      providerPaymentId: payment.providerPaymentId!,
      status: "refunded",
      eventId: "evt-2",
      occurredAt: new Date(),
    });

    expect(result.payment.status).toBe("refunded");
    expect((await prisma.order.findUnique({ where: { id: order.id } }))?.status).toBe("reembolsado");
  });

  it("evento repetido (approved duas vezes): idempotente, não lança, estado final continua consistente", async () => {
    const { order, payment } = await setupPendingPayment();

    const first = await applyPaymentEvent(approvedEvent(payment, "evt-1"));
    const second = await applyPaymentEvent(approvedEvent(payment, "evt-1"));

    expect(first.applied).toBe(true);
    expect(second.applied).toBe(true); // mesmo status repetido é aceito (idempotente), não é "fora de ordem"
    expect((await prisma.order.findUnique({ where: { id: order.id } }))?.status).toBe("pago");
  });

  it("'expired' chegando depois de 'approved' já aplicado: ignorado e logado, NUNCA regride o pedido", async () => {
    const { order, payment } = await setupPendingPayment();
    await applyPaymentEvent(approvedEvent(payment));

    const consoleWarnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const result = await applyPaymentEvent({
      provider: "fake",
      providerPaymentId: payment.providerPaymentId!,
      status: "expired",
      eventId: "evt-late",
      occurredAt: new Date(),
    });

    expect(result.applied).toBe(false);
    expect(consoleWarnSpy).toHaveBeenCalledWith(expect.stringContaining("fora de ordem"));
    expect((await prisma.order.findUnique({ where: { id: order.id } }))?.status).toBe("pago");
    expect((await prisma.payment.findUnique({ where: { id: payment.id } }))?.status).toBe("approved");
  });

  it("providerPaymentId desconhecido: PaymentNotFoundError", async () => {
    await expect(
      applyPaymentEvent({ provider: "fake", providerPaymentId: "fake_nao-existe", status: "approved", eventId: "evt-1", occurredAt: new Date() })
    ).rejects.toBeInstanceOf(PaymentNotFoundError);
  });

  it("concorrência: dois eventos IDÊNTICOS aplicados com Promise.all não corrompem o estado (resultado final único e consistente)", async () => {
    const { order, reservation, payment } = await setupPendingPayment();
    const event = approvedEvent(payment, "evt-concurrent");

    const [a, b] = await Promise.all([applyPaymentEvent(event), applyPaymentEvent(event)]);

    expect(a.payment.status).toBe("approved");
    expect(b.payment.status).toBe("approved");
    const finalOrder = await prisma.order.findUnique({ where: { id: order.id } });
    const finalReservation = await prisma.reservation.findUnique({ where: { id: reservation.id } });
    const finalPayment = await prisma.payment.findUnique({ where: { id: payment.id } });
    expect(finalOrder?.status).toBe("pago");
    expect(finalReservation?.status).toBe("CONSUMED");
    expect(finalPayment?.status).toBe("approved");
  });
});
