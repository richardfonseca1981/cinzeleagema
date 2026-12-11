import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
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
