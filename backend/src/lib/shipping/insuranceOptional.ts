import type { ShippingOption, ShippingOptionWithInsuranceChoice, ShippingProviderResult } from "./types";

// Etapa 0 (investigação feat/seguro-opcional): confirmado contra o sandbox da
// Melhor Envio que insurance_value = 0 é aceito sem erro (HTTP 200, preços
// válidos em todos os serviços comparáveis) — nenhum piso mínimo necessário.
export const INSURANCE_WAIVED_VALUE_BRL = 0;

// Pareia pelo id do serviço (estável entre as duas chamadas — mesmo serviço,
// mesma transportadora, só o valor declarado muda). Opção que não existe na
// segunda cotação (ou segunda cotação inteira indisponível) => seguro NÃO é
// opcional ali: priceWithoutInsuranceBRL sai null e o frontend nunca mostra a
// escolha para essa opção específica.
export function mergeInsuranceOptions(
  withInsurance: ShippingOption[],
  withoutInsuranceResult: ShippingProviderResult | null
): ShippingOptionWithInsuranceChoice[] {
  const withoutInsurancePriceById =
    withoutInsuranceResult?.ok === true ? new Map(withoutInsuranceResult.options.map((option) => [option.id, option.priceBRL])) : null;

  return withInsurance.map((option) => ({
    ...option,
    priceWithoutInsuranceBRL: withoutInsurancePriceById?.get(option.id) ?? null,
  }));
}
