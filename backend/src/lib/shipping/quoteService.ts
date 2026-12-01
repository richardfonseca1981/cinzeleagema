import { prisma } from "../prisma";
import { env } from "../env";
import { HttpError } from "../../middleware/errorHandler";
import { computeShipment, getExtraShipmentBoxes, getShipmentConfig, type ShipmentConfig, type ShipmentItem } from "./shipment";
import { createMelhorEnvioProviderFromEnv } from "./melhorEnvioProvider";
import { buildQuoteCacheKey, getCachedQuote, setCachedQuote } from "./quoteCache";
import { lookupPostalCode } from "./viaCep";
import { InternationalTableProvider } from "./internationalProvider";
import { INSURANCE_WAIVED_VALUE_BRL, mergeInsuranceOptions } from "./insuranceOptional";
import type { ShippingProviderResult, ShippingQuoteResult, ShippingUnavailableReason } from "./types";

export interface ShippingQuoteRequestItem {
  productId: string;
  quantity: number;
}

// Todo destino fora do Brasil é "international" e leva o aviso de impostos de
// importação — inclusive quando o frete fica indisponível/"a combinar".
export function buildUnavailableResult(
  country: string,
  postalCode: string,
  reason: ShippingUnavailableReason,
  city: string | null = null,
  state: string | null = null
): ShippingQuoteResult {
  const international = country !== "BR";
  return {
    destination: { country, postalCode, city, state },
    mode: international ? "international" : "domestic",
    options: [],
    requiresConfirmation: false,
    notice: international ? "taxes_not_included" : null,
    unavailable: { reason },
    insuranceValueBRL: null,
  };
}

// Resposta do provedor internacional no contrato público. As opções são
// DEFINITIVAS (requiresConfirmation sempre false) e o aviso de impostos vale
// em qualquer resultado fora do Brasil.
export function buildInternationalResult(
  country: string,
  postalCode: string,
  providerResult: ShippingProviderResult
): ShippingQuoteResult {
  if (!providerResult.ok) return buildUnavailableResult(country, postalCode, providerResult.reason);
  return {
    destination: { country, postalCode, city: null, state: null },
    mode: "international",
    // Seguro opcional é só nacional (ver insuranceOptional.ts): toda opção
    // internacional sai com priceWithoutInsuranceBRL null de propósito.
    options: providerResult.options.map((option) => ({ ...option, priceWithoutInsuranceBRL: null })),
    requiresConfirmation: false,
    notice: "taxes_not_included",
    unavailable: null,
    insuranceValueBRL: null,
  };
}

// Falha técnica nunca entra no cache: o comprador toca em "Tentar de novo" e
// precisa de uma consulta nova, não da mesma falha por mais 10 minutos.
const TECHNICAL_FAILURES: ReadonlySet<ShippingUnavailableReason> = new Set(["provider_error", "not_configured"]);

// Config completa (caixa M + caixas extras G2/G3, feat/frete-caixa-por-peca)
// a partir do env — usada nos dois caminhos (nacional e internacional), já
// que computeShipment é a mesma função pura nos dois.
function fullShipmentConfig(): ShipmentConfig {
  return {
    ...getShipmentConfig(env),
    extraBoxes: getExtraShipmentBoxes(env),
    extraBoxMarginCm: env.SHIPPING_BOX_EXTRA_MARGIN_CM,
  };
}

function cacheQuote(key: string, result: ShippingQuoteResult): void {
  if (result.unavailable && TECHNICAL_FAILURES.has(result.unavailable.reason)) return;
  setCachedQuote(key, result);
}

export async function getShippingQuote(
  country: string,
  postalCode: string,
  items: ShippingQuoteRequestItem[]
): Promise<ShippingQuoteResult> {
  const cacheKey = buildQuoteCacheKey(country, postalCode, items);
  const cached = getCachedQuote(cacheKey);
  if (cached) return cached;

  // Nunca confia em peso/preço/dimensões vindos do cliente — busca tudo no
  // banco pelo productId.
  const products = await prisma.product.findMany({
    where: { id: { in: items.map((item) => item.productId) } },
  });
  const productById = new Map(products.map((product) => [product.id, product]));

  for (const item of items) {
    const product = productById.get(item.productId);
    if (!product || !product.active) {
      throw new HttpError(400, `Produto ${item.productId} não encontrado ou inativo`);
    }
  }

  // Campos packageLength/Width/HeightCm do produto são obsoletos (sem uso).
  // realLengthCm/WidthCm/HeightCm (feat/frete-caixa-por-peca) só mudam a
  // caixa escolhida quando o pedido é essa única peça com quantidade 1 e ela
  // não cabe na caixa M pela regra do cubo (ver computeShipment) — pedido
  // com mais de uma peça sempre usa a regra do cubo, igual sempre.
  const shipmentItems: ShipmentItem[] = items.map((item) => {
    const product = productById.get(item.productId)!;
    return {
      weightGrams: Number(product.weightGrams),
      sizeCm: Number(product.sizeCm),
      quantity: item.quantity,
      unitPriceBRL: Number(product.price),
      realLengthCm: product.realLengthCm !== null ? Number(product.realLengthCm) : null,
      realWidthCm: product.realWidthCm !== null ? Number(product.realWidthCm) : null,
      realHeightCm: product.realHeightCm !== null ? Number(product.realHeightCm) : null,
    };
  });

  const shipmentConfig = fullShipmentConfig();

  if (country !== "BR") {
    // Fora do Brasil: tabela cadastrada pelo cliente (sem API externa).
    const providerResult = await new InternationalTableProvider().calculateForItems(
      country,
      shipmentItems,
      shipmentConfig
    );
    const result = buildInternationalResult(country, postalCode, providerResult);
    cacheQuote(cacheKey, result);
    return result;
  }

  const computed = computeShipment(shipmentItems, shipmentConfig);
  if (!computed.ok) {
    const result = buildUnavailableResult(country, postalCode, computed.reason);
    cacheQuote(cacheKey, result);
    return result;
  }

  const provider = createMelhorEnvioProviderFromEnv({
    MELHOR_ENVIO_TOKEN: env.MELHOR_ENVIO_TOKEN,
    MELHOR_ENVIO_USER_AGENT: env.MELHOR_ENVIO_USER_AGENT,
    MELHOR_ENVIO_SANDBOX: env.MELHOR_ENVIO_SANDBOX,
  });

  if (!provider || !env.SHIPPING_ORIGIN_CEP) {
    const result = buildUnavailableResult(country, postalCode, "not_configured");
    cacheQuote(cacheKey, result);
    return result;
  }

  // Seguro opcional (feat/seguro-opcional): uma SEGUNDA cotação, em paralelo,
  // com o valor declarado zerado — dobra as chamadas à Melhor Envio por
  // consulta não cacheada (o cache de 10 min de quoteCache.ts não muda: ele
  // guarda o resultado já mesclado, então uma segunda requisição idêntica
  // continua custando zero chamadas extras). A PRIMEIRA cotação (com seguro
  // real) é a única que decide se a resposta é "ok" — a segunda nunca derruba
  // a cotação por falhar (ver mergeInsuranceOptions).
  const [providerResult, withoutInsuranceResult, destinationInfo] = await Promise.all([
    provider.calculate({
      originPostalCode: env.SHIPPING_ORIGIN_CEP,
      destinationPostalCode: postalCode,
      shipment: computed.shipment,
    }),
    provider.calculate({
      originPostalCode: env.SHIPPING_ORIGIN_CEP,
      destinationPostalCode: postalCode,
      shipment: { ...computed.shipment, insuranceValueBRL: INSURANCE_WAIVED_VALUE_BRL },
    }),
    lookupPostalCode(postalCode),
  ]);

  const result: ShippingQuoteResult = providerResult.ok
    ? {
        destination: { country, postalCode, city: destinationInfo.city, state: destinationInfo.state },
        mode: "domestic" as const,
        options: mergeInsuranceOptions(providerResult.options, withoutInsuranceResult),
        requiresConfirmation: false,
        notice: null,
        unavailable: null,
        insuranceValueBRL: computed.shipment.insuranceValueBRL,
      }
    : buildUnavailableResult(country, postalCode, providerResult.reason, destinationInfo.city, destinationInfo.state);

  cacheQuote(cacheKey, result);
  return result;
}
