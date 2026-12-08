import { randomUUID, createHmac } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import "./setup";
import { createApp } from "../src/app";
import { prisma } from "../src/lib/prisma";
import { env } from "../src/lib/env";
import { cleanDatabase } from "./helpers";
import { __resetShippingQuoteCacheForTests } from "../src/lib/shipping/quoteCache";
import { __resetPostalCodeCacheForTests } from "../src/lib/shipping/viaCep";
import { reservePiece } from "../src/lib/reservation/reservationService";
import { createPixPayment } from "../src/lib/payment/paymentService";
import { __signWithWrongSecretForTests } from "../src/lib/payment/fakeProvider";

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

function mockPacFetch(price = "35.70") {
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

const app = createApp();

async function makeProduct(price = 500) {
  return prisma.product.create({
    data: { name: "Peça de teste", slug: `peca-${Math.random().toString(36).slice(2)}`, price, weightGrams: 100, sizeCm: 5 },
  });
}

async function makeOrder(productId: string) {
  return prisma.order.create({
    data: {
      customerName: "Cliente Teste",
      customerPhone: "+5514999990000",
      email: "cliente@example.com",
      postalCode: "01310100",
      items: [{ productId, quantity: 1 }],
      totalEstimate: 0,
    },
  });
}

async function setupPendingPayment() {
  const product = await makeProduct();
  const order = await makeOrder(product.id);
  await reservePiece(product.id, order.id);
  const payment = await createPixPayment(order.id);
  return { product, order, payment };
}

// Mesmo segredo fixo de fakeProvider.ts, duplicado de propósito aqui (mesma
// convenção de tests/fakePaymentProvider.test.ts, signRawBodyForTest — o
// teste não importa uma constante privada do módulo; não é um segredo de
// verdade). Monta o corpo do webhook diretamente, sem depender do estado em
// memória de nenhuma instância de FakePaymentProvider — só precisa bater
// com o providerPaymentId gravado no banco pelo Payment real.
function signRawBody(rawBody: string): Record<string, string> {
  const secret = "fake-provider-webhook-secret-dev-only-nao-e-segredo-de-verdade";
  return { "x-fake-signature": createHmac("sha256", secret).update(rawBody).digest("hex") };
}

function buildWebhookBody(providerPaymentId: string, status: string, eventId: string = randomUUID()) {
  return JSON.stringify({ eventId, providerPaymentId, status, occurredAt: new Date().toISOString() });
}

function signedWebhook(providerPaymentId: string, status: string, eventId?: string) {
  const rawBody = buildWebhookBody(providerPaymentId, status, eventId);
  return { rawBody, headers: signRawBody(rawBody) };
}

beforeEach(async () => {
  await cleanDatabase();
  __resetShippingQuoteCacheForTests();
  __resetPostalCodeCacheForTests();
  configureMelhorEnvio();
  mockPacFetch();
  process.env.PAYMENTS_ENABLED = "true";
});

afterEach(async () => {
  Object.assign(env, originalShippingEnv);
  vi.unstubAllGlobals();
  delete process.env.PAYMENTS_ENABLED;
  await cleanDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("POST /api/payments/webhook", () => {
  it("assinatura inválida: 401, nenhuma mudança de estado", async () => {
    const { payment } = await setupPendingPayment();
    const { rawBody } = signedWebhook(payment.providerPaymentId!, "approved");

    const res = await request(app)
      .post("/api/payments/webhook")
      .set("Content-Type", "application/json")
      .set("x-fake-signature", __signWithWrongSecretForTests(rawBody))
      .send(rawBody);

    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: "assinatura_invalida" });
    expect((await prisma.payment.findUnique({ where: { id: payment.id } }))?.status).toBe("pending");
  });

  it("corpo malformado (JSON inválido), mesmo com assinatura válida para aquele corpo: 400", async () => {
    const rawBody = "{ isto não é json";
    const headers = signRawBody(rawBody);

    const res = await request(app).post("/api/payments/webhook").set("Content-Type", "application/json").set(headers).send(rawBody);

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "corpo_invalido" });
  });

  it("JSON válido mas sem os campos obrigatórios: 400", async () => {
    const rawBody = JSON.stringify({ foo: "bar" });
    const headers = signRawBody(rawBody);

    const res = await request(app).post("/api/payments/webhook").set("Content-Type", "application/json").set(headers).send(rawBody);

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "corpo_invalido" });
  });

  it("evento approved válido: 200, Payment/Order/Reservation atualizados", async () => {
    const { order, payment } = await setupPendingPayment();
    const { rawBody, headers } = signedWebhook(payment.providerPaymentId!, "approved");

    const res = await request(app).post("/api/payments/webhook").set("Content-Type", "application/json").set(headers).send(rawBody);

    expect(res.status).toBe(200);
    expect((await prisma.payment.findUnique({ where: { id: payment.id } }))?.status).toBe("approved");
    expect((await prisma.order.findUnique({ where: { id: order.id } }))?.status).toBe("pago");
  });

  it("evento duplicado (idempotente): reenviar o MESMO evento aprovado não quebra nem duplica efeito", async () => {
    const { order, payment } = await setupPendingPayment();
    const { rawBody, headers } = signedWebhook(payment.providerPaymentId!, "approved", "evt-dup");

    const first = await request(app).post("/api/payments/webhook").set("Content-Type", "application/json").set(headers).send(rawBody);
    const second = await request(app).post("/api/payments/webhook").set("Content-Type", "application/json").set(headers).send(rawBody);

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect((await prisma.order.findUnique({ where: { id: order.id } }))?.status).toBe("pago");
  });

  it("duas chamadas SIMULTÂNEAS do mesmo evento: idempotente, 200 nas duas, estado final único", async () => {
    const { order, payment } = await setupPendingPayment();
    const { rawBody, headers } = signedWebhook(payment.providerPaymentId!, "approved", "evt-concurrent");

    const [a, b] = await Promise.all([
      request(app).post("/api/payments/webhook").set("Content-Type", "application/json").set(headers).send(rawBody),
      request(app).post("/api/payments/webhook").set("Content-Type", "application/json").set(headers).send(rawBody),
    ]);

    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect((await prisma.order.findUnique({ where: { id: order.id } }))?.status).toBe("pago");
  });

  it("'expired' chegando depois de 'approved' já aplicado: ignorado, ainda 200 (nunca regride)", async () => {
    const { order, payment } = await setupPendingPayment();
    const approved = signedWebhook(payment.providerPaymentId!, "approved", "evt-approved");
    await request(app).post("/api/payments/webhook").set("Content-Type", "application/json").set(approved.headers).send(approved.rawBody);

    const expired = signedWebhook(payment.providerPaymentId!, "expired", "evt-expired-late");
    const res = await request(app).post("/api/payments/webhook").set("Content-Type", "application/json").set(expired.headers).send(expired.rawBody);

    expect(res.status).toBe(200);
    expect((await prisma.order.findUnique({ where: { id: order.id } }))?.status).toBe("pago");
    expect((await prisma.payment.findUnique({ where: { id: payment.id } }))?.status).toBe("approved");
  });

  it("approved para um providerPaymentId desconhecido: 200 (ignorado), nunca travado/retentado para sempre", async () => {
    const { rawBody, headers } = signedWebhook("fake_nao-existe-no-banco", "approved");

    const res = await request(app).post("/api/payments/webhook").set("Content-Type", "application/json").set(headers).send(rawBody);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, ignored: true });
  });

  it("PAYMENTS_ENABLED=false: 404 checkout_indisponivel, nenhuma mudança de estado", async () => {
    delete process.env.PAYMENTS_ENABLED;
    const { payment } = await setupPendingPayment();
    const { rawBody, headers } = signedWebhook(payment.providerPaymentId!, "approved");

    const res = await request(app).post("/api/payments/webhook").set("Content-Type", "application/json").set(headers).send(rawBody);

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "checkout_indisponivel" });
    expect((await prisma.payment.findUnique({ where: { id: payment.id } }))?.status).toBe("pending");
  });

  it("não depende de CORS (sem header Origin) — mesma resposta de sempre", async () => {
    const { payment } = await setupPendingPayment();
    const { rawBody, headers } = signedWebhook(payment.providerPaymentId!, "approved");

    const res = await request(app).post("/api/payments/webhook").set("Content-Type", "application/json").set(headers).send(rawBody);
    // Sem .set("Origin", ...) — nenhuma rejeição por falta de Origin.
    expect(res.status).toBe(200);
  });
});
