import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { Prisma } from "@prisma/client";
import "./setup";

import { createApp } from "../src/app";
import { prisma } from "../src/lib/prisma";
import { cleanDatabase, generateTestToken } from "./helpers";

const app = createApp();
const token = generateTestToken();
const authHeader = { Authorization: `Bearer ${token}` };

async function makeOrder(overrides: Partial<Parameters<typeof prisma.order.create>[0]["data"]> = {}) {
  return prisma.order.create({
    data: {
      customerName: "Maria Silva",
      customerPhone: "+55 14 99999-0000",
      items: [{ productId: "prod-1", name: "Ametista", quantity: 1, unitPrice: 300 }],
      totalEstimate: 300,
      ...overrides,
    },
  });
}

async function makePayment(orderId: string, overrides: Partial<Parameters<typeof prisma.payment.create>[0]["data"]> = {}) {
  return prisma.payment.create({
    data: {
      orderId,
      provider: "fake",
      amount: 300,
      pixCopyPaste: "00020126pixcopiaecola",
      pixQrCode: "base64-qr-code-data",
      ...overrides,
    },
  });
}

beforeEach(async () => {
  await cleanDatabase();
});

describe("GET /api/admin/orders", () => {
  it("exige admin autenticado", async () => {
    const res = await request(app).get("/api/admin/orders");
    expect(res.status).toBe(401);
  });

  it("sem pedidos: lista vazia", async () => {
    const res = await request(app).get("/api/admin/orders").set(authHeader);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ items: [], total: 0, page: 1, pageSize: 20 });
  });

  it("lista pedidos mais recentes primeiro, com documento mascarado e total resolvido", async () => {
    const older = await makeOrder({ document: "12345678901", totalEstimate: 300 });
    await new Promise((resolve) => setTimeout(resolve, 5));
    const newer = await makeOrder({
      document: "98765432100",
      totalEstimate: 0,
      totalAmount: 450.5,
    });

    const res = await request(app).get("/api/admin/orders").set(authHeader);

    expect(res.status).toBe(200);
    expect(res.body.total).toBe(2);
    expect(res.body.items.map((i: { id: string }) => i.id)).toEqual([newer.id, older.id]);

    const newerItem = res.body.items[0];
    // feat/order-number: número de exibição sempre presente, ≥1001 (a
    // migration reinicia a sequência nesse valor — ver orderNumber.test.ts)
    // e diferente entre os dois pedidos criados aqui.
    expect(typeof newerItem.orderNumber).toBe("number");
    expect(newerItem.orderNumber).toBeGreaterThanOrEqual(1001);
    expect(res.body.items[1].orderNumber).not.toBe(newerItem.orderNumber);
    expect(newerItem.documentMasked).toBe("*********00");
    expect(newerItem.total).toBe(450.5);
    expect(newerItem.customerName).toBe("Maria Silva");
    expect(newerItem.channel).toBe("whatsapp");
    expect(newerItem.status).toBe("criado");
    expect(newerItem.requiresManualReview).toBe(false);

    const olderItem = res.body.items[1];
    expect(olderItem.documentMasked).toBe("*********01");
    // Sem totalAmount (pedido do WhatsApp) — cai no totalEstimate.
    expect(olderItem.total).toBe(300);
  });

  it("nunca expõe o documento sem máscara, endereço ou e-mail completo", async () => {
    await makeOrder({ document: "12345678901", email: "maria@example.com", street: "Rua X" });

    const res = await request(app).get("/api/admin/orders").set(authHeader);
    const body = JSON.stringify(res.body);

    expect(body).not.toContain("12345678901");
    expect(body).not.toContain("maria@example.com");
    expect(body).not.toContain("Rua X");
  });

  it("pedido sem document (fluxo WhatsApp comum): documentMasked é null", async () => {
    await makeOrder();
    const res = await request(app).get("/api/admin/orders").set(authHeader);
    expect(res.body.items[0].documentMasked).toBeNull();
  });

  it("filtra por status", async () => {
    await makeOrder({ status: "criado" });
    const pago = await makeOrder({ status: "pago" });

    const res = await request(app).get("/api/admin/orders").query({ status: "pago" }).set(authHeader);

    expect(res.body.total).toBe(1);
    expect(res.body.items[0].id).toBe(pago.id);
  });

  it("filtra por canal", async () => {
    const whatsapp = await makeOrder({ channel: "whatsapp" });
    await makeOrder({ channel: "site" });

    const res = await request(app).get("/api/admin/orders").query({ channel: "whatsapp" }).set(authHeader);

    expect(res.body.total).toBe(1);
    expect(res.body.items[0].id).toBe(whatsapp.id);
  });

  it("filtra por orderNumber (feat/order-number)", async () => {
    await makeOrder();
    const target = await makeOrder();

    const res = await request(app).get("/api/admin/orders").query({ orderNumber: target.orderNumber }).set(authHeader);

    expect(res.body.total).toBe(1);
    expect(res.body.items[0].id).toBe(target.id);
    expect(res.body.items[0].orderNumber).toBe(target.orderNumber);
  });

  it("orderNumber combinável com status: só casa quando os dois batem", async () => {
    const match = await makeOrder({ status: "pago" });
    await makeOrder({ status: "criado" }); // mesmo tipo, status diferente — nunca deveria casar

    const matchRes = await request(app)
      .get("/api/admin/orders")
      .query({ orderNumber: match.orderNumber, status: "pago" })
      .set(authHeader);
    expect(matchRes.body.total).toBe(1);
    expect(matchRes.body.items[0].id).toBe(match.id);

    // Mesmo orderNumber, status errado — não deve devolver nada.
    const mismatchRes = await request(app)
      .get("/api/admin/orders")
      .query({ orderNumber: match.orderNumber, status: "criado" })
      .set(authHeader);
    expect(mismatchRes.body.total).toBe(0);
  });

  it("orderNumber inexistente: lista vazia, nunca erro", async () => {
    await makeOrder();
    const res = await request(app).get("/api/admin/orders").query({ orderNumber: 999999 }).set(authHeader);
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(0);
  });

  it("paginação: page/pageSize controlam a janela e o total reflete todos os pedidos", async () => {
    for (let i = 0; i < 3; i++) {
      await makeOrder();
    }

    const res = await request(app).get("/api/admin/orders").query({ page: 2, pageSize: 2 }).set(authHeader);

    expect(res.body.total).toBe(3);
    expect(res.body.items).toHaveLength(1);
    expect(res.body.page).toBe(2);
    expect(res.body.pageSize).toBe(2);
  });

  it("filtra por requiresManualReview (feat/pix-prontidao-aviso-analytics)", async () => {
    await makeOrder({ status: "pago" }); // sem revisão manual
    const emRevisao = await makeOrder({
      status: "expirado",
      requiresManualReview: true,
      manualReviewReason: "Pagamento aprovado com o pedido em status errado",
    });

    const res = await request(app).get("/api/admin/orders").query({ requiresManualReview: "true" }).set(authHeader);

    expect(res.body.total).toBe(1);
    expect(res.body.items[0].id).toBe(emRevisao.id);
  });

  it("sem requiresManualReview na query: mostra tudo (pedidos em revisão manual e os demais)", async () => {
    await makeOrder({ status: "pago" });
    await makeOrder({ status: "expirado", requiresManualReview: true, manualReviewReason: "Motivo X" });

    const res = await request(app).get("/api/admin/orders").set(authHeader);

    expect(res.body.total).toBe(2);
  });

  it("repassa requiresManualReview/manualReviewReason", async () => {
    await makeOrder({
      status: "pago",
      requiresManualReview: true,
      manualReviewReason: "Pagamento aprovado com o pedido em status errado",
    });

    const res = await request(app).get("/api/admin/orders").set(authHeader);

    expect(res.body.items[0].requiresManualReview).toBe(true);
    expect(res.body.items[0].manualReviewReason).toBe("Pagamento aprovado com o pedido em status errado");
  });
});

describe("GET /api/admin/orders/pending-shipment-count", () => {
  it("exige admin autenticado", async () => {
    const res = await request(app).get("/api/admin/orders/pending-shipment-count");
    expect(res.status).toBe(401);
  });

  it("conta só pedidos 'pago'", async () => {
    await makeOrder({ status: "criado" });
    await makeOrder({ status: "pago" });
    await makeOrder({ status: "pago" });
    await makeOrder({ status: "enviado" });

    const res = await request(app).get("/api/admin/orders/pending-shipment-count").set(authHeader);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ count: 2 });
  });

  it("sem pedidos pagos: zero", async () => {
    await makeOrder({ status: "criado" });
    const res = await request(app).get("/api/admin/orders/pending-shipment-count").set(authHeader);
    expect(res.body).toEqual({ count: 0 });
  });
});

describe("GET /api/admin/orders/:id", () => {
  it("exige admin autenticado", async () => {
    const order = await makeOrder();
    const res = await request(app).get(`/api/admin/orders/${order.id}`);
    expect(res.status).toBe(401);
  });

  it("token inválido: 401", async () => {
    const order = await makeOrder();
    const res = await request(app).get(`/api/admin/orders/${order.id}`).set({ Authorization: "Bearer token-invalido" });
    expect(res.status).toBe(401);
  });

  it("pedido inexistente: 404 claro", async () => {
    const res = await request(app).get("/api/admin/orders/nao-existe").set(authHeader);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "pedido_nao_encontrado" });
  });

  it("id malformado (string qualquer, não é um cuid): 404, nunca 500", async () => {
    const res = await request(app).get(`/api/admin/orders/${encodeURIComponent("<script>alert(1)</script>")}`).set(authHeader);
    expect(res.status).toBe(404);
  });

  it("devolve dados completos (e-mail, documento sem máscara, endereço, frete/seguro, pagamentos, revisão manual)", async () => {
    const order = await makeOrder({
      email: "maria@example.com",
      document: "12345678901",
      postalCode: "17500-000",
      street: "Rua das Pedras",
      addressNumber: "123",
      neighborhood: "Centro",
      city: "Marília",
      state: "SP",
      shippingCost: 25.5,
      insuranceCost: 10,
      shippingService: "PAC",
      shippingDeadlineDays: 7,
      itemsTotal: 300,
      totalAmount: 335.5,
      status: "pago",
      requiresManualReview: true,
      manualReviewReason: "Motivo X",
    });
    await makePayment(order.id, { status: "approved", amount: 335.5 });

    const res = await request(app).get(`/api/admin/orders/${order.id}`).set(authHeader);

    expect(res.status).toBe(200);
    // feat/order-number: o detalhe devolve o mesmo orderNumber gravado.
    expect(res.body.orderNumber).toBe(order.orderNumber);
    expect(res.body.email).toBe("maria@example.com");
    expect(res.body.document).toBe("12345678901");
    expect(res.body.street).toBe("Rua das Pedras");
    expect(res.body.city).toBe("Marília");
    expect(res.body.shippingCost).toBe(25.5);
    expect(res.body.insuranceCost).toBe(10);
    expect(res.body.totalAmount).toBe(335.5);
    expect(res.body.requiresManualReview).toBe(true);
    expect(res.body.manualReviewReason).toBe("Motivo X");
    expect(res.body.items).toEqual([{ productId: "prod-1", name: "Ametista", quantity: 1, unitPrice: 300 }]);
    expect(res.body.payments).toHaveLength(1);
    expect(res.body.payments[0].status).toBe("approved");
    expect(res.body.payments[0].amount).toBe(335.5);
  });

  it("nunca inclui pixCopyPaste/pixQrCode do pagamento (irrelevante para o admin, reduz superfície exposta)", async () => {
    const order = await makeOrder();
    await makePayment(order.id);

    const res = await request(app).get(`/api/admin/orders/${order.id}`).set(authHeader);
    const body = JSON.stringify(res.body);

    expect(body).not.toContain("pixcopiaecola");
    expect(body).not.toContain("base64-qr-code-data");
    expect(res.body.payments[0]).not.toHaveProperty("pixCopyPaste");
    expect(res.body.payments[0]).not.toHaveProperty("pixQrCode");
  });

  it("pedido antigo do WhatsApp (sem e-mail/documento/endereço/frete/pagamento): todos os campos ausentes vêm null, nunca erro", async () => {
    const order = await makeOrder();

    const res = await request(app).get(`/api/admin/orders/${order.id}`).set(authHeader);

    expect(res.status).toBe(200);
    expect(res.body.email).toBeNull();
    expect(res.body.document).toBeNull();
    expect(res.body.street).toBeNull();
    expect(res.body.shippingCost).toBeNull();
    expect(res.body.totalAmount).toBeNull();
    expect(res.body.trackingCode).toBeNull();
    expect(res.body.shippedAt).toBeNull();
    expect(res.body.internalNotes).toBeNull();
    expect(res.body.payments).toEqual([]);
  });

  it("items em formato antigo/inesperado (campo faltando, item nulo, items não-array): nunca lança, cada campo ausente vira null", async () => {
    const order = await makeOrder({
      items: [{ productId: "prod-1" }, null, "lixo", { name: "Sem productId nem preço" }],
    });

    const res = await request(app).get(`/api/admin/orders/${order.id}`).set(authHeader);

    expect(res.status).toBe(200);
    expect(res.body.items).toEqual([
      { productId: "prod-1", name: null, quantity: null, unitPrice: null },
      { productId: null, name: "Sem productId nem preço", quantity: null, unitPrice: null },
    ]);
  });

  it("items: Json null (não é array): vira lista vazia, nunca lança", async () => {
    const order = await makeOrder({ items: Prisma.JsonNull });
    const res = await request(app).get(`/api/admin/orders/${order.id}`).set(authHeader);
    expect(res.status).toBe(200);
    expect(res.body.items).toEqual([]);
  });

  it("nome/observação com tentativa de HTML/script: devolve a string tal como está, sem alterar nem quebrar (escapar é responsabilidade do frontend ao exibir)", async () => {
    const payload = '<script>alert("xss")</script>';
    const order = await makeOrder({ customerName: payload, internalNotes: payload });

    const res = await request(app).get(`/api/admin/orders/${order.id}`).set(authHeader);

    expect(res.status).toBe(200);
    expect(res.body.customerName).toBe(payload);
    expect(res.body.internalNotes).toBe(payload);
  });
});

describe("PATCH /api/admin/orders/:id/ship", () => {
  it("exige admin autenticado", async () => {
    const order = await makeOrder({ status: "pago" });
    const res = await request(app).patch(`/api/admin/orders/${order.id}/ship`).send({ trackingCode: "BR123456789" });
    expect(res.status).toBe(401);
  });

  it("pedido inexistente: 404 claro", async () => {
    const res = await request(app)
      .patch("/api/admin/orders/nao-existe/ship")
      .set(authHeader)
      .send({ trackingCode: "BR123456789" });
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "pedido_nao_encontrado" });
  });

  it("transição válida: pago -> enviado, grava trackingCode e shippedAt", async () => {
    const order = await makeOrder({ status: "pago" });

    const res = await request(app).patch(`/api/admin/orders/${order.id}/ship`).set(authHeader).send({ trackingCode: "BR123456789" });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe("enviado");
    expect(res.body.trackingCode).toBe("BR123456789");
    expect(res.body.shippedAt).not.toBeNull();

    const saved = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(saved.status).toBe("enviado");
    expect(saved.trackingCode).toBe("BR123456789");
    expect(saved.shippedAt).not.toBeNull();
  });

  it.each(["criado", "aguardando_pagamento", "enviado", "entregue", "expirado", "cancelado", "reembolsado"] as const)(
    "transição inválida a partir de '%s': 409 claro, nada é alterado",
    async (status) => {
      const order = await makeOrder({ status });

      const res = await request(app).patch(`/api/admin/orders/${order.id}/ship`).set(authHeader).send({ trackingCode: "BR123456789" });

      expect(res.status).toBe(409);
      const saved = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
      expect(saved.status).toBe(status);
      expect(saved.trackingCode).toBeNull();
    }
  );

  it("enviar duas vezes em sequência: a segunda recebe 409, sem duplicar/corromper o pedido", async () => {
    const order = await makeOrder({ status: "pago" });

    const first = await request(app).patch(`/api/admin/orders/${order.id}/ship`).set(authHeader).send({ trackingCode: "BR111" });
    expect(first.status).toBe(200);

    const second = await request(app).patch(`/api/admin/orders/${order.id}/ship`).set(authHeader).send({ trackingCode: "BR222" });
    expect(second.status).toBe(409);

    const saved = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    // O segundo trackingCode NUNCA sobrescreve o primeiro.
    expect(saved.trackingCode).toBe("BR111");
  });

  it("duas requisições simultâneas no mesmo pedido: só uma aplica o efeito (sem duplicar nem corromper)", async () => {
    const order = await makeOrder({ status: "pago" });

    const [a, b] = await Promise.all([
      request(app).patch(`/api/admin/orders/${order.id}/ship`).set(authHeader).send({ trackingCode: "BR-A" }),
      request(app).patch(`/api/admin/orders/${order.id}/ship`).set(authHeader).send({ trackingCode: "BR-B" }),
    ]);

    const statuses = [a.status, b.status].sort();
    expect(statuses).toEqual([200, 409]);

    const saved = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(saved.status).toBe("enviado");
    expect(["BR-A", "BR-B"]).toContain(saved.trackingCode);
  });

  it("rastreio vazio: 400", async () => {
    const order = await makeOrder({ status: "pago" });
    const res = await request(app).patch(`/api/admin/orders/${order.id}/ship`).set(authHeader).send({ trackingCode: "" });
    expect(res.status).toBe(400);
  });

  it("rastreio só com espaços: 400 (trim + min(1))", async () => {
    const order = await makeOrder({ status: "pago" });
    const res = await request(app).patch(`/api/admin/orders/${order.id}/ship`).set(authHeader).send({ trackingCode: "   " });
    expect(res.status).toBe(400);
  });

  it("rastreio muito longo (101 caracteres): 400", async () => {
    const order = await makeOrder({ status: "pago" });
    const res = await request(app)
      .patch(`/api/admin/orders/${order.id}/ship`)
      .set(authHeader)
      .send({ trackingCode: "A".repeat(101) });
    expect(res.status).toBe(400);
  });

  it("rastreio no limite (100 caracteres): aceito", async () => {
    const order = await makeOrder({ status: "pago" });
    const res = await request(app)
      .patch(`/api/admin/orders/${order.id}/ship`)
      .set(authHeader)
      .send({ trackingCode: "A".repeat(100) });
    expect(res.status).toBe(200);
  });

  it("rastreio com espaços nas pontas: grava já sem eles (trim)", async () => {
    const order = await makeOrder({ status: "pago" });
    const res = await request(app)
      .patch(`/api/admin/orders/${order.id}/ship`)
      .set(authHeader)
      .send({ trackingCode: "  BR123  " });
    expect(res.status).toBe(200);
    expect(res.body.trackingCode).toBe("BR123");
  });

  it("rastreio com tentativa de script: grava tal como está (sem executar/alterar), string trim() aplicado normalmente", async () => {
    const order = await makeOrder({ status: "pago" });
    const payload = '<script>alert(1)</script>';
    const res = await request(app).patch(`/api/admin/orders/${order.id}/ship`).set(authHeader).send({ trackingCode: payload });
    expect(res.status).toBe(200);
    expect(res.body.trackingCode).toBe(payload);
  });

  it("sem trackingCode no corpo: 400", async () => {
    const order = await makeOrder({ status: "pago" });
    const res = await request(app).patch(`/api/admin/orders/${order.id}/ship`).set(authHeader).send({});
    expect(res.status).toBe(400);
  });
});

describe("PATCH /api/admin/orders/:id/notes", () => {
  it("exige admin autenticado", async () => {
    const order = await makeOrder();
    const res = await request(app).patch(`/api/admin/orders/${order.id}/notes`).send({ internalNotes: "nota" });
    expect(res.status).toBe(401);
  });

  it("pedido inexistente: 404 claro", async () => {
    const res = await request(app).patch("/api/admin/orders/nao-existe/notes").set(authHeader).send({ internalNotes: "nota" });
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "pedido_nao_encontrado" });
  });

  it("grava a nota independente do status do pedido", async () => {
    const order = await makeOrder({ status: "entregue" });
    const res = await request(app).patch(`/api/admin/orders/${order.id}/notes`).set(authHeader).send({ internalNotes: "Cliente pediu nota fiscal" });
    expect(res.status).toBe(200);
    expect(res.body.internalNotes).toBe("Cliente pediu nota fiscal");

    const saved = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(saved.internalNotes).toBe("Cliente pediu nota fiscal");
  });

  it("string vazia é válida (limpa a nota existente)", async () => {
    const order = await makeOrder({ internalNotes: "nota antiga" });
    const res = await request(app).patch(`/api/admin/orders/${order.id}/notes`).set(authHeader).send({ internalNotes: "" });
    expect(res.status).toBe(200);
    expect(res.body.internalNotes).toBe("");
  });

  it("nota muito longa (5001 caracteres): 400", async () => {
    const order = await makeOrder();
    const res = await request(app)
      .patch(`/api/admin/orders/${order.id}/notes`)
      .set(authHeader)
      .send({ internalNotes: "A".repeat(5001) });
    expect(res.status).toBe(400);
  });

  it("nota com tentativa de HTML/script: grava tal como está, sem alterar", async () => {
    const order = await makeOrder();
    const payload = '<img src=x onerror="alert(1)">';
    const res = await request(app).patch(`/api/admin/orders/${order.id}/notes`).set(authHeader).send({ internalNotes: payload });
    expect(res.status).toBe(200);
    expect(res.body.internalNotes).toBe(payload);
  });

  it("sem internalNotes no corpo: 400", async () => {
    const order = await makeOrder();
    const res = await request(app).patch(`/api/admin/orders/${order.id}/notes`).set(authHeader).send({});
    expect(res.status).toBe(400);
  });
});
