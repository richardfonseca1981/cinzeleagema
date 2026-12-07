import { env } from "../env";
import { FakePaymentProvider } from "./fakeProvider";
import { FakeProviderNotAllowedInProductionError, PaymentProviderNotImplementedError, UnknownPaymentProviderError } from "./errors";
import type { PaymentProvider } from "./types";

// Variáveis lidas direto de process.env (não via lib/env.ts/Zod), mesmo
// padrão de lib/reservation/reservationService.ts (getReservationTtlMinutes)
// — nenhuma delas é obrigatória em produção, e PAYMENT_PROVIDER com valor
// desconhecido deve FALHAR CLARO (diferente do TTL de reserva, que cai num
// padrão silencioso quando inválido — aqui o pedido explícito é o oposto).
const DEFAULT_PROVIDER_NAME = "fake";

// NÃO ligado a nenhuma rota neste PR — só exposto para quando o checkout
// existir. Default false: pagamento pelo site continua desligado até
// alguém, explicitamente, setar PAYMENTS_ENABLED=true em produção.
export function isPaymentsEnabled(): boolean {
  return process.env.PAYMENTS_ENABLED === "true";
}

function isFakeAllowedHere(): boolean {
  if (env.NODE_ENV !== "production") return true;
  return process.env.PAYMENTS_ALLOW_FAKE === "true";
}

export function getPaymentProvider(): PaymentProvider {
  const name = process.env.PAYMENT_PROVIDER || DEFAULT_PROVIDER_NAME;

  if (name === "fake") {
    if (!isFakeAllowedHere()) throw new FakeProviderNotAllowedInProductionError();
    return new FakePaymentProvider();
  }

  if (name === "mercadopago") {
    throw new PaymentProviderNotImplementedError(name);
  }

  throw new UnknownPaymentProviderError(name);
}
