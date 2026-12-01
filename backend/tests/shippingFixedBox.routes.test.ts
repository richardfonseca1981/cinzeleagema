import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import "./setup";
import { createApp } from "../src/app";
import { prisma } from "../src/lib/prisma";
import { env } from "../src/lib/env";
import { cleanDatabase, generateTestToken } from "./helpers";
import { __resetShippingQuoteCacheForTests } from "../src/lib/shipping/quoteCache";
import { __resetPostalCodeCacheForTests } from "../src/lib/shipping/viaCep";

const app = createApp();
const token = generateTestToken();

const originalShippingEnv = {
  MELHOR_ENVIO_TOKEN: env.MELHOR_ENVIO_TOKEN,
  MELHOR_ENVIO_USER_AGENT: env.MELHOR_ENVIO_USER_AGENT,
  MELHOR_ENVIO_SANDBOX: env.MELHOR_ENVIO_SANDBOX,
  SHIPPING_ORIGIN_CEP: env.SHIPPING_ORIGIN_CEP,
  SHIPPING_PACKAGING_WEIGHT_G: env.SHIPPING_PACKAGING_WEIGHT_G,
  SHIPPING_BOX_LENGTH_CM: env.SHIPPING_BOX_LENGTH_CM,
  SHIPPING_BOX_WIDTH_CM: env.SHIPPING_BOX_WIDTH_CM,
  SHIPPING_BOX_HEIGHT_CM: env.SHIPPING_BOX_HEIGHT_CM,
  SHIPPING_BOX_EXTRA_MARGIN_CM: env.SHIPPING_BOX_EXTRA_MARGIN_CM,
};

function configureMelhorEnvio() {
  env.MELHOR_ENVIO_TOKEN = "test-token";
  env.MELHOR_ENVIO_USER_AGENT = "Teste (teste@example.com)";
  env.MELHOR_ENVIO_SANDBOX = true;
  env.SHIPPING_ORIGIN_CEP = "01001000";
  env.SHIPPING_PACKAGING_WEIGHT_G = 300;
  env.SHIPPING_BOX_LENGTH_CM = 40;
  env.SHIPPING_BOX_WIDTH_CM = 30;
  env.SHIPPING_BOX_HEIGHT_CM = 25;
}

function clearMelhorEnvioConfig() {
  env.MELHOR_ENVIO_TOKEN = "";
  env.MELHOR_ENVIO_USER_AGENT = "";
  env.SHIPPING_ORIGIN_CEP = "";
}

function mockExternalFetch() {
  const fetchMock = vi.fn().mockImplementation(async (url: string) => {
    if (url.includes("viacep.com.br")) {
      return { ok: true, status: 200, json: async () => ({ localidade: "São Paulo", uf: "SP" }) } as Response;
    }
    if (url.includes("melhorenvio.com.br")) {
      return {
        ok: true,
        status: 200,
        json: async () => [
          { id: 1, name: "PAC", price: "37.79", custom_price: "35.70", custom_delivery_range: { min: 8, max: 9 }, company: { name: "Correios" } },
        ],
      } as Response;
    }
    throw new Error(`fetch não esperado para ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

let categoryId: string;

beforeEach(async () => {
  await cleanDatabase();
  __resetShippingQuoteCacheForTests();
  __resetPostalCodeCacheForTests();

  const category = await prisma.category.create({ data: { name: "Pedras", slug: "pedras" } });
  categoryId = category.id;
});

afterEach(() => {
  vi.unstubAllGlobals();
  Object.assign(env, originalShippingEnv);
});

afterAll(async () => {
  await cleanDatabase();
  await prisma.$disconnect();
});

async function createProduct(overrides: Partial<Parameters<typeof prisma.product.create>[0]["data"]> = {}) {
  return prisma.product.create({
    data: {
      name: "Ametista Lapidada",
      slug: `ametista-${Math.random().toString(36).slice(2)}`,
      price: 250.5,
      weightGrams: 80,
      sizeCm: 3,
      categoryId,
      ...overrides,
    },
  });
}

describe("POST /api/shipping/quote — caixa fixa", () => {
  async function quoteBody(productId: string, quantity = 1) {
    return request(app)
      .post("/api/shipping/quote")
      .send({ country: "BR", postalCode: "01001000", items: [{ productId, quantity }] });
  }

  it("envia um único volume com a caixa fixa, peso total e seguro somado", async () => {
    configureMelhorEnvio();
    const fetchMock = mockExternalFetch();
    const product = await createProduct({ price: 100, weightGrams: 80, sizeCm: 3 });

    const res = await quoteBody(product.id, 3);

    expect(res.status).toBe(200);
    const call = fetchMock.mock.calls.find((c) => String(c[0]).includes("melhorenvio.com.br"));
    const payload = JSON.parse(call![1].body);
    expect(payload.products).toEqual([
      { id: "pedido", length: 40, width: 30, height: 25, weight: 0.54, insurance_value: 300, quantity: 1 },
    ]);
  });

  it("campos antigos de embalagem preenchidos não mudam o resultado", async () => {
    configureMelhorEnvio();
    const fetchMock = mockExternalFetch();
    const plain = await createProduct({ weightGrams: 80, sizeCm: 3 });
    const legacy = await createProduct({ weightGrams: 80, sizeCm: 3, packageLengthCm: 10, packageWidthCm: 10, packageHeightCm: 10 });

    await quoteBody(plain.id);
    await quoteBody(legacy.id);

    // Cada consulta faz DUAS chamadas à Melhor Envio (seguro opcional: com e
    // sem valor declarado — ver quoteService.ts) — 4 no total para as 2 peças.
    const bodies = fetchMock.mock.calls
      .filter((c) => String(c[0]).includes("melhorenvio.com.br"))
      .map((c) => JSON.parse(c[1].body).products);
    expect(bodies).toHaveLength(4);
    // peça "plain" (com seguro, sem seguro) === peça "legacy" (com seguro, sem seguro)
    expect(bodies[0]).toEqual(bodies[2]);
    expect(bodies[1]).toEqual(bodies[3]);
  });

  it("responde over_limits sem chamar o provedor para peça maior que 25 cm", async () => {
    configureMelhorEnvio();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const product = await createProduct({ sizeCm: 26 });

    const res = await quoteBody(product.id);

    expect(res.status).toBe(200);
    expect(res.body.unavailable).toEqual({ reason: "over_limits" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("responde over_limits quando o pedido ocupa mais de 60% da caixa", async () => {
    configureMelhorEnvio();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const product = await createProduct({ sizeCm: 10 });

    const res = await quoteBody(product.id, 19);

    expect(res.body.unavailable).toEqual({ reason: "over_limits" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

// feat/frete-caixa-por-peca / feat/frete-caixa-g4: caixas extras (G2/G3/G4)
// escolhidas a partir das 3 medidas reais, só pra pedido de 1 peça/
// quantidade 1 que não cabe em M.
describe("POST /api/shipping/quote — caixas extras (G2/G3/G4, medidas reais)", () => {
  async function quoteBody(productId: string, quantity = 1) {
    return request(app)
      .post("/api/shipping/quote")
      .send({ country: "BR", postalCode: "01001000", items: [{ productId, quantity }] });
  }

  it("peça com 3 medidas reais que não cabe em M: envia a caixa G2 (50x30x25) com embalagem de 500g", async () => {
    configureMelhorEnvio();
    const fetchMock = mockExternalFetch();
    // 40x20x14 real (capela C13) — sizeCm 40 > 25, não cabe em M pelo cubo.
    const product = await createProduct({
      sizeCm: 40,
      weightGrams: 8500,
      price: 3000,
      realLengthCm: 40,
      realWidthCm: 20,
      realHeightCm: 14,
    });

    const res = await quoteBody(product.id);

    expect(res.status).toBe(200);
    expect(res.body.unavailable).toBeNull();
    const call = fetchMock.mock.calls.find((c) => String(c[0]).includes("melhorenvio.com.br"));
    const payload = JSON.parse(call![1].body);
    expect(payload.products).toEqual([
      { id: "pedido", length: 50, width: 30, height: 25, weight: 9, insurance_value: 3000, quantity: 1 },
    ]);
  });

  it("peça com 3 medidas reais que só cabe em G3 (65x45x25)", async () => {
    configureMelhorEnvio();
    const fetchMock = mockExternalFetch();
    // 54x23x10 real (capela C34) — não cabe em G2 (50x30x25), cabe em G3.
    const product = await createProduct({
      sizeCm: 54,
      weightGrams: 12100,
      price: 2420,
      realLengthCm: 54,
      realWidthCm: 23,
      realHeightCm: 10,
    });

    const res = await quoteBody(product.id);

    expect(res.status).toBe(200);
    expect(res.body.unavailable).toBeNull();
    const call = fetchMock.mock.calls.find((c) => String(c[0]).includes("melhorenvio.com.br"));
    const payload = JSON.parse(call![1].body);
    expect(payload.products).toEqual([
      { id: "pedido", length: 65, width: 45, height: 25, weight: 12.6, insurance_value: 2420, quantity: 1 },
    ]);
  });

  it("peça com 3 medidas reais que só cabe em G4 (70x40x30, feat/frete-caixa-g4)", async () => {
    configureMelhorEnvio();
    const fetchMock = mockExternalFetch();
    // 52x24x16 real (capela C18) — ordenado+folga [62,34,26]: não cabe em
    // G2 (50x30x25: 62>50) nem em G3 (65x45x25: 26>25 na altura), cabe em G4.
    const product = await createProduct({
      sizeCm: 52,
      weightGrams: 18100,
      price: 4525,
      realLengthCm: 52,
      realWidthCm: 24,
      realHeightCm: 16,
    });

    const res = await quoteBody(product.id);

    expect(res.status).toBe(200);
    expect(res.body.unavailable).toBeNull();
    const call = fetchMock.mock.calls.find((c) => String(c[0]).includes("melhorenvio.com.br"));
    const payload = JSON.parse(call![1].body);
    expect(payload.products).toEqual([
      { id: "pedido", length: 70, width: 40, height: 30, weight: 18.6, insurance_value: 4525, quantity: 1 },
    ]);
  });

  it("peça com 3 medidas reais que não cabe em NENHUMA caixa, nem G4 (C47, 41x50x10 + folga 5cm) fica over_limits", async () => {
    configureMelhorEnvio();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const product = await createProduct({
      sizeCm: 41,
      weightGrams: 12400,
      price: 4340,
      realLengthCm: 41,
      realWidthCm: 50,
      realHeightCm: 10,
    });

    const res = await quoteBody(product.id);

    expect(res.body.unavailable).toEqual({ reason: "over_limits" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("peça sem as 3 medidas reais e sizeCm > 25 continua over_limits (não testa G2/G3/G4)", async () => {
    configureMelhorEnvio();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const product = await createProduct({ sizeCm: 40, weightGrams: 2000 }); // sem realLengthCm/WidthCm/HeightCm

    const res = await quoteBody(product.id);

    expect(res.body.unavailable).toEqual({ reason: "over_limits" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("pedido com 2 peças, mesmo com medidas reais nas duas, usa a regra do cubo só na caixa M", async () => {
    configureMelhorEnvio();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const a = await createProduct({ sizeCm: 40, weightGrams: 8500, realLengthCm: 40, realWidthCm: 20, realHeightCm: 14 });
    const b = await createProduct({ sizeCm: 38, weightGrams: 9900, realLengthCm: 38, realWidthCm: 20, realHeightCm: 14 });

    const res = await request(app)
      .post("/api/shipping/quote")
      .send({
        country: "BR",
        postalCode: "01001000",
        items: [{ productId: a.id, quantity: 1 }, { productId: b.id, quantity: 1 }],
      });

    expect(res.body.unavailable).toEqual({ reason: "over_limits" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("peça única com medida real mas quantidade 2 usa a regra do cubo só na caixa M", async () => {
    configureMelhorEnvio();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const product = await createProduct({ sizeCm: 40, weightGrams: 8500, realLengthCm: 40, realWidthCm: 20, realHeightCm: 14 });

    const res = await quoteBody(product.id, 2);

    expect(res.body.unavailable).toEqual({ reason: "over_limits" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("dimensões e folga das caixas extras vêm de variáveis de ambiente", async () => {
    configureMelhorEnvio();
    env.SHIPPING_BOX_EXTRA_MARGIN_CM = 0; // sem folga nesta rodada
    const fetchMock = mockExternalFetch();
    // 41x50x10 (C47) não cabe em G3 (65x45x25) com folga 5cm (ver teste
    // acima), mas cabe SEM folga: ordenado [50,41,10] vs [65,45,25].
    const product = await createProduct({
      sizeCm: 41,
      weightGrams: 12400,
      price: 4340,
      realLengthCm: 41,
      realWidthCm: 50,
      realHeightCm: 10,
    });

    const res = await quoteBody(product.id);

    expect(res.status).toBe(200);
    expect(res.body.unavailable).toBeNull();
    const call = fetchMock.mock.calls.find((c) => String(c[0]).includes("melhorenvio.com.br"));
    const payload = JSON.parse(call![1].body);
    expect(payload.products[0]).toMatchObject({ length: 65, width: 45, height: 25 });
  });
});

