import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import "./setup";
import { Prisma } from "@prisma/client";
import { prisma } from "../src/lib/prisma";
import { cleanDatabase } from "./helpers";

beforeEach(async () => {
  await cleanDatabase();
});

afterEach(async () => {
  await cleanDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

async function makeProduct() {
  return prisma.product.create({
    data: { name: "Peça de teste", slug: `peca-teste-${Math.random().toString(36).slice(2)}`, price: 100, weightGrams: 100, sizeCm: 5 },
  });
}

async function makeOrder() {
  return prisma.order.create({
    data: { customerName: "Cliente Teste", customerPhone: "+5514999990000", items: [], totalEstimate: 100 },
  });
}

function isPrismaKnownError(err: unknown, code: string): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === code;
}

const future = () => new Date(Date.now() + 15 * 60 * 1000);

describe("Reservation — índice único parcial (productId WHERE status = 'ACTIVE')", () => {
  it("duas reservas ACTIVE para o mesmo productId: a segunda falha (unique violation)", async () => {
    const product = await makeProduct();
    const order1 = await makeOrder();
    const order2 = await makeOrder();

    await prisma.reservation.create({
      data: { productId: product.id, orderId: order1.id, status: "ACTIVE", expiresAt: future() },
    });

    await expect(
      prisma.reservation.create({
        data: { productId: product.id, orderId: order2.id, status: "ACTIVE", expiresAt: future() },
      })
    ).rejects.toSatisfy((err: unknown) => isPrismaKnownError(err, "P2002"));

    expect(await prisma.reservation.count({ where: { productId: product.id } })).toBe(1);
  });

  it("uma ACTIVE e uma RELEASED para o mesmo productId coexistem sem erro", async () => {
    const product = await makeProduct();
    const order1 = await makeOrder();
    const order2 = await makeOrder();

    await prisma.reservation.create({
      data: { productId: product.id, orderId: order1.id, status: "RELEASED", expiresAt: future() },
    });
    await prisma.reservation.create({
      data: { productId: product.id, orderId: order2.id, status: "ACTIVE", expiresAt: future() },
    });

    expect(await prisma.reservation.count({ where: { productId: product.id } })).toBe(2);
    expect(await prisma.reservation.count({ where: { productId: product.id, status: "ACTIVE" } })).toBe(1);
  });

  it("depois de liberar (ACTIVE -> RELEASED), uma nova reserva ACTIVE para a mesma peça passa", async () => {
    const product = await makeProduct();
    const order1 = await makeOrder();
    const order2 = await makeOrder();

    const first = await prisma.reservation.create({
      data: { productId: product.id, orderId: order1.id, status: "ACTIVE", expiresAt: future() },
    });
    await prisma.reservation.update({ where: { id: first.id }, data: { status: "RELEASED" } });

    const second = await prisma.reservation.create({
      data: { productId: product.id, orderId: order2.id, status: "ACTIVE", expiresAt: future() },
    });

    expect(second.status).toBe("ACTIVE");
    expect(await prisma.reservation.count({ where: { productId: product.id, status: "ACTIVE" } })).toBe(1);
  });
});

describe("Reservation — FK com Product e Order", () => {
  it("productId inexistente falha (FK)", async () => {
    const order = await makeOrder();
    await expect(
      prisma.reservation.create({ data: { productId: "produto-que-nao-existe", orderId: order.id, expiresAt: future() } })
    ).rejects.toSatisfy((err: unknown) => isPrismaKnownError(err, "P2003"));
  });

  it("orderId inexistente falha (FK)", async () => {
    const product = await makeProduct();
    await expect(
      prisma.reservation.create({ data: { productId: product.id, orderId: "pedido-que-nao-existe", expiresAt: future() } })
    ).rejects.toSatisfy((err: unknown) => isPrismaKnownError(err, "P2003"));
  });

  it("apagar o Product em cascata apaga a Reservation (onDelete: Cascade)", async () => {
    const product = await makeProduct();
    const order = await makeOrder();
    const reservation = await prisma.reservation.create({
      data: { productId: product.id, orderId: order.id, expiresAt: future() },
    });

    await prisma.product.delete({ where: { id: product.id } });

    expect(await prisma.reservation.findUnique({ where: { id: reservation.id } })).toBeNull();
  });

  it("apagar o Order em cascata apaga a Reservation (onDelete: Cascade)", async () => {
    const product = await makeProduct();
    const order = await makeOrder();
    const reservation = await prisma.reservation.create({
      data: { productId: product.id, orderId: order.id, expiresAt: future() },
    });

    await prisma.order.delete({ where: { id: order.id } });

    expect(await prisma.reservation.findUnique({ where: { id: reservation.id } })).toBeNull();
  });
});

describe("Payment — unicidade de (provider, providerPaymentId)", () => {
  it("mesmo provider + providerPaymentId: a segunda gravação falha (unique violation)", async () => {
    const order = await makeOrder();
    await prisma.payment.create({
      data: { orderId: order.id, provider: "mercadopago", providerPaymentId: "mp-123", amount: 100 },
    });

    await expect(
      prisma.payment.create({
        data: { orderId: order.id, provider: "mercadopago", providerPaymentId: "mp-123", amount: 100 },
      })
    ).rejects.toSatisfy((err: unknown) => isPrismaKnownError(err, "P2002"));
  });

  it("mesmo provider com providerPaymentId NULO nas duas: NÃO conflita (NULL é distinto no Postgres)", async () => {
    // Dois PEDIDOS diferentes de propósito (feat/pagamento-frete-pedido
    // acrescentou um índice único parcial em (orderId) WHERE status='pending'
    // — um mesmo pedido não pode ter duas linhas pending; isso é testado à
    // parte, não aqui. Este teste é só sobre (provider, providerPaymentId)).
    const order1 = await makeOrder();
    const order2 = await makeOrder();
    await prisma.payment.create({ data: { orderId: order1.id, provider: "mercadopago", amount: 100 } });
    await prisma.payment.create({ data: { orderId: order2.id, provider: "mercadopago", amount: 200 } });

    expect(await prisma.payment.count({ where: { orderId: { in: [order1.id, order2.id] } } })).toBe(2);
  });

  it("providerPaymentId igual mas provider diferente: NÃO conflita", async () => {
    // Dois pedidos diferentes pelo mesmo motivo do teste acima.
    const order1 = await makeOrder();
    const order2 = await makeOrder();
    await prisma.payment.create({
      data: { orderId: order1.id, provider: "mercadopago", providerPaymentId: "123", amount: 100 },
    });
    await prisma.payment.create({
      data: { orderId: order2.id, provider: "fake", providerPaymentId: "123", amount: 100 },
    });

    expect(await prisma.payment.count({ where: { orderId: { in: [order1.id, order2.id] } } })).toBe(2);
  });
});

describe("Payment — FK com Order", () => {
  it("orderId inexistente falha (FK)", async () => {
    await expect(
      prisma.payment.create({ data: { orderId: "pedido-que-nao-existe", provider: "fake", amount: 100 } })
    ).rejects.toSatisfy((err: unknown) => isPrismaKnownError(err, "P2003"));
  });

  it("apagar um Order com Payment vinculado falha (onDelete: Restrict, nunca perde histórico de cobrança)", async () => {
    const order = await makeOrder();
    await prisma.payment.create({ data: { orderId: order.id, provider: "fake", amount: 100 } });

    await expect(prisma.order.delete({ where: { id: order.id } })).rejects.toSatisfy((err: unknown) =>
      isPrismaKnownError(err, "P2003")
    );

    expect(await prisma.order.findUnique({ where: { id: order.id } })).not.toBeNull();
  });

  it("valores default: method=PIX, status=pending, currency=BRL", async () => {
    const order = await makeOrder();
    const payment = await prisma.payment.create({ data: { orderId: order.id, provider: "fake", amount: 100 } });

    expect(payment.method).toBe("PIX");
    expect(payment.status).toBe("pending");
    expect(payment.currency).toBe("BRL");
  });
});

describe("Order — status novo (migração de dado histórico)", () => {
  it("Order criado sem status explícito recebe o default 'criado'", async () => {
    const order = await makeOrder();
    expect(order.status).toBe("criado");
  });

  it("aceita todos os estados do enum ao atualizar", async () => {
    const order = await makeOrder();
    for (const status of [
      "aguardando_pagamento",
      "pago",
      "enviado",
      "entregue",
      "expirado",
      "cancelado",
      "reembolsado",
      "criado",
    ] as const) {
      const updated = await prisma.order.update({ where: { id: order.id }, data: { status } });
      expect(updated.status).toBe(status);
    }
  });

  it("campos novos do checkout futuro são nullable e country tem default BR", async () => {
    const order = await makeOrder();
    expect(order.email).toBeNull();
    expect(order.document).toBeNull();
    expect(order.postalCode).toBeNull();
    expect(order.street).toBeNull();
    expect(order.addressNumber).toBeNull();
    expect(order.complement).toBeNull();
    expect(order.neighborhood).toBeNull();
    expect(order.city).toBeNull();
    expect(order.state).toBeNull();
    expect(order.country).toBe("BR");
  });
});
