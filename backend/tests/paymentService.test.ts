import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "./setup";
import { Prisma, type OrderStatus } from "@prisma/client";
import { prisma } from "../src/lib/prisma";
import { env } from "../src/lib/env";
import { cleanDatabase } from "./helpers";
import { __resetShippingQuoteCacheForTests } from "../src/lib/shipping/quoteCache";
import { __resetPostalCodeCacheForTests } from "../src/lib/shipping/viaCep";
import { expireStaleReservations, reservePiece } from "../src/lib/reservation/reservationService";
import { applyPaymentEvent, createPixPayment, paymentDescription, PIX_SAFETY_MARGIN_MINUTES } from "../src/lib/payment/paymentService";
import { MissingReservationError, OrderNotFoundError, PaymentNotFoundError, PixDeadlineTooSoonError } from "../src/lib/payment/errors";
import { InvalidOrderTransitionError } from "../src/lib/orderStatus";
import { FakePaymentProvider } from "../src/lib/payment/fakeProvider";
import type { NormalizedWebhookEvent } from "../src/lib/payment/types";

// Mesmo setup de tests/orderTotals.test.ts (duplicado de propósito — mesma
// convenção já usada no projeto, ver tests/shipping.routes.test.ts e
// tests/shippingFixedBox.routes.test.ts): createPixPayment agora chama
// computeOrderTotals por baixo (feat/pagamento-frete-pedido), que precisa de
// uma cotação de frete de verdade (mockada, nunca rede real).
const originalShippingEnv = {
  MELHOR_ENVIO_TOKEN: env.MELHOR_ENVIO_TOKEN,
  MELHOR_ENVIO_USER_AGENT: env.MELHOR_ENVIO_USER_AGENT,
  MELHOR_ENVIO_SANDBOX: env.MELHOR_ENVIO_SANDBOX,
  SHIPPING_ORIGIN_CEP: env.SHIPPING_ORIGIN_CEP,
};

function configureMelhorEnvio() {
  env.MELHOR_ENVIO_TOKEN = "test-token";
  env.MELHOR_ENVIO_USER_AGENT = "Teste (teste@example.com)";
  env.MELHOR_ENVIO_SANDBOX = true;
  env.SHIPPING_ORIGIN_CEP = "01001000";
}

function mockExternalFetch(price = "35.70") {
  const fetchMock = vi.fn().mockImplementation(async (url: string) => {
    if (url.includes("viacep.com.br")) {
      return { ok: true, status: 200, json: async () => ({ localidade: "São Paulo", uf: "SP" }) } as Response;
    }
    if (url.includes("melhorenvio.com.br")) {
      return {
        ok: true,
        status: 200,
        json: async () => [
          { id: 1, name: "PAC", price, custom_price: price, custom_delivery_range: { min: 8, max: 12 }, company: { name: "Correios" } },
        ],
      } as Response;
    }
    throw new Error(`fetch não esperado para ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(async () => {
  await cleanDatabase();
  __resetShippingQuoteCacheForTests();
  __resetPostalCodeCacheForTests();
  configureMelhorEnvio();
  mockExternalFetch();
});

afterEach(async () => {
  Object.assign(env, originalShippingEnv);
  vi.unstubAllGlobals();
  await cleanDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

const SHIPPING_COST = 35.7; // mesmo valor fixo do mock acima, usado para prever os totais esperados nos testes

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
      postalCode: "01310100",
      items: [{ productId, name: "Peça de teste", quantity: 1, unitPrice }],
      totalEstimate: unitPrice,
      ...(opts.status ? { status: opts.status } : {}),
    },
  });
}

// feat/pix-prontidao-aviso-analytics: a descrição enviada ao provedor Pix
// (o que o comprador vê no app do banco) passa a usar orderNumber.
describe("paymentDescription", () => {
  it("com orderNumber: 'Pedido #<nº> - Cinzel e a Gema'", () => {
    expect(paymentDescription({ id: "cuid-qualquer", orderNumber: 1001 })).toBe("Pedido #1001 - Cinzel e a Gema");
  });

  it("sem orderNumber (null): usa o cuid como alternativa, sem quebrar", () => {
    expect(paymentDescription({ id: "cuid-sem-numero", orderNumber: null })).toBe("Pedido cuid-sem-numero — Cinzel e a Gema");
  });
});

describe("createPixPayment", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("descrição enviada ao provedor usa o orderNumber real do pedido (feat/pix-prontidao-aviso-analytics)", async () => {
    const createChargeSpy = vi.spyOn(FakePaymentProvider.prototype, "createCharge");
    const product = await makeProduct();
    const order = await makeOrder(product.id);
    await reservePiece(product.id, order.id);

    await createPixPayment(order.id);

    expect(createChargeSpy).toHaveBeenCalledWith(
      expect.objectContaining({ description: `Pedido #${order.orderNumber} - Cinzel e a Gema` })
    );
  });


  it("recalcula o valor a partir do Product.price ATUAL + frete recalculado — nunca do unitPrice/totalEstimate do pedido", async () => {
    const product = await makeProduct(500); // preço real
    const order = await makeOrder(product.id, { unitPrice: 1 }); // pedido "mandou" R$1
    await reservePiece(product.id, order.id);

    const payment = await createPixPayment(order.id);

    expect(Number(payment.amount)).toBeCloseTo(500 + SHIPPING_COST, 2);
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

  it("congela o frete no Order antes de cobrar (shippingQuotedAt definido)", async () => {
    const product = await makeProduct();
    const order = await makeOrder(product.id);
    await reservePiece(product.id, order.id);

    await createPixPayment(order.id);

    const reloaded = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(reloaded.shippingQuotedAt).not.toBeNull();
    expect(Number(reloaded.totalAmount)).toBeCloseTo(500 + SHIPPING_COST, 2);
  });

  it("frete já congelado e FRESCO não é recalculado de novo (não bate na rede outra vez)", async () => {
    const product = await makeProduct();
    const order = await makeOrder(product.id);
    await reservePiece(product.id, order.id);

    const fetchMock = mockExternalFetch();
    await createPixPayment(order.id);
    const callsAfterFirst = fetchMock.mock.calls.length;
    expect(callsAfterFirst).toBeGreaterThan(0);

    // Segunda chamada de createPixPayment (idempotente, Payment já pending)
    // nem chega a olhar o frete de novo — devolve o Payment existente.
    await createPixPayment(order.id);
    expect(fetchMock.mock.calls.length).toBe(callsAfterFirst);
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

  it("concorrência: duas chamadas simultâneas para o MESMO pedido — exatamente 1 Payment pending, sem erro cru", async () => {
    const product = await makeProduct();
    const order = await makeOrder(product.id);
    await reservePiece(product.id, order.id);

    const [a, b] = await Promise.all([createPixPayment(order.id), createPixPayment(order.id)]);

    expect(a.id).toBe(b.id); // a perdedora da corrida devolveu o mesmo Payment da vencedora
    expect(await prisma.payment.count({ where: { orderId: order.id, status: "pending" } })).toBe(1);
  });

  it("reserva vencendo em menos de MARGEM+3min: PixDeadlineTooSoonError, nenhum Payment criado (feat/pagamento-checkout-api)", async () => {
    const product = await makeProduct();
    const order = await makeOrder(product.id);
    const now = new Date("2026-01-01T12:00:00.000Z");
    // TTL da reserva propositalmente curto: 4 minutos. Com a margem de
    // segurança de 2 minutos, o prazo ajustado do Pix seria now+2min — menos
    // que o mínimo de 3 minutos exigido para valer a pena gerar o QR.
    await prisma.reservation.create({
      data: { productId: product.id, orderId: order.id, status: "ACTIVE", expiresAt: new Date(now.getTime() + 4 * 60_000) },
    });

    await expect(createPixPayment(order.id, now)).rejects.toBeInstanceOf(PixDeadlineTooSoonError);
    expect(await prisma.payment.count({ where: { orderId: order.id } })).toBe(0);
  });

  it("prazo do Pix = expiresAt da reserva mais curta MENOS a margem de segurança (feat/pagamento-checkout-api)", async () => {
    const product = await makeProduct();
    const order = await makeOrder(product.id);
    const now = new Date("2026-01-01T12:00:00.000Z");
    const reservationExpiresAt = new Date(now.getTime() + 10 * 60_000); // 10 min — bem acima do mínimo
    await prisma.reservation.create({
      data: { productId: product.id, orderId: order.id, status: "ACTIVE", expiresAt: reservationExpiresAt },
    });

    const payment = await createPixPayment(order.id, now);

    const expectedExpiresAt = new Date(reservationExpiresAt.getTime() - PIX_SAFETY_MARGIN_MINUTES * 60_000);
    expect(payment.expiresAt?.toISOString()).toBe(expectedExpiresAt.toISOString());
  });
});

describe("Payment — índice único parcial (orderId) WHERE status = 'pending' (feat/pagamento-frete-pedido)", () => {
  async function makeOrderDirect() {
    return prisma.order.create({
      data: { customerName: "Cliente Teste", customerPhone: "+5514999990000", items: [], totalEstimate: 100 },
    });
  }

  it("duas linhas 'pending' para o mesmo orderId: a segunda falha (unique violation)", async () => {
    const order = await makeOrderDirect();
    await prisma.payment.create({ data: { orderId: order.id, provider: "fake", status: "pending", amount: 100 } });

    await expect(
      prisma.payment.create({ data: { orderId: order.id, provider: "fake", status: "pending", amount: 100 } })
    ).rejects.toSatisfy((err: unknown) => err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002");

    expect(await prisma.payment.count({ where: { orderId: order.id } })).toBe(1);
  });

  it("'pending' + 'approved' para o mesmo orderId coexistem sem erro (tentativa anterior já resolvida)", async () => {
    const order = await makeOrderDirect();
    await prisma.payment.create({ data: { orderId: order.id, provider: "fake", status: "approved", amount: 100 } });
    await prisma.payment.create({ data: { orderId: order.id, provider: "fake", status: "pending", amount: 100 } });

    expect(await prisma.payment.count({ where: { orderId: order.id } })).toBe(2);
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

  it("approved: marca a peça como vendida (Product.active=false) — fix/peca-vendida-apos-pagamento", async () => {
    const { product, payment } = await setupPendingPayment();
    expect(product.active).toBe(true);

    await applyPaymentEvent(approvedEvent(payment));

    expect((await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).active).toBe(false);
  });

  it("approved repetido (webhook duplicado): idempotente, peça continua vendida, sem erro", async () => {
    const { product, payment } = await setupPendingPayment();

    await applyPaymentEvent(approvedEvent(payment, "evt-1"));
    await applyPaymentEvent(approvedEvent(payment, "evt-1"));

    expect((await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).active).toBe(false);
  });

  it("approved: peça já exportada para o Mercado Livre (mlExportedAt) dispara o alerta de pausar anúncio (feat/exportar-mercado-livre)", async () => {
    const { product, payment } = await setupPendingPayment();
    await prisma.product.update({ where: { id: product.id }, data: { mlExportedAt: new Date() } });

    await applyPaymentEvent(approvedEvent(payment));

    expect((await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).mlPauseAlertAt).not.toBeNull();
  });

  it("approved: peça NUNCA exportada para o ML não dispara nenhum alerta", async () => {
    const { product, payment } = await setupPendingPayment();

    await applyPaymentEvent(approvedEvent(payment));

    expect((await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).mlPauseAlertAt).toBeNull();
  });

  it("approved repetido (webhook duplicado) numa peça já alertada: não reseta o timestamp do alerta original", async () => {
    const { product, payment } = await setupPendingPayment();
    await prisma.product.update({ where: { id: product.id }, data: { mlExportedAt: new Date() } });

    await applyPaymentEvent(approvedEvent(payment, "evt-1"));
    const firstAlert = (await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).mlPauseAlertAt;

    await applyPaymentEvent(approvedEvent(payment, "evt-1"));
    const secondAlert = (await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).mlPauseAlertAt;

    expect(secondAlert?.getTime()).toBe(firstAlert?.getTime());
  });

  // feat/pix-prontidao-aviso-analytics: `notification` é só o SINAL que o
  // webhook usa para decidir qual e-mail disparar (ver
  // paymentWebhook.routes.test.ts para o envio de verdade, mockado) —
  // applyPaymentEvent em si nunca manda e-mail, só devolve essa informação.
  it("approved pela primeira vez: notification = { type: 'approved', order }", async () => {
    const { order, payment } = await setupPendingPayment();

    const result = await applyPaymentEvent(approvedEvent(payment));

    expect(result.notification?.type).toBe("approved");
    expect(result.notification?.order.id).toBe(order.id);
  });

  it("approved repetido (webhook duplicado): notification ausente na segunda chamada", async () => {
    const { payment } = await setupPendingPayment();

    await applyPaymentEvent(approvedEvent(payment, "evt-1"));
    const second = await applyPaymentEvent(approvedEvent(payment, "evt-1"));

    expect(second.notification).toBeUndefined();
  });

  it("approved depois da reserva expirar: notification = { type: 'manual_review', order } com o motivo gravado", async () => {
    const { order, reservation, payment } = await setupPendingPayment();
    await prisma.reservation.update({ where: { id: reservation.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await expireStaleReservations(new Date());

    const result = await applyPaymentEvent(approvedEvent(payment));

    expect(result.notification?.type).toBe("manual_review");
    expect(result.notification?.order.id).toBe(order.id);
    expect(result.notification?.order.manualReviewReason).toContain("expirado");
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

  it("refunded depois de approved: NÃO reativa a peça automaticamente, fica anotado para revisão manual", async () => {
    const { order, product, payment } = await setupPendingPayment();
    await applyPaymentEvent(approvedEvent(payment));
    expect((await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).active).toBe(false);

    await applyPaymentEvent({
      provider: "fake",
      providerPaymentId: payment.providerPaymentId!,
      status: "refunded",
      eventId: "evt-2",
      occurredAt: new Date(),
    });

    expect((await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).active).toBe(false);
    const reloadedOrder = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(reloadedOrder.requiresManualReview).toBe(true);
    expect(reloadedOrder.manualReviewReason).toContain("reembolsado");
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

  it("approved chegando DEPOIS da reserva expirar (agendador já rodou): pagamento nunca é perdido, pedido vai para revisão manual, status do pedido NÃO é forçado a 'pago' (feat/pagamento-checkout-api)", async () => {
    const { order, reservation, payment, product } = await setupPendingPayment();

    // Simula o agendador (reservationScheduler) rodando depois que a reserva
    // já venceu — mesmo caminho real de expireStaleReservations, não um
    // atalho de teste.
    const afterExpiry = new Date(Date.now() + 60 * 60_000);
    await prisma.reservation.update({ where: { id: reservation.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await expireStaleReservations(afterExpiry);
    expect((await prisma.order.findUnique({ where: { id: order.id } }))?.status).toBe("expirado");

    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await applyPaymentEvent(approvedEvent(payment));

    // O Payment é gravado aprovado de qualquer forma — nunca perdido/silenciado.
    expect(result.applied).toBe(true);
    expect(result.payment.status).toBe("approved");

    const reloadedOrder = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    // Status do pedido continua "expirado" — NUNCA forçado para "pago" (a
    // máquina de estados não permite expirado->pago, e forçar isso
    // esconderia que a peça pode já ter sido vendida a outra pessoa).
    expect(reloadedOrder.status).toBe("expirado");
    expect(reloadedOrder.requiresManualReview).toBe(true);
    expect(reloadedOrder.manualReviewReason).toContain("expirado");
    expect(consoleErrorSpy).toHaveBeenCalledWith(`[payment] approved-after-expiry order=${order.id}`);
    // approved-after-expiry NUNCA mexe no Product: se a peça já foi vendida
    // a outro comprador nesse meio-tempo, marcar/desmarcar aqui desfaria
    // aquela venda — quem decide é o Felipe, manualmente (fix/peca-vendida-
    // apos-pagamento).
    expect((await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).active).toBe(true);
  });

  it("reserva expirando depois de uma peça já vendida: NÃO reabre a peça (Reservation CONSUMED nunca expira, Product continua inativo)", async () => {
    const { reservation, payment, product } = await setupPendingPayment();
    await applyPaymentEvent(approvedEvent(payment));
    expect((await prisma.reservation.findUniqueOrThrow({ where: { id: reservation.id } })).status).toBe("CONSUMED");
    expect((await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).active).toBe(false);

    // Mesmo que o agendador rode bem depois (reserva já CONSUMED, nunca
    // ACTIVE) — expireStaleReservations só expira reserva ACTIVE, então uma
    // reserva CONSUMED nunca é tocada, e o Product nunca é reativado aqui.
    const longAfter = new Date(Date.now() + 365 * 24 * 60 * 60_000);
    await expireStaleReservations(longAfter);

    expect((await prisma.reservation.findUniqueOrThrow({ where: { id: reservation.id } })).status).toBe("CONSUMED");
    expect((await prisma.product.findUniqueOrThrow({ where: { id: product.id } })).active).toBe(false);
  });

  it("approved repetido DEPOIS de já ter sido flagado para revisão manual: idempotente, não relogga nem refaz a flag", async () => {
    const { order, reservation, payment } = await setupPendingPayment();
    await prisma.reservation.update({ where: { id: reservation.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await expireStaleReservations(new Date());

    await applyPaymentEvent(approvedEvent(payment, "evt-1"));
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await applyPaymentEvent(approvedEvent(payment, "evt-1"));

    expect(result.applied).toBe(true);
    expect(consoleErrorSpy).not.toHaveBeenCalled(); // evento duplicado: nunca reloga o caso crítico
    const reloadedOrder = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(reloadedOrder.status).toBe("expirado");
    expect(reloadedOrder.requiresManualReview).toBe(true);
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
