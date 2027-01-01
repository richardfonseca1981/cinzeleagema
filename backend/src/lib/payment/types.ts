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
  // Assíncrono (feat/pix-webhook-async, PR B2b): um provedor real (ex.
  // Mercado Pago) manda no webhook só o id do pagamento — o status confiável
  // não vem no corpo, precisa ser CONSULTADO na API do provedor depois de
  // validar a assinatura. `FakePaymentProvider` não faz I/O nenhum aqui (o
  // corpo já traz o status, por ser fake); a versão async existe para o
  // contrato já vir pronto para quem implementar esse provedor real (PR C).
  // Recebe o corpo CRU (string/Buffer), nunca já re-serializado, porque a
  // assinatura é calculada sobre os bytes exatos que o provedor enviou.
  //
  // Contrato que qualquer implementação real PRECISA respeitar:
  //   1. A validação de assinatura (HMAC ou equivalente, sempre CPU-bound)
  //      acontece SEMPRE primeiro, antes de qualquer chamada externa ou
  //      acesso ao banco — um payload não assinado corretamente nunca deve
  //      disparar uma consulta de rede nem uma query.
  //   2. Se for preciso consultar a API do provedor para o status confiável,
  //      essa consulta usa timeout curto (mesmo padrão de
  //      lib/shipping/melhorEnvioProvider.ts, AbortController); falha de
  //      rede ou timeout nessa consulta deve virar um erro genérico (nunca
  //      InvalidWebhookSignatureError/MalformedWebhookError) para a rota
  //      responder 500 e o provedor reentregar — NUNCA 200 nesse caso, ou o
  //      evento se perde de vez.
  //   3. Nunca logar o payload completo, CPF, nome, telefone, tokens ou
  //      segredos — só `provider` e `providerPaymentId` (ids técnicos, não
  //      dado pessoal), mesmo critério já usado em paymentWebhook.routes.ts.
  parseWebhook(headers: Record<string, string>, rawBody: string | Buffer): Promise<NormalizedWebhookEvent>;
}
