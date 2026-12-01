import { describe, expect, it } from "vitest";
import {
  BOX_FILL_FACTOR,
  computeShipment,
  getExtraShipmentBoxes,
  getShipmentConfig,
  type ShipmentConfig,
} from "../src/lib/shipping/shipment";

const config: ShipmentConfig = { box: { lengthCm: 40, widthCm: 30, heightCm: 25 }, packagingWeightG: 300 };
const item = (overrides = {}) => ({ weightGrams: 80, sizeCm: 3, quantity: 1, unitPriceBRL: 100, ...overrides });

// G2 50x30x25/500g, G3 65x45x25/500g, G4 70x40x30/500g, folga 5cm por lado —
// mesmos valores padrão de lib/env.ts (feat/frete-caixa-por-peca,
// feat/frete-caixa-g4).
const extraBoxes = getExtraShipmentBoxes({
  SHIPPING_BOX_G2_LENGTH_CM: 50,
  SHIPPING_BOX_G2_WIDTH_CM: 30,
  SHIPPING_BOX_G2_HEIGHT_CM: 25,
  SHIPPING_BOX_G2_PACKAGING_WEIGHT_G: 500,
  SHIPPING_BOX_G3_LENGTH_CM: 65,
  SHIPPING_BOX_G3_WIDTH_CM: 45,
  SHIPPING_BOX_G3_HEIGHT_CM: 25,
  SHIPPING_BOX_G3_PACKAGING_WEIGHT_G: 500,
  SHIPPING_BOX_G4_LENGTH_CM: 70,
  SHIPPING_BOX_G4_WIDTH_CM: 40,
  SHIPPING_BOX_G4_HEIGHT_CM: 30,
  SHIPPING_BOX_G4_PACKAGING_WEIGHT_G: 500,
});
const configWithExtraBoxes: ShipmentConfig = { ...config, extraBoxes, extraBoxMarginCm: 5 };

// Capela 40x20x14 (C13 real) — não cabe em M pelo cubo (sizeCm 40 > 25),
// cabe em G2 com a folga de 5cm por lado: cada lado +10 = 50x30x24 <= 50x30x25.
const capela40x20x14 = (overrides = {}) => ({
  weightGrams: 8500,
  sizeCm: 40,
  quantity: 1,
  unitPriceBRL: 3000,
  realLengthCm: 40,
  realWidthCm: 20,
  realHeightCm: 14,
  ...overrides,
});

// C47 real — 41x50x10. Com +10cm por lado (5cm de folga x2): 60x51x20,
// ordenado [60,51,20]. Não cabe em G2 (50x30x25), G3 (65x45x25, ordenado
// [65,45,25]: 51 > 45) nem G4 (70x40x30, ordenado [70,40,30]: 51 > 40) —
// fica sem caixa (over_limits) mesmo depois de G4 (feat/frete-caixa-g4): o
// lado de 51cm sempre excede a segunda maior dimensão das 3 caixas extras.
const capelaC47 = (overrides = {}) => ({
  weightGrams: 12400,
  sizeCm: 41,
  quantity: 1,
  unitPriceBRL: 4340,
  realLengthCm: 41,
  realWidthCm: 50,
  realHeightCm: 10,
  ...overrides,
});

describe("computeShipment", () => {
  it("usa sempre a caixa fixa, soma peso (embalagem uma vez) e seguro", () => {
    const result = computeShipment([item({ quantity: 2, unitPriceBRL: 50.5 }), item({ weightGrams: 120, unitPriceBRL: 10 })], config);
    expect(result).toEqual({
      ok: true,
      shipment: { box: { lengthCm: 40, widthCm: 30, heightCm: 25 }, weightGrams: 80 * 2 + 120 + 300, insuranceValueBRL: 111 },
    });
  });

  it("peça com sizeCm 25 cabe (volume 15625 <= 18000)", () => {
    expect(computeShipment([item({ sizeCm: 25 })], config).ok).toBe(true);
  });

  it("peça com sizeCm 26 é over_limits", () => {
    expect(computeShipment([item({ sizeCm: 26 })], config)).toEqual({ ok: false, reason: "over_limits" });
  });

  it("volume exatamente no limite passa e acima dele é over_limits", () => {
    const limit = 40 * 30 * 25 * BOX_FILL_FACTOR; // 18000
    expect(computeShipment([item({ sizeCm: 10, quantity: 18 })], config).ok).toBe(true); // 18 x 1000 = 18000
    expect(computeShipment([item({ sizeCm: 10, quantity: 19 })], config)).toEqual({ ok: false, reason: "over_limits" });
    expect(limit).toBe(18000);
  });

  it("quantidade alta de peças pequenas estoura o volume", () => {
    expect(computeShipment([item({ sizeCm: 3, quantity: 99 })], config).ok).toBe(true); // 2673 cm³
    expect(computeShipment([item({ sizeCm: 6, quantity: 99 })], config)).toEqual({ ok: false, reason: "over_limits" }); // 21384
  });

  it("peso ou tamanho zerados são incomplete_product_data", () => {
    expect(computeShipment([item({ weightGrams: 0 })], config)).toEqual({ ok: false, reason: "incomplete_product_data" });
    expect(computeShipment([item({ sizeCm: 0 })], config)).toEqual({ ok: false, reason: "incomplete_product_data" });
  });

  it("respeita a caixa e a embalagem sobrescritas por configuração", () => {
    const custom = getShipmentConfig({
      SHIPPING_BOX_LENGTH_CM: 20,
      SHIPPING_BOX_WIDTH_CM: 20,
      SHIPPING_BOX_HEIGHT_CM: 10,
      SHIPPING_PACKAGING_WEIGHT_G: 500,
    });
    expect(computeShipment([item({ sizeCm: 11 })], custom)).toEqual({ ok: false, reason: "over_limits" });
    const ok = computeShipment([item()], custom);
    expect(ok).toMatchObject({ ok: true, shipment: { box: { lengthCm: 20, widthCm: 20, heightCm: 10 }, weightGrams: 580 } });
  });
});

// feat/frete-caixa-por-peca / feat/frete-caixa-g4: caixas extras (G2/G3/G4)
// só entram quando o pedido é 1 peça com as 3 medidas reais que não cabe em
// M pelo cubo.
describe("computeShipment — caixas extras (G2/G3/G4, medidas reais)", () => {
  it("NÃO REGRESSÃO: as peças que já cotam hoje continuam com o MESMO resultado, com ou sem extraBoxes na config", () => {
    // Peça pequena de sempre (cabe em M pelo cubo) — com extraBoxes
    // disponíveis, nem chega a olhar pra elas.
    const semConfig = computeShipment([item()], config);
    const comConfig = computeShipment([item()], configWithExtraBoxes);
    expect(semConfig).toEqual(comConfig);
    expect(comConfig).toEqual({
      ok: true,
      shipment: { box: { lengthCm: 40, widthCm: 30, heightCm: 25 }, weightGrams: 80 + 300, insuranceValueBRL: 100 },
    });

    // SKU 80 corrigido (Esfera de Quartzo Leitoso, 7,4cm real, não mais
    // 74,01) — já cabe em M pelo cubo (7,4³=405 <= 18000), com ou sem as
    // medidas reais presentes.
    const esfera80 = item({ weightGrams: 589, sizeCm: 7.4, unitPriceBRL: 110 });
    expect(computeShipment([esfera80], configWithExtraBoxes)).toEqual({
      ok: true,
      shipment: { box: { lengthCm: 40, widthCm: 30, heightCm: 25 }, weightGrams: 589 + 300, insuranceValueBRL: 110 },
    });

    // Peça que hoje já é over_limits por sizeCm > 25 e NÃO tem as 3 medidas
    // reais (ex.: um dos obeliscos da investigação) continua over_limits —
    // extraBoxes não ajuda sem medida real.
    expect(computeShipment([item({ sizeCm: 62 })], configWithExtraBoxes)).toEqual({ ok: false, reason: "over_limits" });
  });

  it("peça única com 3 medidas reais que não cabe em M: escolhe G2 (a menor que serve)", () => {
    const result = computeShipment([capela40x20x14()], configWithExtraBoxes);
    expect(result).toEqual({
      ok: true,
      shipment: {
        box: { lengthCm: 50, widthCm: 30, heightCm: 25 },
        weightGrams: 8500 + 500,
        insuranceValueBRL: 3000,
      },
    });
  });

  it("peça única com 3 medidas reais que só cabe em G3 (maior que G2, menor que o limite)", () => {
    // 52x24x16 (C18 real) — com +10cm por lado: [62,34,26]. Não cabe em G2
    // (50x30x25: 62>50). Cabe em G3 (65x45x25, ordenado [65,45,25]):
    // 62<=65, 34<=45, 26<=25? NÃO — ajusta para um valor que caiba: usa
    // 54x23x10 (C34 real), +10 por lado = [64,33,20], G3 ordenado
    // [65,45,25]: 64<=65, 33<=45, 20<=25 — cabe.
    const c34 = {
      weightGrams: 12100,
      sizeCm: 54,
      quantity: 1,
      unitPriceBRL: 2420,
      realLengthCm: 54,
      realWidthCm: 23,
      realHeightCm: 10,
    };
    const result = computeShipment([c34], configWithExtraBoxes);
    expect(result).toEqual({
      ok: true,
      shipment: {
        box: { lengthCm: 65, widthCm: 45, heightCm: 25 },
        weightGrams: 12100 + 500,
        insuranceValueBRL: 2420,
      },
    });
  });

  // feat/frete-caixa-g4: G4 (70x40x30, testada DEPOIS de G3) resolve peças
  // que antes ficavam "a combinar" só por estourarem a altura (25cm) ou o
  // comprimento (65cm) de G3 com a folga de 5cm.
  it("peça única com 3 medidas reais que só cabe em G4 (52x24x16, C18 real — +10cm por lado = [62,34,26]; G3 ordenado [65,45,25] falha na altura 26>25, G4 ordenado [70,40,30] cabe)", () => {
    const c18 = {
      weightGrams: 18100,
      sizeCm: 52,
      quantity: 1,
      unitPriceBRL: 4525,
      realLengthCm: 52,
      realWidthCm: 24,
      realHeightCm: 16,
    };
    expect(computeShipment([c18], configWithExtraBoxes)).toEqual({
      ok: true,
      shipment: { box: { lengthCm: 70, widthCm: 40, heightCm: 30 }, weightGrams: 18100 + 500, insuranceValueBRL: 4525 },
    });
  });

  it("peça única com 3 medidas reais que só cabe em G4 (59x15x20, C46 real — +10cm por lado = [69,30,25]; G3 ordenado [65,45,25] falha no comprimento 69>65, G4 ordenado [70,40,30] cabe)", () => {
    const c46 = {
      weightGrams: 16600,
      sizeCm: 59,
      quantity: 1,
      unitPriceBRL: 5810,
      realLengthCm: 59,
      realWidthCm: 15,
      realHeightCm: 20,
    };
    expect(computeShipment([c46], configWithExtraBoxes)).toEqual({
      ok: true,
      shipment: { box: { lengthCm: 70, widthCm: 40, heightCm: 30 }, weightGrams: 16600 + 500, insuranceValueBRL: 5810 },
    });
  });

  it("peça que cabe em G3 E em G4 escolhe a MENOR que serve (G3, testada primeiro na ordem M→G2→G3→G4)", () => {
    // Dimensões hipotéticas (não um SKU real) escolhidas só para cair dentro
    // das duas caixas ao mesmo tempo: 31x21x14 +10cm por lado = [41,31,24].
    // G3 ordenado [65,45,25]: 41<=65, 31<=45, 24<=25 — cabe. G4 ordenado
    // [70,40,30] também caberia, mas G3 vem primeiro em extraBoxes e deve
    // ser a escolhida (G4 nunca é sequer testada neste caso).
    const peca = {
      weightGrams: 9500,
      sizeCm: 31,
      quantity: 1,
      unitPriceBRL: 2000,
      realLengthCm: 31,
      realWidthCm: 21,
      realHeightCm: 14,
    };
    expect(computeShipment([peca], configWithExtraBoxes)).toEqual({
      ok: true,
      shipment: { box: { lengthCm: 65, widthCm: 45, heightCm: 25 }, weightGrams: 9500 + 500, insuranceValueBRL: 2000 },
    });
  });

  it("peça única com 3 medidas reais que não cabe em NENHUMA caixa, nem G4 (C47, 41x50x10) fica over_limits", () => {
    expect(computeShipment([capelaC47()], configWithExtraBoxes)).toEqual({ ok: false, reason: "over_limits" });
  });

  it("peça sem as 3 medidas reais e com sizeCm > 25 continua over_limits (não testa G2/G3)", () => {
    const semMedidaReal = item({ sizeCm: 40, weightGrams: 2000 }); // sem realLengthCm/WidthCm/HeightCm
    expect(computeShipment([semMedidaReal], configWithExtraBoxes)).toEqual({ ok: false, reason: "over_limits" });
  });

  it("pedido com 2 peças (mesmo com medidas reais) usa a regra do cubo, só na caixa M", () => {
    const duasCapelas = [capela40x20x14({ quantity: 1 }), capela40x20x14({ quantity: 1, unitPriceBRL: 1000 })];
    // 2 peças distintas no carrinho (items.length === 2) — nunca olha pra
    // extraBoxes, mesmo as duas tendo as 3 medidas reais.
    expect(computeShipment(duasCapelas, configWithExtraBoxes)).toEqual({ ok: false, reason: "over_limits" });
  });

  it("peça única com medida real mas quantidade 2 usa a regra do cubo, só na caixa M", () => {
    const duasUnidades = capela40x20x14({ quantity: 2 });
    expect(computeShipment([duasUnidades], configWithExtraBoxes)).toEqual({ ok: false, reason: "over_limits" });
  });

  it("peso de embalagem: 300g na M, 500g na G2/G3/G4 (configuráveis)", () => {
    const naM = computeShipment([item()], configWithExtraBoxes);
    expect(naM).toMatchObject({ shipment: { weightGrams: 80 + 300 } });

    const naG2 = computeShipment([capela40x20x14()], configWithExtraBoxes);
    expect(naG2).toMatchObject({ shipment: { weightGrams: 8500 + 500 } });
  });

  it("folga e dimensões das caixas extras vêm de variáveis de ambiente (getExtraShipmentBoxes)", () => {
    const customExtra = getExtraShipmentBoxes({
      SHIPPING_BOX_G2_LENGTH_CM: 55,
      SHIPPING_BOX_G2_WIDTH_CM: 35,
      SHIPPING_BOX_G2_HEIGHT_CM: 25,
      SHIPPING_BOX_G2_PACKAGING_WEIGHT_G: 450,
      SHIPPING_BOX_G3_LENGTH_CM: 70,
      SHIPPING_BOX_G3_WIDTH_CM: 50,
      SHIPPING_BOX_G3_HEIGHT_CM: 30,
      SHIPPING_BOX_G3_PACKAGING_WEIGHT_G: 700,
      SHIPPING_BOX_G4_LENGTH_CM: 80,
      SHIPPING_BOX_G4_WIDTH_CM: 60,
      SHIPPING_BOX_G4_HEIGHT_CM: 40,
      SHIPPING_BOX_G4_PACKAGING_WEIGHT_G: 900,
    });
    expect(customExtra).toEqual([
      { box: { lengthCm: 55, widthCm: 35, heightCm: 25 }, packagingWeightG: 450 },
      { box: { lengthCm: 70, widthCm: 50, heightCm: 30 }, packagingWeightG: 700 },
      { box: { lengthCm: 80, widthCm: 60, heightCm: 40 }, packagingWeightG: 900 },
    ]);

    // C47 (41x50x10) não cabe em NENHUMA caixa com a folga padrão de 5cm
    // (ver teste acima). Com extraBoxMarginCm=0 (sem folga) e a G3 maior
    // (70x50x30) desta config customizada, as mesmas 3 medidas (sem nenhum
    // acréscimo) cabem: [41,50,10] ordenado [50,41,10] vs caixa ordenada
    // [70,50,30] — confirma que a folga vem da config (não um valor fixo no
    // código): a MESMA peça que não cabia em lugar nenhum passa a caber
    // só porque a margem mudou. G3 (não G4) é a escolhida, mesmo as duas
    // servindo, porque vem primeiro na ordem M→G2→G3→G4.
    const semFolga: ShipmentConfig = { ...config, extraBoxes: customExtra, extraBoxMarginCm: 0 };
    expect(computeShipment([capelaC47()], semFolga)).toMatchObject({
      ok: true,
      shipment: { box: { lengthCm: 70, widthCm: 50, heightCm: 30 } },
    });
  });
});
