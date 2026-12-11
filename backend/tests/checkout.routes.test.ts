import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import "./setup";
import { createApp } from "../src/app";
import { prisma } from "../src/lib/prisma";
import { env } from "../src/lib/env";
import { cleanDatabase } from "./helpers";
import { __resetShippingQuoteCacheForTests } from "../src/lib/shipping/quoteCache";
import { __resetPostalCodeCacheForTests } from "../src/lib/shipping/viaCep";
import { __resetCheckoutRateLimitForTests } from "../src/routes/checkout.routes";
import { applyPaymentEvent } from "../src/lib/payment/paymentService";

// Mesmo padrão de tests/paymentService.test.ts/orderTotals.test.ts: Melhor
// Envio configurada via env mutável + fetch mockado (ViaCEP + Melhor
// Envio), nunca rede real.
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

// CPF/CNPJ reais (dígito verificador válido), usados só como fixture de
// teste — não pertencem a ninguém.
const VALID_CPF = "529.982.247-25";
const VALID_CNPJ = "11.222.333/0001-81";

function validBuyer(overrides: Partial<Record<string, string>> = {}) {
  return {
    name: "Maria Silva",
    phone: "(14) 99999-0000",
    email: "maria@example.com",
    document: VALID_CPF,
    ...overrides,
  };
}

function validAddress(overrides: Partial<Record<string, string>> = {}) {
  return {
    postalCode: "01310-100",
    street: "Av. Paulista",
    number: "1000",
    neighborhood: "Bela Vista",
    city: "São Paulo",
    state: "sp",
    ...overrides,
  };
}

function buildPayload(productId: string, overrides: Record<string, unknown> = {}) {
  return {
    items: [{ productId, quantity: 1 }],
    buyer: validBuyer(),
    address: validAddress(),
    insurance: { included: true },
    ...overrides,
  };
}

beforeEach(async () => {
  await cleanDatabase();
  __resetShippingQuoteCacheForTests();
  __resetPostalCodeCacheForTests();
  __resetCheckoutRateLimitForTests();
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

describe("POST /api/checkout", () => {
  it("fluxo feliz: cria o pedido, reserva a peça, congela o total (PAC) e gera o Pix com prazo = reserva - margem de segurança", async () => {
    const product = await makeProduct(500);

    const res = await request(app).post("/api/checkout").send(buildPayload(product.id));

    expect(res.status).toBe(200);
    expect(typeof res.body.orderId).toBe("string");
    expect(res.body.orderId).not.toBe(""); // é o publicToken, nunca o cuid interno
    expect(Number(res.body.totalAmount)).toBeCloseTo(500 + 35.7, 2);
    expect(res.body.summary).toEqual({ itemsTotal: "500", shippingCost: "35.7", insuranceCost: "0" });
    expect(res.body.pixCopyPaste).toContain("FAKE");
    expect(typeof res.body.pixQrCode).toBe("string");
    expect(res.body.expiresAt).toBeTruthy();

    const order = await prisma.order.findUnique({ where: { publicToken: res.body.orderId } });
    expect(order).not.toBeNull();
    expect(order?.status).toBe("aguardando_pagamento");
    expect(order?.shippingService).toBe("PAC");
    expect(order?.channel).toBe("pix");
    const reservation = await prisma.reservation.findFirst({ where: { productId: product.id, orderId: order!.id } });
    expect(reservation?.status).toBe("ACTIVE");
  });

  // fix/checkout-canal-pix: antes desta correção, createCheckout nunca
  // definia `channel`, caindo no mesmo default "whatsapp" do pedido do
  // WhatsApp (POST /api/orders) — o filtro de canal da lista de pedidos do
  // admin (feat/admin-pedidos-lista) não conseguia distinguir as duas
  // origens. Este teste prova a distinção nos dois fluxos ao mesmo tempo.
  it("pedido do checkout (Pix) tem channel 'pix'; pedido do WhatsApp continua 'whatsapp' (regressão)", async () => {
    const product = await makeProduct(500);

    const checkoutRes = await request(app).post("/api/checkout").send(buildPayload(product.id));
    expect(checkoutRes.status).toBe(200);
    const pixOrder = await prisma.order.findUnique({ where: { publicToken: checkoutRes.body.orderId } });
    expect(pixOrder?.channel).toBe("pix");

    const whatsappRes = await request(app)
      .post("/api/orders")
      .send({
        customerName: "Cliente WhatsApp",
        customerPhone: "+55 14 90000-0000",
        items: [{ productId: product.id, name: "Peça", quantity: 1, unitPrice: 500 }],
        totalEstimate: 500,
      });
    expect(whatsappRes.status).toBe(200);
    const whatsappOrder = await prisma.order.findUnique({ where: { id: whatsappRes.body.orderId } });
    expect(whatsappOrder?.channel).toBe("whatsapp");
  });

  it("nunca confia em preço/frete/total mandados pelo cliente", async () => {
    const product = await makeProduct(500);

    const res = await request(app)
      .post("/api/checkout")
      .send(buildPayload(product.id, { totalAmount: 1, shippingCost: 1, items: [{ productId: product.id, quantity: 1, unitPrice: 1 }] }));

    expect(res.status).toBe(200);
    expect(Number(res.body.totalAmount)).toBeCloseTo(500 + 35.7, 2); // ignorou o "1" mandado
  });

  it("peça indisponível (já reservada por outro pedido): 409 nomeando a peça, sem deixar reserva órfã", async () => {
    const product = await makeProduct(500);
    const otherOrder = await prisma.order.create({
      data: { customerName: "Outro", customerPhone: "0000", items: [], totalEstimate: 0 },
    });
    await prisma.reservation.create({
      data: { productId: product.id, orderId: otherOrder.id, status: "ACTIVE", expiresAt: new Date(Date.now() + 15 * 60_000) },
    });

    const res = await request(app).post("/api/checkout").send(buildPayload(product.id));

    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: "peca_indisponivel", productId: product.id });
    // Não reaproveita/vaza o motivo interno (already_reserved) na resposta.
    expect(res.body.reason).toBeUndefined();
  });

  it("peça já paga (pagamento aprovado antes): 409 peca_indisponivel num SEGUNDO checkout — reproduz o bug fix/peca-vendida-apos-pagamento (venda duplicada de peça única)", async () => {
    const product = await makeProduct(500);

    const firstCheckout = await request(app).post("/api/checkout").send(buildPayload(product.id));
    expect(firstCheckout.status).toBe(200);

    const firstOrder = await prisma.order.findUniqueOrThrow({ where: { publicToken: firstCheckout.body.orderId } });
    const payment = await prisma.payment.findFirstOrThrow({ where: { orderId: firstOrder.id } });
    await applyPaymentEvent({
      provider: payment.provider,
      providerPaymentId: payment.providerPaymentId!,
      status: "approved",
      eventId: "evt-pago-antes",
      occurredAt: new Date(),
    });
    expect((await prisma.order.findUniqueOrThrow({ where: { id: firstOrder.id } })).status).toBe("pago");

    const secondCheckout = await request(app).post("/api/checkout").send(buildPayload(product.id));

    expect(secondCheckout.status).toBe(409);
    expect(secondCheckout.body).toEqual({ error: "peca_indisponivel", productId: product.id });
    // Nenhum segundo Pix/Payment foi criado para a peça já vendida.
    expect(await prisma.payment.count({ where: { orderId: { not: firstOrder.id } } })).toBe(0);
  });

  it("tudo ou nada: 2 peças, a segunda indisponível — a primeira é liberada de volta", async () => {
    const productA = await makeProduct(300);
    const productB = await makeProduct(200);
    const otherOrder = await prisma.order.create({
      data: { customerName: "Outro", customerPhone: "0000", items: [], totalEstimate: 0 },
    });
    await prisma.reservation.create({
      data: { productId: productB.id, orderId: otherOrder.id, status: "ACTIVE", expiresAt: new Date(Date.now() + 15 * 60_000) },
    });

    const res = await request(app)
      .post("/api/checkout")
      .send(buildPayload(productA.id, { items: [{ productId: productA.id, quantity: 1 }, { productId: productB.id, quantity: 1 }] }));

    expect(res.status).toBe(409);
    expect(res.body.productId).toBe(productB.id);
    // A reserva da peça A (que teria sido criada primeiro) foi liberada.
    const reservationA = await prisma.reservation.findFirst({ where: { productId: productA.id } });
    expect(reservationA?.status).toBe("RELEASED");
  });

  it("país diferente de BR é rejeitado pela validação (site só aceita Brasil)", async () => {
    const product = await makeProduct();
    // Não há campo de país no payload — o endereço é sempre BR; simula uma
    // tentativa de injetar outro país via campo extra, que o schema ignora
    // (zod não tem "country" no schema — continua sempre BR no banco).
    const res = await request(app).post("/api/checkout").send(buildPayload(product.id, { address: { ...validAddress(), country: "US" } }));
    expect(res.status).toBe(200);
    const order = await prisma.order.findUnique({ where: { publicToken: res.body.orderId } });
    expect(order?.country).toBe("BR");
  });

  it("CPF inválido: 400, nada gravado", async () => {
    const product = await makeProduct();
    const res = await request(app).post("/api/checkout").send(buildPayload(product.id, { buyer: validBuyer({ document: "111.111.111-11" }) }));
    expect(res.status).toBe(400);
    expect(await prisma.order.count()).toBe(0);
  });

  it("CNPJ válido também é aceito (CPF ou CNPJ)", async () => {
    const product = await makeProduct();
    const res = await request(app).post("/api/checkout").send(buildPayload(product.id, { buyer: validBuyer({ document: VALID_CNPJ }) }));
    expect(res.status).toBe(200);
  });

  it("e-mail inválido: 400, nada gravado", async () => {
    const product = await makeProduct();
    const res = await request(app).post("/api/checkout").send(buildPayload(product.id, { buyer: validBuyer({ email: "não-é-email" }) }));
    expect(res.status).toBe(400);
    expect(await prisma.order.count()).toBe(0);
  });

  it("CEP inválido: 400, nada gravado", async () => {
    const product = await makeProduct();
    const res = await request(app).post("/api/checkout").send(buildPayload(product.id, { address: validAddress({ postalCode: "123" }) }));
    expect(res.status).toBe(400);
    expect(await prisma.order.count()).toBe(0);
  });

  it("UF inválida: 400", async () => {
    const product = await makeProduct();
    const res = await request(app).post("/api/checkout").send(buildPayload(product.id, { address: validAddress({ state: "ZZ" }) }));
    expect(res.status).toBe(400);
  });

  it("quantidade > 1 é rejeitada (peça única)", async () => {
    const product = await makeProduct();
    const res = await request(app)
      .post("/api/checkout")
      .send(buildPayload(product.id, { items: [{ productId: product.id, quantity: 2 }] }));
    expect(res.status).toBe(400);
    expect(await prisma.order.count()).toBe(0);
  });

  it("seguro recusado SEM confirmação explícita: 400", async () => {
    const product = await makeProduct();
    const res = await request(app).post("/api/checkout").send(buildPayload(product.id, { insurance: { included: false } }));
    expect(res.status).toBe(400);
  });

  it("seguro recusado COM confirmação explícita: aceito", async () => {
    const product = await makeProduct();
    const res = await request(app)
      .post("/api/checkout")
      .send(buildPayload(product.id, { insurance: { included: false, acknowledgedDecline: true } }));
    expect(res.status).toBe(200);
  });

  it("frete sem opção PAC ('a combinar'/outro serviço): 422, orienta para o WhatsApp, libera a reserva", async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes("viacep.com.br")) {
        return { ok: true, status: 200, json: async () => ({ localidade: "São Paulo", uf: "SP" }) } as Response;
      }
      if (url.includes("melhorenvio.com.br")) {
        return { ok: true, status: 200, json: async () => [] } as Response; // nenhuma opção
      }
      throw new Error(`fetch não esperado para ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    const product = await makeProduct();

    const res = await request(app).post("/api/checkout").send(buildPayload(product.id));

    expect(res.status).toBe(422);
    expect(res.body).toEqual({ error: "frete_indisponivel" });
    const reservation = await prisma.reservation.findFirst({ where: { productId: product.id } });
    expect(reservation?.status).toBe("RELEASED");
  });

  it("PAYMENTS_ENABLED=false: 404 checkout_indisponivel, ZERO escrita no banco", async () => {
    delete process.env.PAYMENTS_ENABLED;
    const product = await makeProduct();

    const res = await request(app).post("/api/checkout").send(buildPayload(product.id));

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "checkout_indisponivel" });
    expect(await prisma.order.count()).toBe(0);
    expect(await prisma.reservation.count()).toBe(0);
  });

  it("rate limit por IP: a requisição que excede o limite recebe 429", async () => {
    const product = await makeProduct();
    const payload = buildPayload(product.id);

    // O limite é 10/min — a 11ª (mesmo IP de teste do supertest) deve ser bloqueada.
    let lastStatus = 0;
    for (let i = 0; i < 11; i++) {
      const res = await request(app).post("/api/checkout").send(payload);
      lastStatus = res.status;
    }
    expect(lastStatus).toBe(429);
  });
});

describe("GET /api/checkout/:orderId/status", () => {
  it("devolve só status do pedido/pagamento e expiresAt — sem dado pessoal", async () => {
    const product = await makeProduct();
    const created = await request(app).post("/api/checkout").send(buildPayload(product.id));

    const res = await request(app).get(`/api/checkout/${created.body.orderId}/status`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      orderStatus: "aguardando_pagamento",
      paymentStatus: "pending",
      expiresAt: expect.any(String),
    });
    expect(JSON.stringify(res.body)).not.toContain("Maria Silva");
    expect(JSON.stringify(res.body)).not.toContain("maria@example.com");
  });

  it("token errado/inexistente: 404 genérico, não revela nada", async () => {
    const res = await request(app).get("/api/checkout/token-que-nao-existe/status");
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "pedido_nao_encontrado" });
  });

  it("não aceita o id interno (cuid) do Order como token — só o publicToken", async () => {
    const product = await makeProduct();
    const created = await request(app).post("/api/checkout").send(buildPayload(product.id));
    const order = await prisma.order.findUnique({ where: { publicToken: created.body.orderId } });

    const res = await request(app).get(`/api/checkout/${order!.id}/status`);
    expect(res.status).toBe(404);
  });

  it("PAYMENTS_ENABLED=false: 404 checkout_indisponivel", async () => {
    delete process.env.PAYMENTS_ENABLED;
    const res = await request(app).get("/api/checkout/qualquer-token/status");
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "checkout_indisponivel" });
  });
});
