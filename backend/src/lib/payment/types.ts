import type { PaymentStatus } from "@prisma/client";

// Contrato compartilhado entre qualquer PaymentProvider (fake hoje, um
// provedor real como Mercado Pago amanhã) e paymentService.ts — mesmo
// padrão de lib/shipping/types.ts (ShippingProvider): arquivo só de tipos,
// sem depender de env/prisma/fetch.
//
// Dinheiro sempre em `number` na fronteira do provedor (não `Prisma.Decimal`)
// — o provedor real recebe isto formatado como JSON para uma API HTTP, então
// nunca deveria enxergar um tipo do Prisma. A conversão Decimal -> number
// acontece só em paymentService.ts, na hora de montar este input (mesma
// convenção já usada em outros lugares do projeto para exibir/serializar
// Decimal, ex. lib/sitemapEligibility.ts).

export interface PaymentPayer {
  name: string;
  email: string | null;
  document: string | null; // CPF ou CNPJ, sem máscara definida ainda (ver Order.document)
}

export interface CreateChargeInput {
  orderId: string;
  // SEMPRE recalculado no servidor antes de chegar aqui (ver
  // paymentService.createPixPayment) — nunca o valor que o cliente mandou.
  amount: number;
  description: string;
  payer: PaymentPayer;
  expiresAt: Date;
  // Chave de idempotência do lado da loja (o id do Payment) — um provedor
  // real usa isto para nunca criar duas cobranças pela mesma chamada
  // repetida (timeout + retry do nosso lado, por exemplo).
  idempotencyKey: string;
}

export interface CreateChargeOutput {
  providerPaymentId: string;
  status: PaymentStatus;
  pixCopyPaste: string;
  pixQrCode: string;
  expiresAt: Date;
}

// Evento de webhook já normalizado — o mesmo formato não importa qual
// provedor gerou (fake ou real). `provider` identifica QUAL provedor (a
// chave única de Payment é (provider, providerPaymentId), não só
// providerPaymentId sozinho).
export interface NormalizedWebhookEvent {
  provider: string;
  providerPaymentId: string;
  status: PaymentStatus;
  eventId: string;
  occurredAt: Date;
}

export interface PaymentProvider {
  readonly name: string;
  createCharge(input: CreateChargeInput): Promise<CreateChargeOutput>;
  getStatus(providerPaymentId: string): Promise<PaymentStatus>;
  // Síncrono de propósito: validar assinatura é sempre CPU-bound (HMAC ou
  // equivalente), nunca I/O de rede — nenhum provedor real deveria precisar
  // chamar a própria API dele só para validar um webhook que ele mesmo
  // assinou. Recebe o corpo CRU (string/Buffer), nunca já re-serializado,
  // porque a assinatura é calculada sobre os bytes exatos que o provedor
  // enviou.
  parseWebhook(headers: Record<string, string>, rawBody: string | Buffer): NormalizedWebhookEvent;
}
