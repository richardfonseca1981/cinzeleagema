import { issueFromUnavailableReason } from "./errors";
import { isQuoteValid, type StoredShipping } from "./storage";
import type { ArrangeSummaryReason, ShippingOption } from "./types";

// Como o frete entra no resumo (carrinho, checkout e mensagem do WhatsApp).
//  - none: não há frete utilizável para ESTE carrinho (sem cotação, carrinho
//    mudou, falha técnica sem escolha). O pedido não pode ser confirmado só
//    com isso: o checkout recalcula na hora, ou o comprador resolve a falha.
//  - quoted: opção escolhida; valor DEFINITIVO (Brasil e exterior)
//  - arrange: frete "a combinar" permitido (over_limits, país sem tarifa,
//    dados incompletos de produto) ou escolhido pelo comprador depois de uma
//    falha técnica.
// `fresh`: a cotação tem menos de 10 minutos. Sem `fresh`, o valor ainda
// aparece, mas é recalculado no clique de confirmar.
export type ShippingSummary =
  | { kind: "none" }
  | {
      kind: "quoted";
      option: ShippingOption;
      international: boolean;
      taxesNotIncluded: boolean;
      fresh: boolean;
      // Seguro opcional (só nacional): disponível quando a opção escolhida
      // tem priceWithoutInsuranceBRL e o valor declarado da cotação. Quando
      // false, `insuranceEnabled`/`insuranceAcknowledged` saem fixos (true/
      // false) independente do que está salvo — a escolha de uma opção
      // anterior nunca se aplica a uma opção sem seguro opcional.
      insuranceAvailable: boolean;
      insuranceEnabled: boolean;
      insuranceAcknowledged: boolean;
      insuranceValueBRL: number | null;
    }
  | { kind: "arrange"; reason: ArrangeSummaryReason; international: boolean; fresh: boolean };

export type UsableShippingSummary = Exclude<ShippingSummary, { kind: "none" }>;

export function resolveShippingSummary(stored: StoredShipping | null, signature: string, now: number): ShippingSummary {
  if (!stored) return { kind: "none" };
  const international = stored.country !== "BR";

  // Escolha explícita depois de uma falha técnica (mesmo carrinho).
  if (stored.arrangeChoice && stored.arrangeChoice.signature === signature) {
    return { kind: "arrange", reason: "technical_choice", international, fresh: true };
  }

  const quote = stored.quote;
  // Cotação de outro carrinho nunca é mostrada (o valor não é deste pedido).
  if (!quote || quote.signature !== signature) return { kind: "none" };
  const fresh = isQuoteValid(quote, signature, now);

  const { unavailable } = quote.result;
  if (unavailable) {
    const issue = issueFromUnavailableReason(unavailable.reason);
    return issue.type === "arrange" ? { kind: "arrange", reason: issue.reason, international, fresh } : { kind: "none" };
  }

  const option = quote.result.options.find((o) => o.id === stored.selection);
  if (!option) return { kind: "none" };
  const insuranceAvailable = !international && option.priceWithoutInsuranceBRL != null && quote.result.insuranceValueBRL != null;
  return {
    kind: "quoted",
    option,
    international,
    taxesNotIncluded: international || quote.result.notice === "taxes_not_included",
    fresh,
    insuranceAvailable,
    insuranceEnabled: insuranceAvailable ? stored.insuranceEnabled : true,
    insuranceAcknowledged: insuranceAvailable ? stored.insuranceAcknowledged : false,
    insuranceValueBRL: insuranceAvailable ? (quote.result.insuranceValueBRL as number) : null,
  };
}

// Mesmo resultado para o comprador? (mesma opção, mesmo valor efetivo e mesma
// escolha de seguro, ou mesmo motivo de "a combinar")
export function sameShipping(a: ShippingSummary, b: ShippingSummary): boolean {
  if (a.kind === "quoted" && b.kind === "quoted")
    return a.option.id === b.option.id && shippingAmountBRL(a) === shippingAmountBRL(b) && a.insuranceEnabled === b.insuranceEnabled;
  if (a.kind === "arrange" && b.kind === "arrange") return a.reason === b.reason;
  return false;
}

// Preço efetivo do frete: com seguro (padrão) ou sem seguro, conforme a
// escolha do comprador — nunca o priceBRL bruto quando o seguro foi recusado.
export function shippingAmountBRL(summary: ShippingSummary): number | null {
  if (summary.kind !== "quoted") return null;
  if (summary.insuranceAvailable && !summary.insuranceEnabled) return summary.option.priceWithoutInsuranceBRL ?? summary.option.priceBRL;
  return summary.option.priceBRL;
}

// Custo adicional do seguro para uma opção (null se o seguro não é opcional
// nela). Usado no rótulo da caixa de seleção e na linha do WhatsApp.
export function insuranceDeltaBRL(option: ShippingOption): number | null {
  if (option.priceWithoutInsuranceBRL == null) return null;
  return Math.round((option.priceBRL - option.priceWithoutInsuranceBRL) * 100) / 100;
}

// Snapshot do frete definitivo visto no carrinho (fix/pedido-whatsapp-
// frete-snapshot) — enviado em POST /api/orders para o admin não mostrar só
// "—" em "Frete e seguro" num pedido do WhatsApp. NUNCA é recalculado/
// confirmado pelo servidor (ver order.schema.ts/order.routes.ts); é só o que
// o comprador viu na tela no momento de confirmar.
export interface ShippingQuoteSnapshot {
  postalCode: string;
  service: string;
  deliveryDays: number | null;
  shippingCost: number; // frete puro, sem seguro
  insuranceCost: number; // 0 quando recusado/não aplicável
  declaredValueBRL: number | null;
}

// Só para frete NACIONAL cotado (`quoted`, `international: false`): "a
// combinar" não tem custo definido, e frete internacional usa outro formato
// de CEP (não é o CEP brasileiro de 8 dígitos que o backend exige aqui) —
// nos dois casos, null (o pedido grava sem o snapshot, mesmo comportamento
// de antes desta feature). `postalCode` já deve vir só com dígitos (ver
// `digitsOnly` em `./postalCode`), mesma convenção do backend.
//
// Mesma fórmula de "frete puro + custo do seguro" de
// backend/src/lib/payment/orderTotals.ts (`pickOfferedOption`) — duplicada
// de propósito (frontend e backend não compartilham código nesta parte);
// aqui o resultado nunca é a fonte da verdade, só o que o comprador viu.
export function shippingQuoteSnapshot(summary: ShippingSummary, postalCode: string): ShippingQuoteSnapshot | null {
  if (summary.kind !== "quoted" || summary.international) return null;

  const priceBRL = summary.option.priceBRL;
  const priceWithoutInsurance = summary.option.priceWithoutInsuranceBRL ?? null;

  let shippingCost: number;
  let insuranceCost: number;
  if (summary.insuranceAvailable && summary.insuranceEnabled && priceWithoutInsurance !== null) {
    shippingCost = priceWithoutInsurance;
    insuranceCost = Math.round((priceBRL - priceWithoutInsurance) * 100) / 100;
  } else {
    shippingCost = priceWithoutInsurance ?? priceBRL;
    insuranceCost = 0;
  }

  return {
    postalCode,
    service: summary.option.service,
    deliveryDays: summary.option.deliveryDaysMax ?? summary.option.deliveryDaysMin ?? null,
    shippingCost,
    insuranceCost,
    declaredValueBRL: summary.insuranceAvailable ? summary.insuranceValueBRL : null,
  };
}

export interface MessageDestination {
  country: string;
  postalCode: string;
  city: string | null;
  state: string | null;
}

// Destino mostrado na mensagem: só quando há frete utilizável.
export function destinationFor(stored: StoredShipping | null, summary: ShippingSummary): MessageDestination | null {
  if (!stored || summary.kind === "none") return null;
  // Cidade/UF da cotação só valem se ela é do mesmo país do destino atual.
  const fromQuote = stored.quote?.result.destination;
  const quoteMatches = fromQuote?.country === stored.country;
  return {
    country: stored.country,
    postalCode: stored.postalCode,
    city: stored.city ?? (quoteMatches ? fromQuote?.city ?? null : null),
    state: stored.state ?? (quoteMatches ? fromQuote?.state ?? null : null),
  };
}

