// Erros tipados do módulo de pagamento (feat/pagamento-interface, PR 3).
// Separados por camada: erros do PROVEDOR (parseWebhook/createCharge) vs
// erros do SERVIÇO (paymentService.ts, que combina provedor + Prisma).

export class PaymentProviderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class ChargeCreationError extends PaymentProviderError {
  constructor(
    public readonly orderId: string,
    public readonly cause: unknown
  ) {
    super(`Falha ao criar cobrança Pix para o pedido ${orderId}: ${cause instanceof Error ? cause.message : String(cause)}`);
  }
}

export class InvalidWebhookSignatureError extends PaymentProviderError {
  constructor() {
    super("Assinatura do webhook inválida — corpo ou segredo não conferem.");
  }
}

export class MalformedWebhookError extends PaymentProviderError {
  constructor(detail: string) {
    super(`Corpo do webhook malformado: ${detail}`);
  }
}

// Fábrica (getPaymentProvider) — valor de PAYMENT_PROVIDER desconhecido.
export class UnknownPaymentProviderError extends PaymentProviderError {
  constructor(public readonly providerName: string) {
    super(`Provedor de pagamento desconhecido: "${providerName}". Valores aceitos: "fake", "mercadopago".`);
  }
}

// mercadopago (ou qualquer provedor real futuro) ainda não tem adaptador.
export class PaymentProviderNotImplementedError extends PaymentProviderError {
  constructor(public readonly providerName: string) {
    super(`Provedor de pagamento "${providerName}" ainda não está implementado.`);
  }
}

// FakePaymentProvider nunca pode ser escolhido em produção sem a flag
// explícita PAYMENTS_ALLOW_FAKE=true — proteção contra "cobrar de mentira"
// (ou pior, nunca cobrar de verdade) sem ninguém perceber.
export class FakeProviderNotAllowedInProductionError extends PaymentProviderError {
  constructor() {
    super(
      'O provedor "fake" não pode ser usado com NODE_ENV=production, a menos que PAYMENTS_ALLOW_FAKE=true esteja definida explicitamente.'
    );
  }
}

// paymentService.ts — erros que não são do provedor, mas do fluxo de criar/
// aplicar um pagamento.
export class PaymentServiceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class OrderNotFoundError extends PaymentServiceError {
  constructor(public readonly orderId: string) {
    super(`Pedido não encontrado: ${orderId}`);
  }
}

// createPixPayment exige reserva ACTIVE válida para CADA peça do pedido
// antes de cobrar — ver CONTEXT.md "Pagamento – interface e provedor fake".
export class MissingReservationError extends PaymentServiceError {
  constructor(
    public readonly orderId: string,
    public readonly productId: string
  ) {
    super(`Pedido ${orderId} não tem reserva ativa válida para a peça ${productId} — não é possível cobrar.`);
  }
}

export class PaymentNotFoundError extends PaymentServiceError {
  constructor(
    public readonly provider: string,
    public readonly providerPaymentId: string
  ) {
    super(`Payment não encontrado para provider=${provider} providerPaymentId=${providerPaymentId}`);
  }
}

// computeOrderTotals (lib/payment/orderTotals.ts, feat/pagamento-frete-pedido)
// — o frete não pôde ser cotado por um motivo que o checkout nunca deveria
// tentar contornar sozinho: destino fora do Brasil (Pix é só nacional, ver
// CONTEXT.md), sem CEP cadastrado no pedido, cotação indisponível (provedor
// fora do ar, sem tarifa configurada etc.) ou "a combinar" (over_limits/
// incomplete_product_data — mesmos motivos que o frontend já trata como
// "a combinar" hoje, ver confirmFlow.ts). Em qualquer um desses casos, o
// valor NUNCA é inventado — o chamador deve orientar o cliente a fechar pelo
// WhatsApp, igual já acontece no checkout atual sem pagamento.
export class ShippingQuoteUnavailableError extends PaymentServiceError {
  constructor(
    public readonly orderId: string,
    public readonly reason: string
  ) {
    super(`Frete indisponível para o pedido ${orderId} (motivo: ${reason}) — fechamento deve seguir pelo WhatsApp.`);
  }
}

// createPixPayment (feat/pagamento-checkout-api) — o Pix nunca pode durar
// mais que a reserva mais curta do pedido, MENOS uma margem de segurança
// (PIX_SAFETY_MARGIN_MINUTES). Se já faltar pouco tempo até esse prazo
// ajustado no momento do checkout, não vale a pena gerar um Pix que o
// comprador não tem como pagar a tempo — melhor pedir para reiniciar o
// checkout (nova reserva, novo prazo) do que entregar um QR quase vencido.
export class PixDeadlineTooSoonError extends PaymentServiceError {
  constructor(public readonly orderId: string) {
    super(`Pedido ${orderId}: tempo restante insuficiente para gerar um Pix válido — reinicie o checkout.`);
  }
}

// lib/payment/checkoutService.ts (feat/pagamento-checkout-api) — qualquer
// falha ao reservar UMA peça do carrinho (motivo não exposto ao cliente,
// ver reservationService.PieceUnavailableError) interrompe o checkout
// inteiro; o productId é informado (já é público, ver GET /api/products),
// mas nunca o motivo exato (evita que alguém sondeie "não existe" vs
// "inativo" vs "já reservado").
export class CheckoutPieceUnavailableError extends PaymentServiceError {
  constructor(public readonly productId: string) {
    super(`Peça indisponível para compra: ${productId}`);
  }
}
