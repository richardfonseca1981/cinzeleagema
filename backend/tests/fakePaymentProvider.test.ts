import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { FakePaymentProvider, __signWithWrongSecretForTests } from "../src/lib/payment/fakeProvider";
import { InvalidWebhookSignatureError, MalformedWebhookError } from "../src/lib/payment/errors";

function makeChargeInput(overrides: Partial<Parameters<FakePaymentProvider["createCharge"]>[0]> = {}) {
  return {
    orderId: "order-1",
    amount: 199.9,
    description: "Pedido de teste",
    payer: { name: "Cliente Teste", email: "cliente@example.com", document: "12345678900" },
    expiresAt: new Date(Date.now() + 30 * 60_000),
    idempotencyKey: "payment-1",
    ...overrides,
  };
}

// Mesmo segredo fixo de fakeProvider.ts, duplicado de propósito aqui (o
// teste não importa uma constante privada do módulo) — usado só para montar
// um webhook assinado SEM precisar de uma cobrança já criada (casos de
// corpo malformado, onde simular uma cobrança de verdade não faz sentido).
function signRawBodyForTest(rawBody: string): Record<string, string> {
  const secret = "fake-provider-webhook-secret-dev-only-nao-e-segredo-de-verdade";
  return { "x-fake-signature": createHmac("sha256", secret).update(rawBody).digest("hex") };
}

describe("FakePaymentProvider — createCharge/getStatus", () => {
  it("cria uma cobrança pending com Pix copia-e-cola e QR claramente marcados como FAKE", async () => {
    const provider = new FakePaymentProvider();
    const input = makeChargeInput();
    const charge = await provider.createCharge(input);

    expect(charge.status).toBe("pending");
    expect(charge.providerPaymentId).toMatch(/^fake_/);
    expect(charge.pixCopyPaste).toContain("FAKE");
    expect(charge.pixCopyPaste).not.toMatch(/^00020126\d{2}BR\.GOV\.BCB\.PIX/); // nunca o formato EMV real
    expect(Buffer.from(charge.pixQrCode, "base64").toString("utf8")).toContain("FAKE");
    expect(charge.expiresAt).toEqual(input.expiresAt);
  });

  it("duas cobranças da mesma instância geram providerPaymentId diferentes", async () => {
    const provider = new FakePaymentProvider();
    const a = await provider.createCharge(makeChargeInput());
    const b = await provider.createCharge(makeChargeInput());
    expect(a.providerPaymentId).not.toBe(b.providerPaymentId);
  });

  it("getStatus devolve o status atual da cobrança", async () => {
    const provider = new FakePaymentProvider();
    const charge = await provider.createCharge(makeChargeInput());
    expect(await provider.getStatus(charge.providerPaymentId)).toBe("pending");
  });

  it("getStatus de uma cobrança inexistente lança", async () => {
    const provider = new FakePaymentProvider();
    await expect(provider.getStatus("fake_nao-existe")).rejects.toThrow();
  });
});

describe("FakePaymentProvider — simulação (approve/reject/expire/refund)", () => {
  it.each([
    ["simulateApprove", "approved"],
    ["simulateReject", "rejected"],
    ["simulateExpire", "expired"],
    ["simulateRefund", "refunded"],
  ] as const)("%s muda o status para %s", async (method, expectedStatus) => {
    const provider = new FakePaymentProvider();
    const charge = await provider.createCharge(makeChargeInput());

    provider[method](charge.providerPaymentId);

    expect(await provider.getStatus(charge.providerPaymentId)).toBe(expectedStatus);
  });
});

describe("FakePaymentProvider — parseWebhook", () => {
  it("webhook válido (assinado com o segredo certo) devolve o evento normalizado", async () => {
    const provider = new FakePaymentProvider();
    const charge = await provider.createCharge(makeChargeInput());
    provider.simulateApprove(charge.providerPaymentId);

    const { rawBody, headers } = provider.buildSignedWebhook(charge.providerPaymentId, "evt-1");
    const event = await provider.parseWebhook(headers, rawBody);

    expect(event).toEqual({
      provider: "fake",
      providerPaymentId: charge.providerPaymentId,
      status: "approved",
      eventId: "evt-1",
      occurredAt: expect.any(Date),
    });
  });

  it("aceita o corpo como Buffer (não só string)", async () => {
    const provider = new FakePaymentProvider();
    const charge = await provider.createCharge(makeChargeInput());
    const { rawBody, headers } = provider.buildSignedWebhook(charge.providerPaymentId);

    const event = await provider.parseWebhook(headers, Buffer.from(rawBody, "utf8"));

    expect(event.providerPaymentId).toBe(charge.providerPaymentId);
  });

  it("sem o header de assinatura: InvalidWebhookSignatureError", async () => {
    const provider = new FakePaymentProvider();
    const charge = await provider.createCharge(makeChargeInput());
    const { rawBody } = provider.buildSignedWebhook(charge.providerPaymentId);

    await expect(provider.parseWebhook({}, rawBody)).rejects.toThrow(InvalidWebhookSignatureError);
  });

  it("assinatura calculada com segredo errado: InvalidWebhookSignatureError", async () => {
    const provider = new FakePaymentProvider();
    const charge = await provider.createCharge(makeChargeInput());
    const { rawBody } = provider.buildSignedWebhook(charge.providerPaymentId);

    const wrongSignature = __signWithWrongSecretForTests(rawBody);

    await expect(provider.parseWebhook({ "x-fake-signature": wrongSignature }, rawBody)).rejects.toThrow(InvalidWebhookSignatureError);
  });

  it("corpo alterado depois de assinado (mesma assinatura, corpo diferente): InvalidWebhookSignatureError", async () => {
    const provider = new FakePaymentProvider();
    const charge = await provider.createCharge(makeChargeInput());
    const { rawBody, headers } = provider.buildSignedWebhook(charge.providerPaymentId);

    const tamperedBody = rawBody.replace('"status":"pending"', '"status":"approved"');

    await expect(provider.parseWebhook(headers, tamperedBody)).rejects.toThrow(InvalidWebhookSignatureError);
  });

  it("corpo malformado (JSON inválido), mesmo com assinatura válida para aquele corpo: MalformedWebhookError", async () => {
    const provider = new FakePaymentProvider();
    const rawBody = "{ isto não é json";
    const validHeaders = signRawBodyForTest(rawBody);

    await expect(provider.parseWebhook(validHeaders, rawBody)).rejects.toThrow(MalformedWebhookError);
  });

  it("JSON válido mas sem os campos obrigatórios: MalformedWebhookError", async () => {
    const provider = new FakePaymentProvider();
    const rawBody = JSON.stringify({ foo: "bar" });
    const validHeaders = signRawBodyForTest(rawBody);

    await expect(provider.parseWebhook(validHeaders, rawBody)).rejects.toThrow(MalformedWebhookError);
  });
});
