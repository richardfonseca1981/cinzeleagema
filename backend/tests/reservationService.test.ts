import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "./setup";
import { prisma } from "../src/lib/prisma";
import { cleanDatabase } from "./helpers";
import {
  consumeReservation,
  expireStaleReservations,
  getReservationTtlMinutes,
  PieceUnavailableError,
  releaseReservation,
  reservePiece,
  ReservationExpiredError,
  ReservationNotFoundError,
} from "../src/lib/reservation/reservationService";

beforeEach(async () => {
  await cleanDatabase();
});

afterEach(async () => {
  await cleanDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

async function makeProduct(overrides: Partial<{ active: boolean; trackStock: boolean; stockQty: number | null }> = {}) {
  return prisma.product.create({
    data: {
      name: "Peça de teste",
      slug: `peca-teste-${Math.random().toString(36).slice(2)}`,
      price: 100,
      weightGrams: 100,
      sizeCm: 5,
      active: overrides.active ?? true,
      trackStock: overrides.trackStock ?? false,
      stockQty: overrides.stockQty,
    },
  });
}

async function makeOrder(status?: "criado" | "aguardando_pagamento" | "pago" | "enviado" | "entregue") {
  return prisma.order.create({
    data: {
      customerName: "Cliente Teste",
      customerPhone: "+5514999990000",
      items: [],
      totalEstimate: 100,
      ...(status ? { status } : {}),
    },
  });
}

const past = () => new Date(Date.now() - 60_000);
const future = () => new Date(Date.now() + 15 * 60_000);

describe("reservePiece", () => {
  it("reserva normal: cria ACTIVE com expiresAt = now + TTL padrão (30min)", async () => {
    const product = await makeProduct();
    const order = await makeOrder();
    const now = new Date("2026-01-01T12:00:00.000Z");

    const result = await reservePiece(product.id, order.id, now);

    expect(result.status).toBe("ACTIVE");
    expect(result.productId).toBe(product.id);
    expect(result.orderId).toBe(order.id);
    expect(result.expiresAt.getTime()).toBe(now.getTime() + 30 * 60_000);
  });

  it("peça inexistente: PieceUnavailableError(not_found)", async () => {
    const order = await makeOrder();
    await expect(reservePiece("produto-que-nao-existe", order.id)).rejects.toSatisfy(
      (err: unknown) => err instanceof PieceUnavailableError && err.reason === "not_found"
    );
  });

  it("peça inativa: PieceUnavailableError(inactive)", async () => {
    const product = await makeProduct({ active: false });
    const order = await makeOrder();
    await expect(reservePiece(product.id, order.id)).rejects.toSatisfy(
      (err: unknown) => err instanceof PieceUnavailableError && err.reason === "inactive"
    );
  });

  it("peça com trackStock e stockQty<=0: PieceUnavailableError(out_of_stock)", async () => {
    const product = await makeProduct({ trackStock: true, stockQty: 0 });
    const order = await makeOrder();
    await expect(reservePiece(product.id, order.id)).rejects.toSatisfy(
      (err: unknown) => err instanceof PieceUnavailableError && err.reason === "out_of_stock"
    );
  });

  it("segunda reserva da mesma peça (pedido diferente) é bloqueada: PieceUnavailableError(already_reserved)", async () => {
    const product = await makeProduct();
    const order1 = await makeOrder();
    const order2 = await makeOrder();

    await reservePiece(product.id, order1.id);

    await expect(reservePiece(product.id, order2.id)).rejects.toSatisfy(
      (err: unknown) => err instanceof PieceUnavailableError && err.reason === "already_reserved"
    );
    expect(await prisma.reservation.count({ where: { productId: product.id, status: "ACTIVE" } })).toBe(1);
  });

  it("reserva ACTIVE vencida e nunca limpa NÃO bloqueia uma reserva nova (limpeza acontece dentro de reservePiece)", async () => {
    const product = await makeProduct();
    const staleOrder = await makeOrder();
    const newOrder = await makeOrder();

    await prisma.reservation.create({
      data: { productId: product.id, orderId: staleOrder.id, status: "ACTIVE", expiresAt: past() },
    });

    const result = await reservePiece(product.id, newOrder.id);

    expect(result.status).toBe("ACTIVE");
    const stale = await prisma.reservation.findFirst({ where: { orderId: staleOrder.id } });
    expect(stale?.status).toBe("EXPIRED");
  });

  it("idempotente: mesma (productId, orderId) com reserva ACTIVE ainda válida devolve a existente, sem criar outra linha", async () => {
    const product = await makeProduct();
    const order = await makeOrder();

    const first = await reservePiece(product.id, order.id);
    const second = await reservePiece(product.id, order.id);

    expect(second.id).toBe(first.id);
    expect(await prisma.reservation.count({ where: { productId: product.id, orderId: order.id } })).toBe(1);
  });

  it("concorrência: N chamadas simultâneas para a mesma peça (pedidos diferentes) — exatamente 1 sucesso", async () => {
    const product = await makeProduct();
    const orders = await Promise.all(Array.from({ length: 5 }, () => makeOrder()));

    const outcomes = await Promise.allSettled(orders.map((order) => reservePiece(product.id, order.id)));

    const fulfilled = outcomes.filter((o) => o.status === "fulfilled");
    const rejected = outcomes.filter((o) => o.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(4);
    for (const r of rejected) {
      if (r.status === "rejected") expect(r.reason).toBeInstanceOf(PieceUnavailableError);
    }
    expect(await prisma.reservation.count({ where: { productId: product.id, status: "ACTIVE" } })).toBe(1);
  });

  it("depois de release, uma nova reserva (pedido diferente) para a mesma peça passa", async () => {
    const product = await makeProduct();
    const order1 = await makeOrder();
    const order2 = await makeOrder();

    const first = await reservePiece(product.id, order1.id);
    await releaseReservation(first.id);

    const second = await reservePiece(product.id, order2.id);
    expect(second.status).toBe("ACTIVE");
    expect(await prisma.reservation.count({ where: { productId: product.id, status: "ACTIVE" } })).toBe(1);
  });
});

describe("releaseReservation", () => {
  it("ACTIVE -> RELEASED", async () => {
    const product = await makeProduct();
    const order = await makeOrder();
    const reservation = await reservePiece(product.id, order.id);

    const result = await releaseReservation(reservation.id);

    expect(result.status).toBe("RELEASED");
  });

  it("idempotente: chamar duas vezes não lança e mantém RELEASED", async () => {
    const product = await makeProduct();
    const order = await makeOrder();
    const reservation = await reservePiece(product.id, order.id);

    await releaseReservation(reservation.id);
    const second = await releaseReservation(reservation.id);

    expect(second.status).toBe("RELEASED");
  });

  it("não mexe em CONSUMED", async () => {
    const product = await makeProduct();
    const order = await makeOrder();
    const reservation = await reservePiece(product.id, order.id);
    await consumeReservation(reservation.id);

    const result = await releaseReservation(reservation.id);

    expect(result.status).toBe("CONSUMED");
  });

  it("id inexistente: ReservationNotFoundError", async () => {
    await expect(releaseReservation("reserva-que-nao-existe")).rejects.toBeInstanceOf(ReservationNotFoundError);
  });
});

describe("consumeReservation", () => {
  it("ACTIVE e não vencida -> CONSUMED", async () => {
    const product = await makeProduct();
    const order = await makeOrder();
    const reservation = await reservePiece(product.id, order.id);

    const result = await consumeReservation(reservation.id);

    expect(result.status).toBe("CONSUMED");
  });

  it("vencida (ACTIVE mas expiresAt no passado): ReservationExpiredError, sem consumir", async () => {
    const product = await makeProduct();
    const order = await makeOrder();
    const reservation = await prisma.reservation.create({
      data: { productId: product.id, orderId: order.id, status: "ACTIVE", expiresAt: past() },
    });

    await expect(consumeReservation(reservation.id)).rejects.toBeInstanceOf(ReservationExpiredError);

    const reloaded = await prisma.reservation.findUnique({ where: { id: reservation.id } });
    expect(reloaded?.status).toBe("ACTIVE"); // consumeReservation nunca muda estado sozinho ao detectar vencida
  });

  it("idempotente: consumir uma reserva já CONSUMED não lança", async () => {
    const product = await makeProduct();
    const order = await makeOrder();
    const reservation = await reservePiece(product.id, order.id);
    await consumeReservation(reservation.id);

    const result = await consumeReservation(reservation.id);

    expect(result.status).toBe("CONSUMED");
  });

  it("RELEASED não pode ser consumida: ReservationExpiredError", async () => {
    const product = await makeProduct();
    const order = await makeOrder();
    const reservation = await reservePiece(product.id, order.id);
    await releaseReservation(reservation.id);

    await expect(consumeReservation(reservation.id)).rejects.toBeInstanceOf(ReservationExpiredError);
  });

  it("id inexistente: ReservationNotFoundError", async () => {
    await expect(consumeReservation("reserva-que-nao-existe")).rejects.toBeInstanceOf(ReservationNotFoundError);
  });
});

describe("expireStaleReservations", () => {
  it("pedido em 'criado' com reserva vencida vira 'expirado'", async () => {
    const product = await makeProduct();
    const order = await makeOrder("criado");
    await prisma.reservation.create({
      data: { productId: product.id, orderId: order.id, status: "ACTIVE", expiresAt: past() },
    });

    const result = await expireStaleReservations();

    expect(result).toEqual({ reservationsExpired: 1, ordersExpired: 1 });
    const reloadedOrder = await prisma.order.findUnique({ where: { id: order.id } });
    expect(reloadedOrder?.status).toBe("expirado");
    const reloadedReservation = await prisma.reservation.findFirst({ where: { orderId: order.id } });
    expect(reloadedReservation?.status).toBe("EXPIRED");
  });

  it("pedido em 'aguardando_pagamento' com reserva vencida vira 'expirado'", async () => {
    const product = await makeProduct();
    const order = await makeOrder("aguardando_pagamento");
    await prisma.reservation.create({
      data: { productId: product.id, orderId: order.id, status: "ACTIVE", expiresAt: past() },
    });

    await expireStaleReservations();

    const reloadedOrder = await prisma.order.findUnique({ where: { id: order.id } });
    expect(reloadedOrder?.status).toBe("expirado");
  });

  it("NUNCA mexe num pedido 'pago' (ou enviado/entregue), mesmo com reserva vencida pendurada", async () => {
    const product = await makeProduct();
    const order = await makeOrder("pago");
    await prisma.reservation.create({
      data: { productId: product.id, orderId: order.id, status: "ACTIVE", expiresAt: past() },
    });

    const result = await expireStaleReservations();

    expect(result.reservationsExpired).toBe(1); // a reserva em si sempre é limpa
    expect(result.ordersExpired).toBe(0); // mas o pedido pago nunca é tocado
    const reloadedOrder = await prisma.order.findUnique({ where: { id: order.id } });
    expect(reloadedOrder?.status).toBe("pago");
    const reloadedReservation = await prisma.reservation.findFirst({ where: { orderId: order.id } });
    expect(reloadedReservation?.status).toBe("EXPIRED");
  });

  it("pedido com outra reserva ACTIVE ainda válida não é movido para 'expirado'", async () => {
    const productA = await makeProduct();
    const productB = await makeProduct();
    const order = await makeOrder("criado");
    await prisma.reservation.create({
      data: { productId: productA.id, orderId: order.id, status: "ACTIVE", expiresAt: past() },
    });
    await prisma.reservation.create({
      data: { productId: productB.id, orderId: order.id, status: "ACTIVE", expiresAt: future() },
    });

    const result = await expireStaleReservations();

    expect(result.ordersExpired).toBe(0);
    const reloadedOrder = await prisma.order.findUnique({ where: { id: order.id } });
    expect(reloadedOrder?.status).toBe("criado");
  });

  it("sem nenhuma reserva vencida: contagens zeradas, nada muda", async () => {
    const product = await makeProduct();
    const order = await makeOrder("criado");
    await prisma.reservation.create({
      data: { productId: product.id, orderId: order.id, status: "ACTIVE", expiresAt: future() },
    });

    const result = await expireStaleReservations();

    expect(result).toEqual({ reservationsExpired: 0, ordersExpired: 0 });
  });
});

describe("getReservationTtlMinutes", () => {
  const original = process.env.RESERVATION_TTL_MINUTES;

  afterEach(() => {
    if (original === undefined) delete process.env.RESERVATION_TTL_MINUTES;
    else process.env.RESERVATION_TTL_MINUTES = original;
  });

  it("sem a variável: usa o padrão de 30 minutos", () => {
    delete process.env.RESERVATION_TTL_MINUTES;
    expect(getReservationTtlMinutes()).toBe(30);
  });

  it("variável com inteiro positivo válido: usa o valor configurado", () => {
    process.env.RESERVATION_TTL_MINUTES = "15";
    expect(getReservationTtlMinutes()).toBe(15);
  });

  it.each(["abc", "0", "-5", "1.5", ""])("valor inválido (%s) cai no padrão de 30 minutos", (value) => {
    process.env.RESERVATION_TTL_MINUTES = value;
    expect(getReservationTtlMinutes()).toBe(30);
  });
});
