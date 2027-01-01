import { randomUUID, createHmac, timingSafeEqual } from "node:crypto";
import type { PaymentStatus } from "@prisma/client";
import type { CreateChargeInput, CreateChargeOutput, NormalizedWebhookEvent, PaymentProvider } from "./types";
import { InvalidWebhookSignatureError, MalformedWebhookError } from "./errors";

// Provedor de pagamento FAKE — sem rede, determinístico, só para
// desenvolvimento e testes (ver CONTEXT.md "Pagamento – interface e
// provedor fake"). Nunca usado em produção sem PAYMENTS_ALLOW_FAKE=true
// explícito (ver providerFactory.ts) — essa trava fica na fábrica, não aqui,
// porque este arquivo não sabe em que ambiente está rodando.
//
// Segredo do webhook fake: constante fixa no código, nunca uma variável de
// ambiente (não há nada "secreto" de verdade aqui — é só para exercitar a
// validação de assinatura nos testes, igual provider.parseWebhook faria com
// um segredo real). Nunca usado fora de FakePaymentProvider.
const FAKE_WEBHOOK_SECRET = "fake-provider-webhook-secret-dev-only-nao-e-segredo-de-verdade";

interface FakeChargeRecord {
  providerPaymentId: string;
  orderId: string;
  amount: number;
  status: PaymentStatus;
  expiresAt: Date;
}

function sign(rawBody: string): string {
  return createHmac("sha256", FAKE_WEBHOOK_SECRET).update(rawBody).digest("hex");
}

export interface FakeWebhookPayload {
  rawBody: string;
  headers: Record<string, string>;
}

export class FakePaymentProvider implements PaymentProvider {
  readonly name = "fake";

  // Estado em memória — cada instância do provedor fake tem seu próprio
  // "banco" de cobranças simuladas. Os testes criam uma instância nova por
  // caso (ver reservationService.test.ts para o mesmo padrão de "sem estado
  // compartilhado entre testes").
  private readonly charges = new Map<string, FakeChargeRecord>();

  async createCharge(input: CreateChargeInput): Promise<CreateChargeOutput> {
    const providerPaymentId = `fake_${randomUUID()}`;
    // Pix copia-e-cola claramente marcado como FAKE — nunca algo que possa
    // ser confundido com um Pix real (nem no formato, nem no conteúdo).
    const pixCopyPaste = `00020126FAKE-PIX-NAO-E-REAL-${providerPaymentId}-VALOR-${input.amount.toFixed(2)}-5204000053039865802BR`;
    const pixQrCode = Buffer.from(`FAKE-QR-CODE:${providerPaymentId}`).toString("base64");

    this.charges.set(providerPaymentId, {
      providerPaymentId,
      orderId: input.orderId,
      amount: input.amount,
      status: "pending",
      expiresAt: input.expiresAt,
    });

    return { providerPaymentId, status: "pending", pixCopyPaste, pixQrCode, expiresAt: input.expiresAt };
  }

  async getStatus(providerPaymentId: string): Promise<PaymentStatus> {
    const charge = this.charges.get(providerPaymentId);
    if (!charge) throw new Error(`[fake] cobrança não encontrada: ${providerPaymentId}`);
    return charge.status;
  }

  // --- Simulação (só em dev/teste — nunca parte da interface PaymentProvider) ---

  private setStatus(providerPaymentId: string, status: PaymentStatus): void {
    const charge = this.charges.get(providerPaymentId);
    if (!charge) throw new Error(`[fake] cobrança não encontrada: ${providerPaymentId}`);
    charge.status = status;
  }

  simulateApprove(providerPaymentId: string): void {
    this.setStatus(providerPaymentId, "approved");
  }

  simulateReject(providerPaymentId: string): void {
    this.setStatus(providerPaymentId, "rejected");
  }

  simulateExpire(providerPaymentId: string): void {
    this.setStatus(providerPaymentId, "expired");
  }

  simulateRefund(providerPaymentId: string): void {
    this.setStatus(providerPaymentId, "refunded");
  }

  // Monta um webhook assinado (corpo + headers) a partir do estado ATUAL da
  // cobrança no fake — uso típico em teste: simulateApprove(id) e depois
  // buildSignedWebhook(id) para exercitar parseWebhook de ponta a ponta.
  buildSignedWebhook(providerPaymentId: string, eventId: string = randomUUID()): FakeWebhookPayload {
    const charge = this.charges.get(providerPaymentId);
    if (!charge) throw new Error(`[fake] cobrança não encontrada: ${providerPaymentId}`);

    const rawBody = JSON.stringify({
      eventId,
      providerPaymentId: charge.providerPaymentId,
      status: charge.status,
      occurredAt: new Date().toISOString(),
    });
    return { rawBody, headers: { "x-fake-signature": sign(rawBody) } };
  }

  // async só para cumprir o contrato da interface (ver types.ts) — nenhum
  // `await` aqui dentro: o fake nunca consulta nada externo, o corpo já traz
  // o status (diferente de um provedor real, que precisaria consultar a API
  // dele para o status confiável).
  async parseWebhook(headers: Record<string, string>, rawBody: string | Buffer): Promise<NormalizedWebhookEvent> {
    const body = typeof rawBody === "string" ? rawBody : rawBody.toString("utf8");
    const signatureHeader = headers["x-fake-signature"];
    if (!signatureHeader) throw new InvalidWebhookSignatureError();

    const expected = sign(body);
    const expectedBuf = Buffer.from(expected, "utf8");
    const receivedBuf = Buffer.from(signatureHeader, "utf8");
    // timingSafeEqual exige buffers do mesmo tamanho — tamanhos diferentes já
    // são uma assinatura inválida (nunca comparar com `===` por dado vindo de
    // fora: timing attack, mesmo sendo um fake só de dev).
    if (expectedBuf.length !== receivedBuf.length || !timingSafeEqual(expectedBuf, receivedBuf)) {
      throw new InvalidWebhookSignatureError();
    }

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
      typeof (parsed as Record<string, unknown>).status !== "string" ||
      typeof (parsed as Record<string, unknown>).eventId !== "string" ||
      typeof (parsed as Record<string, unknown>).occurredAt !== "string"
    ) {
      throw new MalformedWebhookError("faltam campos obrigatórios (providerPaymentId/status/eventId/occurredAt)");
    }

    const { providerPaymentId, status, eventId, occurredAt } = parsed as {
      providerPaymentId: string;
      status: string;
      eventId: string;
      occurredAt: string;
    };

    return {
      provider: this.name,
      providerPaymentId,
      status: status as PaymentStatus,
      eventId,
      occurredAt: new Date(occurredAt),
    };
  }
}

// Exposto só para os testes montarem um payload com assinatura ERRADA de
// propósito (ex.: segredo diferente) sem precisar reimplementar o HMAC.
export function __signWithWrongSecretForTests(rawBody: string): string {
  return createHmac("sha256", "segredo-errado-de-proposito").update(rawBody).digest("hex");
}
