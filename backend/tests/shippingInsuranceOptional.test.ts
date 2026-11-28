import { describe, expect, it } from "vitest";
import { INSURANCE_WAIVED_VALUE_BRL, mergeInsuranceOptions } from "../src/lib/shipping/insuranceOptional";
import type { ShippingOption, ShippingProviderResult } from "../src/lib/shipping/types";

const option = (id: string, priceBRL: number): ShippingOption => ({
  id,
  carrier: "Correios",
  service: id === "1" ? "PAC" : "SEDEX",
  priceBRL,
  deliveryDaysMin: 5,
  deliveryDaysMax: 8,
  kind: "quoted",
});

const ok = (options: ShippingOption[]): ShippingProviderResult => ({ ok: true, options });

describe("mergeInsuranceOptions", () => {
  it("valor mínimo/zero confirmado na Etapa 0: a constante é 0, sem piso", () => {
    expect(INSURANCE_WAIVED_VALUE_BRL).toBe(0);
  });

  it("mescla as duas cotações pelo id do serviço: priceBRL vem da primeira, priceWithoutInsuranceBRL da segunda", () => {
    const withInsurance = [option("1", 47.91), option("2", 51.2)];
    const withoutInsurance = ok([option("1", 37.62), option("2", 42.1)]);

    expect(mergeInsuranceOptions(withInsurance, withoutInsurance)).toEqual([
      { ...option("1", 47.91), priceWithoutInsuranceBRL: 37.62 },
      { ...option("2", 51.2), priceWithoutInsuranceBRL: 42.1 },
    ]);
  });

  it("segunda cotação indisponível (ok:false): seguro não é opcional em NENHUMA opção, mas a primeira cotação não é afetada", () => {
    const withInsurance = [option("1", 47.91)];
    const withoutInsurance: ShippingProviderResult = { ok: false, reason: "provider_error" };

    expect(mergeInsuranceOptions(withInsurance, withoutInsurance)).toEqual([{ ...option("1", 47.91), priceWithoutInsuranceBRL: null }]);
  });

  it("segunda cotação ausente (null): mesmo resultado da indisponível — sempre com seguro", () => {
    const withInsurance = [option("1", 47.91)];
    expect(mergeInsuranceOptions(withInsurance, null)).toEqual([{ ...option("1", 47.91), priceWithoutInsuranceBRL: null }]);
  });

  it("opção que só existe na PRIMEIRA cotação (ex: transportadora que só aceita acima de um valor declarado): seguro não é opcional só para ela", () => {
    const withInsurance = [option("1", 47.91), option("2", 51.2)];
    const withoutInsurance = ok([option("1", 37.62)]); // "2" não veio na segunda cotação

    expect(mergeInsuranceOptions(withInsurance, withoutInsurance)).toEqual([
      { ...option("1", 47.91), priceWithoutInsuranceBRL: 37.62 },
      { ...option("2", 51.2), priceWithoutInsuranceBRL: null },
    ]);
  });

  it("opção nova que só existe na SEGUNDA cotação é ignorada (o contrato é sempre o conjunto da primeira)", () => {
    const withInsurance = [option("1", 47.91)];
    const withoutInsurance = ok([option("1", 37.62), option("2", 10)]);

    expect(mergeInsuranceOptions(withInsurance, withoutInsurance)).toEqual([{ ...option("1", 47.91), priceWithoutInsuranceBRL: 37.62 }]);
  });

  it("lista vazia na primeira cotação: lista vazia (nada para mesclar)", () => {
    expect(mergeInsuranceOptions([], ok([option("1", 10)]))).toEqual([]);
  });
});
