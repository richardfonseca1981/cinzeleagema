import { describe, expect, it } from "vitest";
import { QUOTE_CACHE_TTL_MS, type StoredShipping } from "./storage";
import { destinationFor, insuranceDeltaBRL, resolveShippingSummary, sameShipping, shippingAmountBRL, shippingQuoteSnapshot } from "./summary";
import type { ShippingOption, ShippingQuoteResult, ShippingUnavailableReason } from "./types";

const NOW = 1_800_000_000_000;
const pac: ShippingOption = { id: "pac", carrier: "Correios", service: "PAC", priceBRL: 30, deliveryDaysMin: 5, deliveryDaysMax: 8, kind: "quoted" };
const sedex: ShippingOption = { id: "sedex", carrier: "Correios", service: "SEDEX", priceBRL: 50, deliveryDaysMin: 1, deliveryDaysMax: 2, kind: "quoted" };
const dhl: ShippingOption = { id: "intl-1", carrier: "DHL", service: "DHL", priceBRL: 210, deliveryDaysMin: 7, deliveryDaysMax: 15, kind: "quoted" };

const result = (options: ShippingOption[], over: Partial<ShippingQuoteResult> = {}): ShippingQuoteResult => ({
  destination: { country: "BR", postalCode: "01001000", city: "São Paulo", state: "SP" },
  mode: "domestic", options, requiresConfirmation: false, notice: null, unavailable: null, ...over,
});
const unavailable = (reason: ShippingUnavailableReason, over: Partial<ShippingQuoteResult> = {}) =>
  result([], { unavailable: { reason }, ...over });

const stored = (over: Partial<StoredShipping> = {}): StoredShipping => ({
  version: 2, country: "BR", postalCode: "01001000", city: "São Paulo", state: "SP",
  quote: { result: result([pac, sedex]), signature: "a:1", savedAt: NOW }, selection: "pac", arrangeChoice: null,
  insuranceEnabled: true, insuranceAcknowledged: false, ...over,
});
const withQuote = (r: ShippingQuoteResult, over: Partial<StoredShipping> = {}) =>
  stored({ quote: { result: r, signature: "a:1", savedAt: NOW }, selection: null, ...over });

describe("resolveShippingSummary — frete definitivo", () => {
  it("sem estado, sem cotação ou sem escolha: 'none' (não há frete utilizável)", () => {
    expect(resolveShippingSummary(null, "a:1", NOW)).toEqual({ kind: "none" });
    expect(resolveShippingSummary(stored({ quote: null, selection: null }), "a:1", NOW)).toEqual({ kind: "none" });
    expect(resolveShippingSummary(stored({ selection: null }), "a:1", NOW)).toEqual({ kind: "none" });
  });

  it("opção cotada válida (Brasil): valor definitivo, sem 'estimated'", () => {
    const s = resolveShippingSummary(stored(), "a:1", NOW + 1000);
    expect(s).toMatchObject({ kind: "quoted", option: { id: "pac" }, international: false, taxesNotIncluded: false, fresh: true });
    expect(shippingAmountBRL(s)).toBe(30);
  });

  it("exterior cotado: definitivo, com impostos de importação não incluídos", () => {
    const s = resolveShippingSummary(
      stored({ country: "US", quote: { result: result([dhl], { mode: "international", notice: "taxes_not_included" }), signature: "a:1", savedAt: NOW }, selection: "intl-1" }),
      "a:1",
      NOW
    );
    expect(s).toMatchObject({ kind: "quoted", international: true, taxesNotIncluded: true, fresh: true });
    expect(shippingAmountBRL(s)).toBe(210);
  });

  it("a cotação vale por 10 minutos: com exatos 10 min já não é 'fresh' (o valor é recalculado ao confirmar)", () => {
    expect(resolveShippingSummary(stored(), "a:1", NOW + QUOTE_CACHE_TTL_MS - 1)).toMatchObject({ kind: "quoted", fresh: true });
    expect(resolveShippingSummary(stored(), "a:1", NOW + QUOTE_CACHE_TTL_MS)).toMatchObject({ kind: "quoted", fresh: false });
    expect(resolveShippingSummary(stored(), "a:1", NOW + 30 * 60 * 1000)).toMatchObject({ kind: "quoted", fresh: false });
  });

  it("carrinho mudou depois da cotação: 'none' — o preço antigo nunca é mostrado nem usado", () => {
    const s = resolveShippingSummary(stored(), "a:2", NOW + 1000);
    expect(s).toEqual({ kind: "none" });
    expect(shippingAmountBRL(s)).toBeNull();
  });

  it("escolha que não existe mais na cotação: 'none'", () => {
    expect(resolveShippingSummary(stored({ selection: "sumiu" }), "a:1", NOW).kind).toBe("none");
  });

  it.each(["over_limits", "no_rates_configured", "incomplete_product_data"] as const)(
    "%s: 'a combinar' automático, sem preço",
    (reason) => {
      const s = resolveShippingSummary(withQuote(unavailable(reason)), "a:1", NOW + 1000);
      expect(s).toEqual({ kind: "arrange", reason, international: false, fresh: true });
      expect(shippingAmountBRL(s)).toBeNull();
    }
  );

  it("país sem tarifa no exterior: 'a combinar' internacional", () => {
    const s = resolveShippingSummary(
      withQuote(unavailable("no_rates_configured", { mode: "international", notice: "taxes_not_included" }), { country: "PT" }),
      "a:1",
      NOW
    );
    expect(s).toEqual({ kind: "arrange", reason: "no_rates_configured", international: true, fresh: true });
  });

  it("'a combinar' automático também vence em 10 minutos (recalculado ao confirmar)", () => {
    expect(resolveShippingSummary(withQuote(unavailable("over_limits")), "a:1", NOW + QUOTE_CACHE_TTL_MS)).toMatchObject({ kind: "arrange", fresh: false });
  });

  it.each(["provider_error", "not_configured", "invalid_destination"] as const)(
    "%s NUNCA vira 'a combinar' sozinho: 'none'",
    (reason) => {
      expect(resolveShippingSummary(withQuote(unavailable(reason)), "a:1", NOW).kind).toBe("none");
    }
  );

  it("escolha explícita de 'a combinar' depois de falha técnica: vale para o mesmo carrinho", () => {
    const s = resolveShippingSummary(
      stored({ quote: null, selection: null, arrangeChoice: { signature: "a:1", cause: "timeout", chosenAt: NOW } }),
      "a:1",
      NOW + 60 * 60 * 1000
    );
    expect(s).toEqual({ kind: "arrange", reason: "technical_choice", international: false, fresh: true });
  });

  it("a escolha de 'a combinar' NÃO vale se o carrinho mudou", () => {
    const s = resolveShippingSummary(
      stored({ quote: null, selection: null, arrangeChoice: { signature: "a:1", cause: "timeout", chosenAt: NOW } }),
      "a:2",
      NOW
    );
    expect(s).toEqual({ kind: "none" });
  });
});

describe("sameShipping — o que o comprador estava vendo é o que vale?", () => {
  const quoted = (option: ShippingOption) => resolveShippingSummary(stored({ selection: option.id }), "a:1", NOW);

  it("mesma opção e mesmo valor", () => {
    expect(sameShipping(quoted(pac), quoted(pac))).toBe(true);
  });

  it("valor diferente, ou outra opção, ou 'none' contra algo: diferente", () => {
    expect(sameShipping(quoted(pac), resolveShippingSummary(stored({ quote: { result: result([{ ...pac, priceBRL: 31 }]), signature: "a:1", savedAt: NOW } }), "a:1", NOW))).toBe(false);
    expect(sameShipping(quoted(pac), quoted(sedex))).toBe(false);
    expect(sameShipping({ kind: "none" }, quoted(pac))).toBe(false);
    expect(sameShipping({ kind: "none" }, { kind: "none" })).toBe(false);
  });

  it("'a combinar': mesmo motivo é igual; motivo diferente ou cotado contra a combinar é diferente", () => {
    const a = { kind: "arrange", reason: "over_limits", international: false, fresh: true } as const;
    expect(sameShipping(a, { ...a, fresh: false })).toBe(true);
    expect(sameShipping(a, { ...a, reason: "no_rates_configured" })).toBe(false);
    expect(sameShipping(a, quoted(pac))).toBe(false);
  });
});

describe("seguro opcional (feat/seguro-opcional, só nacional)", () => {
  const withInsurance = { ...pac, priceWithoutInsuranceBRL: 22 };
  const resultWithInsurance = (options = [withInsurance]) => result(options, { insuranceValueBRL: 2500 });

  it("opção com priceWithoutInsuranceBRL e insuranceValueBRL na cotação: insuranceAvailable true, seguro marcado por padrão", () => {
    const s = resolveShippingSummary(withQuote(resultWithInsurance(), { selection: "pac" }), "a:1", NOW);
    expect(s).toMatchObject({ kind: "quoted", insuranceAvailable: true, insuranceEnabled: true, insuranceAcknowledged: false, insuranceValueBRL: 2500 });
    expect(shippingAmountBRL(s)).toBe(30); // com seguro: priceBRL normal
  });

  it("seguro recusado (insuranceEnabled:false no storage): shippingAmountBRL usa priceWithoutInsuranceBRL", () => {
    const s = resolveShippingSummary(withQuote(resultWithInsurance(), { selection: "pac", insuranceEnabled: false, insuranceAcknowledged: true }), "a:1", NOW);
    expect(s).toMatchObject({ insuranceEnabled: false, insuranceAcknowledged: true });
    expect(shippingAmountBRL(s)).toBe(22);
  });

  it("opção sem priceWithoutInsuranceBRL (seguro não opcional ali): insuranceAvailable false, enabled/acknowledged fixos mesmo com storage dizendo o contrário", () => {
    const s = resolveShippingSummary(
      withQuote(result([pac], { insuranceValueBRL: 2500 }), { selection: "pac", insuranceEnabled: false, insuranceAcknowledged: true }),
      "a:1",
      NOW
    );
    expect(s).toMatchObject({ insuranceAvailable: false, insuranceEnabled: true, insuranceAcknowledged: false, insuranceValueBRL: null });
    expect(shippingAmountBRL(s)).toBe(30);
  });

  it("compatibilidade de implantação: resposta do backend ANTIGO (sem priceWithoutInsuranceBRL/insuranceValueBRL — campos AUSENTES, não null) é tratada como seguro não opcional, igual ao comportamento de antes desta feature", () => {
    // Round-trip real por JSON (não só objeto JS sem a chave): simula
    // exatamente o que chegaria pela rede de um backend anterior a esta
    // feature, onde os campos não existem no contrato nenhum.
    const oldBackendResult = JSON.parse(
      JSON.stringify({
        destination: { country: "BR", postalCode: "01001000", city: "São Paulo", state: "SP" },
        mode: "domestic",
        options: [{ id: "pac", carrier: "Correios", service: "PAC", priceBRL: 30, deliveryDaysMin: 5, deliveryDaysMax: 8, kind: "quoted" }],
        requiresConfirmation: false,
        notice: null,
        unavailable: null,
        // insuranceValueBRL propositalmente OMITIDO
      })
    ) as ShippingQuoteResult;
    expect("insuranceValueBRL" in oldBackendResult).toBe(false);
    expect("priceWithoutInsuranceBRL" in oldBackendResult.options[0]).toBe(false);

    const s = resolveShippingSummary(withQuote(oldBackendResult, { selection: "pac" }), "a:1", NOW);
    expect(s).toMatchObject({
      kind: "quoted",
      insuranceAvailable: false,
      insuranceEnabled: true,
      insuranceAcknowledged: false,
      insuranceValueBRL: null,
    });
    // priceBRL continua com o MESMO significado (valor final, com seguro
    // embutido como sempre foi) — nenhuma caixa de seguro é exibida.
    expect(shippingAmountBRL(s)).toBe(30);
  });

  it("exterior nunca tem seguro opcional, mesmo com os campos preenchidos", () => {
    const intlOption = { ...dhl, priceWithoutInsuranceBRL: 180 };
    const s = resolveShippingSummary(
      stored({
        country: "US",
        quote: { result: result([intlOption], { mode: "international", notice: "taxes_not_included", insuranceValueBRL: 500 }), signature: "a:1", savedAt: NOW },
        selection: "intl-1",
      }),
      "a:1",
      NOW
    );
    expect(s).toMatchObject({ insuranceAvailable: false, insuranceEnabled: true, insuranceValueBRL: null });
  });

  it("insuranceDeltaBRL: diferença entre com e sem seguro; null quando não opcional", () => {
    expect(insuranceDeltaBRL(withInsurance)).toBe(8);
    expect(insuranceDeltaBRL(pac)).toBeNull();
  });

  it("sameShipping distingue a MESMA opção com seguro ligado/desligado", () => {
    const on = resolveShippingSummary(withQuote(resultWithInsurance(), { selection: "pac", insuranceEnabled: true }), "a:1", NOW);
    const off = resolveShippingSummary(withQuote(resultWithInsurance(), { selection: "pac", insuranceEnabled: false }), "a:1", NOW);
    expect(sameShipping(on, off)).toBe(false);
    expect(sameShipping(on, on)).toBe(true);
  });
});

describe("destinationFor", () => {
  it("sem frete utilizável, sem destino na mensagem", () => {
    expect(destinationFor(stored({ selection: null }), { kind: "none" })).toBeNull();
    expect(destinationFor(null, { kind: "none" })).toBeNull();
  });

  it("com frete: país, CEP e cidade/UF", () => {
    const s = stored();
    expect(destinationFor(s, resolveShippingSummary(s, "a:1", NOW))).toEqual({ country: "BR", postalCode: "01001000", city: "São Paulo", state: "SP" });
  });

  it("nunca usa a cidade de uma cotação de OUTRO país", () => {
    const s = withQuote(unavailable("no_rates_configured", { mode: "international" }), { country: "PT", postalCode: "", city: null, state: null });
    expect(destinationFor(s, resolveShippingSummary(s, "a:1", NOW))).toEqual({ country: "PT", postalCode: "", city: null, state: null });
  });

  it("usa a cidade da cotação se o nome do CEP não foi guardado", () => {
    const s = stored({ city: null, state: null });
    expect(destinationFor(s, resolveShippingSummary(s, "a:1", NOW))).toMatchObject({ city: "São Paulo", state: "SP" });
  });
});

describe("shippingQuoteSnapshot (fix/pedido-whatsapp-frete-snapshot)", () => {
  it("'none'/'a combinar': null (sem custo definido para gravar)", () => {
    expect(shippingQuoteSnapshot({ kind: "none" }, "01001000")).toBeNull();
    expect(shippingQuoteSnapshot({ kind: "arrange", reason: "over_limits", international: false, fresh: true }, "01001000")).toBeNull();
  });

  it("internacional (mesmo cotado): null — formato de CEP diferente do validado pelo backend", () => {
    const s = resolveShippingSummary(
      stored({ country: "US", quote: { result: result([dhl], { mode: "international" }), signature: "a:1", savedAt: NOW }, selection: "intl-1" }),
      "a:1",
      NOW
    );
    expect(shippingQuoteSnapshot(s, "")).toBeNull();
  });

  it("nacional cotado, sem seguro opcional: frete puro = priceBRL, sem seguro, valor declarado null", () => {
    const s = resolveShippingSummary(stored(), "a:1", NOW);
    expect(shippingQuoteSnapshot(s, "01001000")).toEqual({
      postalCode: "01001000",
      service: "PAC",
      deliveryDays: 8, // deliveryDaysMax
      shippingCost: 30,
      insuranceCost: 0,
      declaredValueBRL: null,
    });
  });

  it("nacional cotado, seguro disponível e incluído: frete puro sem seguro + custo do seguro separado", () => {
    const withInsurance = { ...pac, priceWithoutInsuranceBRL: 22 };
    const s = resolveShippingSummary(
      withQuote(result([withInsurance], { insuranceValueBRL: 2500 }), { selection: "pac", insuranceEnabled: true }),
      "a:1",
      NOW
    );
    expect(shippingQuoteSnapshot(s, "01001000")).toEqual({
      postalCode: "01001000",
      service: "PAC",
      deliveryDays: 8,
      shippingCost: 22,
      insuranceCost: 8,
      declaredValueBRL: 2500,
    });
  });

  it("nacional cotado, seguro disponível mas RECUSADO: insuranceCost 0, mas valor declarado continua informado", () => {
    const withInsurance = { ...pac, priceWithoutInsuranceBRL: 22 };
    const s = resolveShippingSummary(
      withQuote(result([withInsurance], { insuranceValueBRL: 2500 }), { selection: "pac", insuranceEnabled: false, insuranceAcknowledged: true }),
      "a:1",
      NOW
    );
    expect(shippingQuoteSnapshot(s, "01001000")).toEqual({
      postalCode: "01001000",
      service: "PAC",
      deliveryDays: 8,
      shippingCost: 22,
      insuranceCost: 0,
      declaredValueBRL: 2500,
    });
  });

  it("prazo: usa deliveryDaysMin quando Max é null; null quando os dois são null", () => {
    const onlyMin = { ...pac, deliveryDaysMax: null };
    const noDeadline = { ...pac, deliveryDaysMin: null, deliveryDaysMax: null };
    const s1 = resolveShippingSummary(withQuote(result([onlyMin]), { selection: "pac" }), "a:1", NOW);
    const s2 = resolveShippingSummary(withQuote(result([noDeadline]), { selection: "pac" }), "a:1", NOW);
    expect(shippingQuoteSnapshot(s1, "01001000")?.deliveryDays).toBe(5);
    expect(shippingQuoteSnapshot(s2, "01001000")?.deliveryDays).toBeNull();
  });
});
