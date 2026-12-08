import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "./setup";
import { Prisma } from "@prisma/client";
import { prisma } from "../src/lib/prisma";
import { env } from "../src/lib/env";
import { cleanDatabase } from "./helpers";
import { __resetShippingQuoteCacheForTests } from "../src/lib/shipping/quoteCache";
import { __resetPostalCodeCacheForTests } from "../src/lib/shipping/viaCep";
import { computeOrderTotals, isShippingQuoteFresh, SHIPPING_QUOTE_TTL_MINUTES } from "../src/lib/payment/orderTotals";
import { ShippingQuoteUnavailableError } from "../src/lib/payment/errors";

// Mesmo padrão de tests/shipping.routes.test.ts / shippingFixedBox.routes.test.ts
// (duplicado aqui de propósito — convenção já usada no projeto para esse
// setup, ver os dois arquivos citados): configura a Melhor Envio via env
// mutável e mocka fetch (ViaCEP + Melhor Envio), nunca uma chamada de rede
// de verdade.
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

function clearMelhorEnvioConfig() {
  env.MELHOR_ENVIO_TOKEN = "";
  env.MELHOR_ENVIO_USER_AGENT = "";
  env.SHIPPING_ORIGIN_CEP = "";
}

// `withInsurancePrice`/`withoutInsurancePrice` diferentes de propósito — o
// quoteService faz DUAS chamadas à Melhor Envio (uma com o valor declarado
// real, outra com insurance_value=0, ver insuranceOptional.ts) para montar
// `priceWithoutInsuranceBRL`. Distinguir pelo `insurance_value` do payload
// enviado deixa o mock determinístico sem depender de ordem de chamada.
function mockExternalFetch(withInsurancePrice: string, withoutInsurancePrice: string) {
  const fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
    if (url.includes("viacep.com.br")) {
      return { ok: true, status: 200, json: async () => ({ localidade: "São Paulo", uf: "SP" }) } as Response;
    }
    if (url.includes("melhorenvio.com.br")) {
      const body = JSON.parse(String(init?.body ?? "{}"));
      const insuranceValue = body.products?.[0]?.insurance_value ?? 0;
      const price = insuranceValue > 0 ? withInsurancePrice : withoutInsurancePrice;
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
});

afterEach(async () => {
  Object.assign(env, originalShippingEnv);
  vi.unstubAllGlobals();
  await cleanDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

async function makeProduct(price = 139.93, weightGrams = 500, sizeCm = 10) {
  return prisma.product.create({
    data: { name: "Peça de teste", slug: `peca-${Math.random().toString(36).slice(2)}`, price, weightGrams, sizeCm },
  });
}

async function makeOrder(
  productId: string,
  opts: { quantity?: number; postalCode?: string | null; country?: string; shippingInsurance?: { included: boolean; valueBRL: number | null } | null } = {}
) {
  const quantity = opts.quantity ?? 1;
  return prisma.order.create({
    data: {
      customerName: "Cliente Teste",
      customerPhone: "+5514999990000",
      items: [{ productId, name: "Peça de teste", quantity, unitPrice: 1 }], // unitPrice=1 de propósito: NUNCA deveria ser usado
      totalEstimate: 1,
      postalCode: opts.postalCode === undefined ? "01310100" : opts.postalCode,
      country: opts.country ?? "BR",
      shippingInsurance: opts.shippingInsurance === undefined ? null : (opts.shippingInsurance as Prisma.InputJsonValue | null),
    },
  });
}

describe("computeOrderTotals", () => {
  it("sem seguro (shippingInsurance null): shippingCost = preço sem seguro, insuranceCost = 0", async () => {
    mockExternalFetch("35.70", "35.70");
    configureMelhorEnvio();
    const product = await makeProduct(139.93, 500, 10);
    const order = await makeOrder(product.id);

    const totals = await computeOrderTotals(order.id);

    expect(totals.itemsTotal.toFixed(2)).toBe("139.93");
    expect(totals.shippingCost.toFixed(2)).toBe("35.70");
    expect(totals.insuranceCost.toFixed(2)).toBe("0.00");
    expect(totals.totalAmount.toFixed(2)).toBe("175.63");
  });

  it("com seguro incluído: shippingCost exclui o seguro, insuranceCost é a diferença", async () => {
    mockExternalFetch("37.79", "35.70"); // com seguro: 37.79; sem seguro: 35.70 -> delta 2.09
    configureMelhorEnvio();
    const product = await makeProduct(139.93);
    const order = await makeOrder(product.id, { shippingInsurance: { included: true, valueBRL: 139.93 } });

    const totals = await computeOrderTotals(order.id);

    expect(totals.shippingCost.toFixed(2)).toBe("35.70");
    expect(totals.insuranceCost.toFixed(2)).toBe("2.09");
    expect(totals.totalAmount.toFixed(2)).toBe("177.72"); // 139.93 + 35.70 + 2.09
  });

  it("com seguro recusado (included:false): mesmo preço de sem seguro, insuranceCost = 0", async () => {
    mockExternalFetch("37.79", "35.70");
    configureMelhorEnvio();
    const product = await makeProduct(139.93);
    const order = await makeOrder(product.id, { shippingInsurance: { included: false, valueBRL: null } });

    const totals = await computeOrderTotals(order.id);

    expect(totals.shippingCost.toFixed(2)).toBe("35.70");
    expect(totals.insuranceCost.toFixed(2)).toBe("0.00");
  });

  it("congela os valores no Order (shippingQuotedAt = now, campos persistidos)", async () => {
    mockExternalFetch("35.70", "35.70");
    configureMelhorEnvio();
    const product = await makeProduct();
    const order = await makeOrder(product.id);
    const now = new Date("2026-01-01T12:00:00.000Z");

    await computeOrderTotals(order.id, now);

    const reloaded = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(reloaded.shippingQuotedAt?.toISOString()).toBe(now.toISOString());
    expect(reloaded.shippingService).toBe("PAC");
    expect(reloaded.shippingPostalCode).toBe("01310100");
    expect(Number(reloaded.totalAmount)).toBeCloseTo(175.63, 2);
  });

  it("NUNCA aceita um totalAmount pré-existente — sempre sobrescreve com o valor recalculado no servidor", async () => {
    mockExternalFetch("35.70", "35.70");
    configureMelhorEnvio();
    const product = await makeProduct(139.93);
    const order = await makeOrder(product.id);
    // Simula um valor "injetado" de fora (nunca deveria sobreviver à chamada).
    await prisma.order.update({ where: { id: order.id }, data: { totalAmount: 1, shippingCost: 1, insuranceCost: 1 } });

    const totals = await computeOrderTotals(order.id);

    expect(totals.totalAmount.toFixed(2)).toBe("175.63");
    expect(totals.totalAmount.toFixed(2)).not.toBe("1.00");
  });

  it("pedido fora do Brasil: ShippingQuoteUnavailableError(international)", async () => {
    const product = await makeProduct();
    const order = await makeOrder(product.id, { country: "US", postalCode: "10001" });

    await expect(computeOrderTotals(order.id)).rejects.toSatisfy(
      (err: unknown) => err instanceof ShippingQuoteUnavailableError && err.reason === "international"
    );
  });

  it("pedido sem CEP cadastrado: ShippingQuoteUnavailableError(missing_postal_code)", async () => {
    const product = await makeProduct();
    const order = await makeOrder(product.id, { postalCode: null });

    await expect(computeOrderTotals(order.id)).rejects.toSatisfy(
      (err: unknown) => err instanceof ShippingQuoteUnavailableError && err.reason === "missing_postal_code"
    );
  });

  it("Melhor Envio não configurada (not_configured): ShippingQuoteUnavailableError, nunca inventa valor", async () => {
    clearMelhorEnvioConfig();
    const product = await makeProduct();
    const order = await makeOrder(product.id);

    await expect(computeOrderTotals(order.id)).rejects.toSatisfy(
      (err: unknown) => err instanceof ShippingQuoteUnavailableError && err.reason === "not_configured"
    );
    const reloaded = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(reloaded.totalAmount).toBeNull(); // nada foi congelado numa falha
  });

  it("peça fora dos limites de transporte ('a combinar'): ShippingQuoteUnavailableError(over_limits), nunca inventa valor", async () => {
    configureMelhorEnvio();
    const product = await makeProduct(500, 50000, 200); // 50kg, 200cm — estoura qualquer caixa/limite
    const order = await makeOrder(product.id);

    await expect(computeOrderTotals(order.id)).rejects.toSatisfy(
      (err: unknown) => err instanceof ShippingQuoteUnavailableError && err.reason === "over_limits"
    );
  });

  it("cotação sem opção PAC (só SEDEX habilitado): ShippingQuoteUnavailableError(no_pac_option), nunca cobra outro serviço", async () => {
    configureMelhorEnvio();
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes("viacep.com.br")) {
        return { ok: true, status: 200, json: async () => ({ localidade: "São Paulo", uf: "SP" }) } as Response;
      }
      if (url.includes("melhorenvio.com.br")) {
        return {
          ok: true,
          status: 200,
          json: async () => [
            { id: 2, name: "SEDEX", price: "55.00", custom_price: "55.00", custom_delivery_range: { min: 2, max: 4 }, company: { name: "Correios" } },
          ],
        } as Response;
      }
      throw new Error(`fetch não esperado para ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const product = await makeProduct();
    const order = await makeOrder(product.id);

    await expect(computeOrderTotals(order.id)).rejects.toSatisfy(
      (err: unknown) => err instanceof ShippingQuoteUnavailableError && err.reason === "no_pac_option"
    );
    const reloaded = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(reloaded.totalAmount).toBeNull(); // nada foi congelado numa falha
  });

  it("pedidos antigos (sem nenhum campo de frete) continuam legíveis — tudo null até computeOrderTotals rodar", async () => {
    const product = await makeProduct();
    const order = await makeOrder(product.id);

    const reloaded = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(reloaded.shippingCost).toBeNull();
    expect(reloaded.insuranceCost).toBeNull();
    expect(reloaded.shippingService).toBeNull();
    expect(reloaded.shippingDeadlineDays).toBeNull();
    expect(reloaded.shippingPostalCode).toBeNull();
    expect(reloaded.shippingQuotedAt).toBeNull();
    expect(reloaded.itemsTotal).toBeNull();
    expect(reloaded.totalAmount).toBeNull();
  });

  it("arredondamento: centavos quebrados somam exatamente, sem resíduo de ponto flutuante", async () => {
    mockExternalFetch("18.37", "18.37");
    configureMelhorEnvio();
    const product = await makeProduct(46.64, 500, 10); // 46.64 × 3 = 139.92
    const order = await makeOrder(product.id, { quantity: 3 });

    const totals = await computeOrderTotals(order.id);

    expect(totals.itemsTotal.toFixed(2)).toBe("139.92");
    expect(totals.totalAmount.toFixed(2)).toBe("158.29"); // 139.92 + 18.37
    // Nenhum dos valores tem mais de 2 casas decimais de verdade (sem "lixo"
    // de float tipo 158.28999999999999).
    expect(totals.totalAmount.toString()).toMatch(/^\d+\.\d{2}$/);
  });
});

describe("isShippingQuoteFresh", () => {
  it("sem shippingQuotedAt: nunca é 'fresco'", () => {
    expect(isShippingQuoteFresh({ shippingQuotedAt: null })).toBe(false);
  });

  it("dentro do TTL: fresco", () => {
    const now = new Date("2026-01-01T12:00:00.000Z");
    const quotedAt = new Date(now.getTime() - (SHIPPING_QUOTE_TTL_MINUTES - 1) * 60_000);
    expect(isShippingQuoteFresh({ shippingQuotedAt: quotedAt }, now)).toBe(true);
  });

  it("depois do TTL: não é mais fresco", () => {
    const now = new Date("2026-01-01T12:00:00.000Z");
    const quotedAt = new Date(now.getTime() - (SHIPPING_QUOTE_TTL_MINUTES + 1) * 60_000);
    expect(isShippingQuoteFresh({ shippingQuotedAt: quotedAt }, now)).toBe(false);
  });
});
