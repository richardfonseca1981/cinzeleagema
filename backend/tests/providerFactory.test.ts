import { afterEach, describe, expect, it, vi } from "vitest";
import "./setup";

// IMPORTANTE: cada teste recarrega providerFactory.ts via resetModules (para
// variar NODE_ENV/PAYMENT_PROVIDER sem reiniciar o processo — mesmo padrão
// de backend/tests/email.test.ts). Isso também recarrega fakeProvider.ts e
// errors.ts como módulos NOVOS — por isso as asserções abaixo NUNCA usam
// `instanceof`/comparação de classe contra um import estático deste arquivo
// (seria uma classe "diferente" da que o módulo recarregado produz, mesmo
// sendo definida pelo mesmo código-fonte). Em vez disso, checam `.name` da
// instância e a mensagem do erro — nenhum dos dois depende de identidade de
// módulo.
async function loadFactory() {
  vi.resetModules();
  return import("../src/lib/payment/providerFactory");
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("getPaymentProvider", () => {
  it("sem PAYMENT_PROVIDER definida: usa 'fake' por padrão", async () => {
    vi.stubEnv("PAYMENT_PROVIDER", "");
    const { getPaymentProvider } = await loadFactory();

    const provider = getPaymentProvider();

    expect(provider.name).toBe("fake");
    expect(typeof provider.createCharge).toBe("function");
  });

  it("PAYMENT_PROVIDER=fake explícito também funciona", async () => {
    vi.stubEnv("PAYMENT_PROVIDER", "fake");
    const { getPaymentProvider } = await loadFactory();

    expect(getPaymentProvider().name).toBe("fake");
  });

  it("PAYMENT_PROVIDER=mercadopago: erro claro dizendo que ainda não está implementado", async () => {
    vi.stubEnv("PAYMENT_PROVIDER", "mercadopago");
    const { getPaymentProvider } = await loadFactory();

    expect(() => getPaymentProvider()).toThrow("ainda não está implementado");
  });

  it("valor desconhecido: erro claro citando o nome recebido", async () => {
    vi.stubEnv("PAYMENT_PROVIDER", "stripe");
    const { getPaymentProvider } = await loadFactory();

    expect(() => getPaymentProvider()).toThrow(/desconhecido.*stripe/);
  });

  it("NODE_ENV=production sem PAYMENTS_ALLOW_FAKE: fake é bloqueado", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("PAYMENT_PROVIDER", "fake");
    vi.stubEnv("PAYMENTS_ALLOW_FAKE", "");
    // env.ts exige DATABASE_URL/JWT_SECRET — já estão no .env carregado por
    // tests/setup.ts; só NODE_ENV muda aqui.
    const { getPaymentProvider } = await loadFactory();

    expect(() => getPaymentProvider()).toThrow("PAYMENTS_ALLOW_FAKE");
  });

  it("NODE_ENV=production COM PAYMENTS_ALLOW_FAKE=true: fake é permitido", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("PAYMENT_PROVIDER", "fake");
    vi.stubEnv("PAYMENTS_ALLOW_FAKE", "true");
    const { getPaymentProvider } = await loadFactory();

    expect(getPaymentProvider().name).toBe("fake");
  });

  it("NODE_ENV=development (ou test): fake sempre permitido, mesmo sem a flag", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("PAYMENT_PROVIDER", "fake");
    vi.stubEnv("PAYMENTS_ALLOW_FAKE", "");
    const { getPaymentProvider } = await loadFactory();

    expect(getPaymentProvider().name).toBe("fake");
  });
});

describe("isPaymentsEnabled", () => {
  it("sem a variável: false por padrão", async () => {
    vi.stubEnv("PAYMENTS_ENABLED", "");
    const { isPaymentsEnabled } = await loadFactory();
    expect(isPaymentsEnabled()).toBe(false);
  });

  it("PAYMENTS_ENABLED=true: true", async () => {
    vi.stubEnv("PAYMENTS_ENABLED", "true");
    const { isPaymentsEnabled } = await loadFactory();
    expect(isPaymentsEnabled()).toBe(true);
  });

  it("qualquer outro valor (ex.: '1'): false — só a string exata 'true' liga", async () => {
    vi.stubEnv("PAYMENTS_ENABLED", "1");
    const { isPaymentsEnabled } = await loadFactory();
    expect(isPaymentsEnabled()).toBe(false);
  });
});
