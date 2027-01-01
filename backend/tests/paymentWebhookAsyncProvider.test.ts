import { randomUUID, createHmac, timingSafeEqual } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import "./setup";

// Cobre a B2b (feat/pix-webhook-async): o contrato ASSÍNCRONO de
// PaymentProvider.parseWebhook (ver lib/payment/types.ts) — um provedor real
// (Mercado Pago) manda no webhook só o id do pagamento; o status confiável
// precisa ser CONSULTADO na API dele depois da assinatura validada.
// FakePaymentProvider (fakeProvider.ts/fakePaymentProvider.test.ts) não
// exercita essa consulta (o corpo dele já traz o status, de propósito, sem
// I/O). Este arquivo define um provider de TESTE que simula esse segundo
// passo (fetch mockado, nunca rede real) só para provar que a rota honra o
// contrato descrito em types.ts, sem criar o adaptador real do Mercado Pago
// (isso é escopo da PR C).
vi.mock("../src/lib/email", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/email")>();
  return { ...actual, sendEmail: vi.fn() };
});

vi.mock("../src/lib/payment/providerFactory", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/payment/providerFactory")>();
  return { ...actual, getPaymentProvider: () => asyncTestProviderInstance };
});

import { createApp } from "../src/app";
import { prisma } from "../src/lib/prisma";
import { env } from "../src/lib/env";
import { sendEmail } from "../src/lib/email";
import { cleanDatabase } from "./helpers";
import { __resetShippingQuoteCacheForTests } from "../src/lib/shipping/quoteCache";
import { __resetPostalCodeCacheForTests } from "../src/lib/shipping/viaCep";
import { reservePiece } from "../src/lib/reservation/reservationService";
import { createPixPayment } from "../src/lib/payment/paymentService";
import { InvalidWebhookSignatureError, MalformedWebhookError } from "../src/lib/payment/errors";
import type { CreateChargeInput, CreateChargeOutput, NormalizedWebhookEvent, PaymentProvider } from "../src/lib/payment/types";
import type { PaymentStatus } from "@prisma/client";

const mockedSendEmail = vi.mocked(sendEmail);

const originalShippingEnv = {
  MELHOR_ENVIO_TOKEN: env.MELHOR_ENVIO_TOKEN,
  MELHOR_ENVIO_USER_AGENT: env.MELHOR_ENVIO_USER_AGENT,
  MELHOR_ENVIO_SANDBOX: env.MELHOR_ENVIO_SANDBOX,
  SHIPPING_ORIGIN_CEP: env.SHIPPING_ORIGIN_CEP,
};

const originalEmailEnv = {
  ORDER_NOTIFY_EMAIL: env.ORDER_NOTIFY_EMAIL,
  SMTP_HOST: env.SMTP_HOST,
  SMTP_USER: env.SMTP_USER,
  SMTP_PASSWORD: env.SMTP_PASSWORD,
};

function configureMelhorEnvio() {
  env.MELHOR_ENVIO_TOKEN = "test-token";
  env.MELHOR_ENVIO_USER_AGENT = "Teste (teste@example.com)";
  env.MELHOR_ENVIO_SANDBOX = true;
  env.SHIPPING_ORIGIN_CEP = "01001000";
}

function configureEmail() {
  env.ORDER_NOTIFY_EMAIL = "lojista@example.com";
  env.SMTP_HOST = "smtp.example.com";
  env.SMTP_USER = "usuario";
  env.SMTP_PASSWORD = "senha";
}

// Segredo fixo só para este arquivo de teste — mesmo critério do segredo
// fixo de FakePaymentProvider (fakeProvider.ts): não é segredo de verdade,
// existe só para exercitar a validação de assinatura.
const ASYNC_TEST_WEBHOOK_SECRET = "async-test-provider-webhook-secret-dev-only-nao-e-segredo-de-verdade";

function sign(rawBody: string): string {
  return createHmac("sha256", ASYNC_TEST_WEBHOOK_SECRET).update(rawBody).digest("hex");
}

// Provider de TESTE (não faz parte de src/) que modela o contrato de um
// provedor real: createCharge/getStatus em memória (igual ao fake, sem
// rede) e parseWebhook ASSÍNCRONO — valida a assinatura e o corpo primeiro
// (nenhuma chamada externa antes disso), e só depois consulta (fetch
// mockado) a "API do provedor" pelo status confiável, com timeout curto via
// AbortController (mesmo padrão de lib/shipping/melhorEnvioProvider.ts).
class AsyncTestPaymentProvider implements PaymentProvider {
  readonly name = "async-test";
  private readonly charges = new Map<string, { status: PaymentStatus }>();

  constructor(private readonly consultTimeoutMs: number = 2000) {}

  async createCharge(input: CreateChargeInput): Promise<CreateChargeOutput> {
    const providerPaymentId = `asynctest_${randomUUID()}`;
    this.charges.set(providerPaymentId, { status: "pending" });
    return {
      providerPaymentId,
      status: "pending",
      pixCopyPaste: `ASYNC-TEST-FAKE-PIX-${providerPaymentId}`,
      pixQrCode: Buffer.from(`ASYNC-TEST-QR:${providerPaymentId}`).toString("base64"),
      expiresAt: input.expiresAt,
    };
  }

  async getStatus(providerPaymentId: string): Promise<PaymentStatus> {
    const charge = this.charges.get(providerPaymentId);
    if (!charge) throw new Error(`[async-test] cobrança não encontrada: ${providerPaymentId}`);
    return charge.status;
  }

  async parseWebhook(headers: Record<string, string>, rawBody: string | Buffer): Promise<NormalizedWebhookEvent> {
    const body = typeof rawBody === "string" ? rawBody : rawBody.toString("utf8");

    // 1) Assinatura SEMPRE primeiro — nenhuma chamada externa/consulta antes
    // disso (ver teste "assinatura inválida" abaixo, que confirma fetch
    // nunca chamado).
    const signatureHeader = headers["x-async-test-signature"];
    if (!signatureHeader) throw new InvalidWebhookSignatureError();
    const expected = sign(body);
    const expectedBuf = Buffer.from(expected, "utf8");
    const receivedBuf = Buffer.from(signatureHeader, "utf8");
    if (expectedBuf.length !== receivedBuf.length || !timingSafeEqual(expectedBuf, receivedBuf)) {
      throw new InvalidWebhookSignatureError();
    }

    // 2) Corpo bem formado — também antes de qualquer consulta externa.
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      throw new MalformedWebhookError("corpo não é um JSON válido");
    }
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      typeof (parsed as Record<string, unknown>).providerPaymentId !== "string" ||
      typeof (parsed as Record<string, unknown>).eventId !== "string"
    ) {
      throw new MalformedWebhookError("faltam campos obrigatórios (providerPaymentId/eventId)");
    }
    const { providerPaymentId, eventId } = parsed as { providerPaymentId: string; eventId: string };

    // 3) SÓ AGORA consulta o status confiável — corpo real de um provedor
    // real não traz status, só o id (ver types.ts).
    const status = await this.consultStatus(providerPaymentId);

    return { provider: this.name, providerPaymentId, status, eventId, occurredAt: new Date() };
  }

  private async consultStatus(providerPaymentId: string): Promise<PaymentStatus> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.consultTimeoutMs);
    try {
      const res = await fetch(`https://provider.test/payments/${providerPaymentId}`, { signal: controller.signal });
      if (!res.ok) throw new Error(`[async-test] consulta ao provedor falhou: HTTP ${res.status}`);
      const data = (await res.json()) as { status: PaymentStatus };
      return data.status;
    } finally {
      clearTimeout(timer);
    }
  }
}

let asyncTestProviderInstance: AsyncTestPaymentProvider;

const app = createApp();

async function makeProduct() {
  return prisma.product.create({
    data: { name: "Peça de teste", slug: `peca-${Math.random().toString(36).slice(2)}`, price: 500, weightGrams: 100, sizeCm: 5 },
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
      totalEstimate: 500,
    },
  });
}

// Mesmo fetch mockado de viaCep/Melhor Envio que paymentWebhook.routes.test.ts
// usa (mockPacFetch) — createPixPayment sempre recalcula o frete congelado
// do pedido (computeOrderTotals) antes de cobrar; nada aqui tem relação com
// o contrato assíncrono do webhook, é só o preço/peça existir de verdade.
function mockShippingFetch(price = "35.70") {
  return vi.fn().mockImplementation(async (url: string) => {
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
    throw new Error(`fetch não esperado para ${url} (setup de frete)`);
  });
}

async function setupPendingPayment() {
  const product = await makeProduct();
  const order = await makeOrder(product.id);
  await reservePiece(product.id, order.id);
  // Fetch de frete só durante o setup — cada teste troca o global fetch
  // (vi.stubGlobal) pelo mock de CONSULTA ao provedor assim que o Payment já
  // existe, antes de mandar o webhook.
  vi.stubGlobal("fetch", mockShippingFetch());
  const payment = await createPixPayment(order.id);
  return { product, order, payment };
}

function buildWebhookBody(providerPaymentId: string, eventId: string = randomUUID()) {
  return JSON.stringify({ eventId, providerPaymentId });
}

function signedWebhook(providerPaymentId: string, eventId?: string) {
  const rawBody = buildWebhookBody(providerPaymentId, eventId);
  return { rawBody, headers: { "x-async-test-signature": sign(rawBody) } };
}

function mockConsultResolves(status: PaymentStatus) {
  const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ status }) } as Response);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function mockConsultHttpError(status = 502) {
  const fetchMock = vi.fn().mockResolvedValue({ ok: false, status } as Response);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function mockConsultNetworkError() {
  const fetchMock = vi.fn().mockRejectedValue(new Error("ECONNREFUSED: provider.test indisponível"));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

// Respeita o AbortSignal de verdade (ver AsyncTestPaymentProvider.consultStatus)
// — a promessa só rejeita quando o controller aborta, exercitando o
// setTimeout/AbortController real do provider, não só o sintoma final.
function mockConsultNeverRespondsUntilAborted() {
  const fetchMock = vi.fn().mockImplementation(
    (_url: string, init: { signal: AbortSignal }) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () => reject(new DOMException("A consulta excedeu o tempo limite", "AbortError")));
      })
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(async () => {
  await cleanDatabase();
  __resetShippingQuoteCacheForTests();
  __resetPostalCodeCacheForTests();
  configureMelhorEnvio();
  asyncTestProviderInstance = new AsyncTestPaymentProvider();
  process.env.PAYMENTS_ENABLED = "true";
  process.env.PAYMENT_PROVIDER = "async-test";
  mockedSendEmail.mockReset().mockResolvedValue(undefined);
});

afterEach(async () => {
  Object.assign(env, originalShippingEnv, originalEmailEnv);
  delete process.env.PAYMENTS_ENABLED;
  delete process.env.PAYMENT_PROVIDER;
  vi.unstubAllGlobals();
  await cleanDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("POST /api/payments/webhook — contrato assíncrono (provider de teste)", () => {
  it("consulta com sucesso: status confiável vem da API do provedor, 200, Payment/Order atualizados", async () => {
    const { order, payment } = await setupPendingPayment();
    const fetchMock = mockConsultResolves("approved");
    const { rawBody, headers } = signedWebhook(payment.providerPaymentId!);

    const res = await request(app).post("/api/payments/webhook").set("Content-Type", "application/json").set(headers).send(rawBody);

    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((await prisma.payment.findUnique({ where: { id: payment.id } }))?.status).toBe("approved");
    expect((await prisma.order.findUnique({ where: { id: order.id } }))?.status).toBe("pago");
  });

  it("falha da consulta (HTTP de erro do provedor): 500, nenhuma mudança de estado, NUNCA 200 (provedor deve reentregar)", async () => {
    const { payment } = await setupPendingPayment();
    mockConsultHttpError(502);
    const { rawBody, headers } = signedWebhook(payment.providerPaymentId!);

    const res = await request(app).post("/api/payments/webhook").set("Content-Type", "application/json").set(headers).send(rawBody);

    expect(res.status).toBe(500);
    expect((await prisma.payment.findUnique({ where: { id: payment.id } }))?.status).toBe("pending");
  });

  it("timeout na consulta (AbortController de verdade): 500, nenhuma mudança de estado", async () => {
    asyncTestProviderInstance = new AsyncTestPaymentProvider(20); // timeout curto só para o teste não esperar 2s
    const { payment } = await setupPendingPayment();
    mockConsultNeverRespondsUntilAborted();
    const { rawBody, headers } = signedWebhook(payment.providerPaymentId!);

    const res = await request(app).post("/api/payments/webhook").set("Content-Type", "application/json").set(headers).send(rawBody);

    expect(res.status).toBe(500);
    expect((await prisma.payment.findUnique({ where: { id: payment.id } }))?.status).toBe("pending");
  });

  it("erro de rede na consulta (sem timeout, conexão recusada): 500, nenhuma mudança de estado", async () => {
    const { payment } = await setupPendingPayment();
    mockConsultNetworkError();
    const { rawBody, headers } = signedWebhook(payment.providerPaymentId!);

    const res = await request(app).post("/api/payments/webhook").set("Content-Type", "application/json").set(headers).send(rawBody);

    expect(res.status).toBe(500);
    expect((await prisma.payment.findUnique({ where: { id: payment.id } }))?.status).toBe("pending");
  });

  it("assinatura inválida: 401, NUNCA chama a API do provedor (consulta nunca acontece antes da assinatura)", async () => {
    const { payment } = await setupPendingPayment();
    const fetchMock = mockConsultResolves("approved");
    const rawBody = buildWebhookBody(payment.providerPaymentId!);

    const res = await request(app)
      .post("/api/payments/webhook")
      .set("Content-Type", "application/json")
      .set("x-async-test-signature", "assinatura-propositalmente-errada")
      .send(rawBody);

    expect(res.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
    expect((await prisma.payment.findUnique({ where: { id: payment.id } }))?.status).toBe("pending");
  });

  it("corpo malformado (sem providerPaymentId/eventId): 400, NUNCA chama a API do provedor", async () => {
    await setupPendingPayment();
    const fetchMock = mockConsultResolves("approved");
    const rawBody = JSON.stringify({ foo: "bar" });
    const headers = { "x-async-test-signature": sign(rawBody) };

    const res = await request(app).post("/api/payments/webhook").set("Content-Type", "application/json").set(headers).send(rawBody);

    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("evento duplicado (idempotência intacta): consulta roda nas duas entregas, mas e-mail e baixa de reserva só uma vez", async () => {
    configureEmail();
    const { order, payment, product } = await setupPendingPayment();
    const fetchMock = mockConsultResolves("approved");
    const { rawBody, headers } = signedWebhook(payment.providerPaymentId!, "evt-async-dup");

    const first = await request(app).post("/api/payments/webhook").set("Content-Type", "application/json").set(headers).send(rawBody);
    await vi.waitFor(() => expect(mockedSendEmail).toHaveBeenCalledTimes(1));

    const second = await request(app).post("/api/payments/webhook").set("Content-Type", "application/json").set(headers).send(rawBody);
    // Dá chance de um eventual segundo envio (incorreto) rodar antes de checar.
    await new Promise((resolve) => setImmediate(resolve));

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    // A consulta ao provedor roda nas DUAS entregas (o provedor real não tem
    // como saber, só pelo webhook, que já processamos este evento antes) —
    // quem garante a idempotência é applyPaymentEvent (paymentService.ts),
    // não o provider.
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect((await prisma.order.findUnique({ where: { id: order.id } }))?.status).toBe("pago");
    expect((await prisma.reservation.findFirst({ where: { orderId: order.id, productId: product.id } }))?.status).toBe("CONSUMED");
    expect(mockedSendEmail).toHaveBeenCalledTimes(1);
  });
});
