import { Prisma } from "@prisma/client";
import type { Order } from "@prisma/client";
import { prisma } from "../prisma";
import { getShippingQuote } from "../shipping/quoteService";
import type { ShippingOptionWithInsuranceChoice } from "../shipping/types";
import { OrderNotFoundError, ShippingQuoteUnavailableError } from "./errors";

// Cálculo do valor total do pedido (itens + frete + seguro), SEMPRE
// recalculado no servidor — feat/pagamento-frete-pedido. Ver CONTEXT.md
// "Pagamento – total do pedido (itens + frete + seguro)".

export interface OrderItemRef {
  productId: string;
  quantity: number;
}

// `Order.items` é Json solto (snapshot gravado em order.routes.ts, confiado
// ao cliente — ver investigação de pagamento). Só a FORMA é validada aqui;
// `unitPrice`/`name` do snapshot nunca são lidos por este módulo nem por
// paymentService.ts — o preço vem sempre de `Product.price` atual.
export function parseOrderItems(raw: Prisma.JsonValue): OrderItemRef[] {
  if (!Array.isArray(raw)) throw new Error("Order.items não é um array — dado corrompido");
  return raw.map((entry) => {
    if (
      typeof entry !== "object" ||
      entry === null ||
      typeof (entry as Record<string, unknown>).productId !== "string" ||
      typeof (entry as Record<string, unknown>).quantity !== "number"
    ) {
      throw new Error("Order.items tem um item em formato inesperado — dado corrompido");
    }
    const e = entry as Record<string, unknown>;
    return { productId: e.productId as string, quantity: e.quantity as number };
  });
}

interface ShippingInsuranceChoice {
  included: boolean;
  valueBRL: number | null;
}

// `Order.shippingInsurance` é `{ included, valueBRL } | null` (mesmo formato
// de createOrderSchema, feat/seguro-opcional) — null quando não se aplica
// (frete internacional, "a combinar" ou a opção escolhida não tinha seguro
// opcional). Forma inesperada é tratada como "não se aplica" (nunca trava o
// cálculo por um dado antigo/incompleto).
function parseShippingInsurance(raw: Prisma.JsonValue | null): ShippingInsuranceChoice | null {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.included !== "boolean") return null;
  return { included: obj.included, valueBRL: typeof obj.valueBRL === "number" ? obj.valueBRL : null };
}

// Soma `Product.price` ATUAL × quantidade — nunca `item.unitPrice` (snapshot
// não validado vindo do cliente em POST /api/orders).
async function recalculateItemsTotal(items: OrderItemRef[]): Promise<Prisma.Decimal> {
  const products = await prisma.product.findMany({
    where: { id: { in: items.map((i) => i.productId) } },
    select: { id: true, price: true },
  });
  const priceById = new Map(products.map((p) => [p.id, p.price]));

  let total = new Prisma.Decimal(0);
  for (const item of items) {
    const price = priceById.get(item.productId);
    if (price === null || price === undefined) {
      throw new Error(`Produto ${item.productId} não existe ou não tem preço real cadastrado — não é possível calcular o total`);
    }
    total = total.plus(price.times(item.quantity));
  }
  return total;
}

interface ChosenShippingOption {
  option: ShippingOptionWithInsuranceChoice;
  shippingCost: Prisma.Decimal; // frete puro, sem seguro
  insuranceCost: Prisma.Decimal; // 0 quando recusado/não aplicável
}

// Serviço de frete oferecido pelo site — decisão de produto (feat/pagamento-
// checkout-api): SOMENTE PAC, mesmo que a Melhor Envio devolva outras
// opções (SEDEX etc.) habilitadas na conta do Felipe. Nunca cobra nem
// oferece uma opção mais rápida/mais cara sem confirmação explícita do
// cliente — ver CONTEXT.md "Pagamento – checkout e webhook (API)".
const OFFERED_SHIPPING_SERVICE = "PAC";

// Mesma regra de "preço efetivo" que o frontend já usa (ver
// frontend/src/lib/shipping/summary.ts `shippingAmountBRL` e
// `options.ts` `insuranceDeltaBRL`), reimplementada aqui em Decimal (nunca
// float) porque o valor congelado precisa bater com o que o comprador via na
// tela: com seguro incluído, usa o preço COM seguro e o custo do seguro é a
// diferença para o preço SEM seguro da mesma opção; seguro recusado (ou não
// disponível para a opção) usa o preço sem seguro quando existir, senão o
// preço cheio (seguro embutido/obrigatório nessa opção).
//
// Exige a opção cujo `service` seja EXATAMENTE "PAC" (comparação
// case-sensitive — é o valor literal que a Melhor Envio devolve, confirmado
// nos testes/fixtures do projeto) — null quando a cotação não trouxe PAC
// (ex.: transportadora fora do limite pra PAC, mas serviria por outro
// serviço que o site não oferece). Quem chama decide o que fazer com null
// (computeOrderTotals lança ShippingQuoteUnavailableError).
function pickOfferedOption(options: ShippingOptionWithInsuranceChoice[], insurance: ShippingInsuranceChoice | null): ChosenShippingOption | null {
  const option = options.find((o) => o.service === OFFERED_SHIPPING_SERVICE);
  if (!option) return null;

  const priceBRL = new Prisma.Decimal(option.priceBRL);
  const priceWithoutInsurance = option.priceWithoutInsuranceBRL !== null ? new Prisma.Decimal(option.priceWithoutInsuranceBRL) : null;

  let shippingCost: Prisma.Decimal;
  let insuranceCost: Prisma.Decimal;
  if (insurance?.included && priceWithoutInsurance !== null) {
    shippingCost = priceWithoutInsurance;
    insuranceCost = priceBRL.minus(priceWithoutInsurance);
  } else {
    shippingCost = priceWithoutInsurance ?? priceBRL;
    insuranceCost = new Prisma.Decimal(0);
  }

  return { option, shippingCost, insuranceCost };
}

export interface OrderTotals {
  itemsTotal: Prisma.Decimal;
  shippingCost: Prisma.Decimal;
  insuranceCost: Prisma.Decimal;
  totalAmount: Prisma.Decimal;
}

// TTL do frete/seguro congelados — depois disso, createPixPayment chama
// computeOrderTotals de novo antes de cobrar (preço pode ter mudado: tabela
// de frete, preço da peça etc.). Constante fixa de propósito (o pedido não
// pediu uma variável de ambiente para isto, diferente do TTL de reserva).
export const SHIPPING_QUOTE_TTL_MINUTES = 30;

export function isShippingQuoteFresh(order: Pick<Order, "shippingQuotedAt">, now: Date = new Date()): boolean {
  if (!order.shippingQuotedAt) return false;
  const ageMs = now.getTime() - order.shippingQuotedAt.getTime();
  return ageMs >= 0 && ageMs < SHIPPING_QUOTE_TTL_MINUTES * 60_000;
}

// Recalcula itensTotal/frete/seguro/total NO SERVIDOR e congela no Order
// (shippingQuotedAt = now). Nunca aceita nada vindo do navegador: o CEP vem
// do próprio Order (endereço já cadastrado no pedido — ver feat/pagamento-
// modelo), os preços vêm de Product.price, e a cotação de frete usa
// EXATAMENTE o mesmo caminho que o site público já usa
// (lib/shipping/quoteService.ts getShippingQuote) — nenhuma lógica de frete
// duplicada aqui.
//
// Lança ShippingQuoteUnavailableError (nunca inventa um valor) quando: o
// pedido não é do Brasil (Pix é só nacional), não tem CEP cadastrado, ou a
// cotação devolve `unavailable` (provedor fora do ar, sem tarifa, "a
// combinar" por over_limits/incomplete_product_data etc. — mesmos motivos
// que o checkout de hoje, sem pagamento, já trata mandando o comprador para
// o WhatsApp).
export async function computeOrderTotals(orderId: string, now: Date = new Date()): Promise<OrderTotals> {
  const order = await prisma.order.findUnique({ where: { id: orderId } });
  if (!order) throw new OrderNotFoundError(orderId);

  if (order.country !== "BR") throw new ShippingQuoteUnavailableError(orderId, "international");
  if (!order.postalCode) throw new ShippingQuoteUnavailableError(orderId, "missing_postal_code");

  const items = parseOrderItems(order.items);
  if (items.length === 0) throw new Error(`Pedido ${orderId} não tem itens — não é possível calcular o total`);

  const itemsTotal = await recalculateItemsTotal(items);

  const quote = await getShippingQuote("BR", order.postalCode, items);
  if (quote.unavailable || quote.options.length === 0) {
    throw new ShippingQuoteUnavailableError(orderId, quote.unavailable?.reason ?? "no_options");
  }

  const insurance = parseShippingInsurance(order.shippingInsurance);
  const chosen = pickOfferedOption(quote.options, insurance);
  // O site oferece SOMENTE PAC (ver pickOfferedOption) — sem essa opção na
  // cotação, o valor nunca é inventado: o chamador deve orientar o cliente
  // ao WhatsApp, mesmo padrão das outras indisponibilidades de frete.
  if (!chosen) throw new ShippingQuoteUnavailableError(orderId, "no_pac_option");
  const { option, shippingCost, insuranceCost } = chosen;

  const roundedItemsTotal = itemsTotal.toDecimalPlaces(2);
  const roundedShippingCost = shippingCost.toDecimalPlaces(2);
  const roundedInsuranceCost = insuranceCost.toDecimalPlaces(2);
  const totalAmount = roundedItemsTotal.plus(roundedShippingCost).plus(roundedInsuranceCost).toDecimalPlaces(2);

  await prisma.order.update({
    where: { id: orderId },
    data: {
      itemsTotal: roundedItemsTotal,
      shippingCost: roundedShippingCost,
      insuranceCost: roundedInsuranceCost,
      totalAmount,
      shippingService: option.service,
      // Prazo mais conservador (pior caso) da opção escolhida — null quando
      // a cotação não informa nenhum dos dois.
      shippingDeadlineDays: option.deliveryDaysMax ?? option.deliveryDaysMin ?? null,
      shippingPostalCode: order.postalCode,
      shippingQuotedAt: now,
    },
  });

  return { itemsTotal: roundedItemsTotal, shippingCost: roundedShippingCost, insuranceCost: roundedInsuranceCost, totalAmount };
}
