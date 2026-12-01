import { describe, expect, it } from "vitest";
import { predictBox, type ExtractedDims } from "../src/scripts/suggestRealDimensions";
import { getExtraShipmentBoxes, type ShipmentConfig } from "../src/lib/shipping/shipment";

// Mesmos valores padrão de lib/env.ts (M 40x30x25/300g, G2 50x30x25/500g,
// G3 65x45x25/500g, G4 70x40x30/500g, folga 5cm por lado) — espelha
// shipmentConfigFromProcessEnv() sem variáveis de ambiente setadas.
const config: ShipmentConfig = {
  box: { lengthCm: 40, widthCm: 30, heightCm: 25 },
  packagingWeightG: 300,
  extraBoxes: getExtraShipmentBoxes({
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
  }),
  extraBoxMarginCm: 5,
};

const dims = (lengthCm: number, widthCm: number, heightCm: number): ExtractedDims => ({ lengthCm, widthCm, heightCm });

describe("predictBox", () => {
  it("peça pequena cabe em M (regra do cubo de sempre)", () => {
    const prediction = predictBox({ weightGrams: 80, sizeCm: 3, unitPriceBRL: 100 }, dims(3, 3, 3), config);
    expect(prediction).toEqual({ label: "M", chargedWeightG: 80 + 300 });
  });

  it("capela 40x20x14 não cabe em M mas cabe em G2 com a folga de 5cm", () => {
    const prediction = predictBox({ weightGrams: 8500, sizeCm: 40, unitPriceBRL: 3000 }, dims(40, 20, 14), config);
    expect(prediction).toEqual({ label: "G2", chargedWeightG: 8500 + 500 });
  });

  it("C47 (41x50x10) não cabe em M, G2, G3 nem G4 com a folga de 5cm — nenhuma", () => {
    const prediction = predictBox({ weightGrams: 12400, sizeCm: 41, unitPriceBRL: 4340 }, dims(41, 50, 10), config);
    expect(prediction).toEqual({ label: "nenhuma", chargedWeightG: null });
  });

  it("peça que só cabe em G4 (52x24x16, C18 real — ordenado+folga [62,34,26]: falha em G3 na altura 26>25, cabe em G4)", () => {
    const prediction = predictBox({ weightGrams: 18100, sizeCm: 52, unitPriceBRL: 4525 }, dims(52, 24, 16), config);
    expect(prediction).toEqual({ label: "G4", chargedWeightG: 18100 + 500 });
  });

  it("peça que cabe em G3 mas não em G2", () => {
    // Ordenado [55,40,20] + folga 10 = [65,50,30]. G2 (50x30x25) ordenada
    // [50,30,25]: 65>50, não cabe. G3 (65x45x25) ordenada [65,45,25]: 65<=65,
    // 50>45 — ainda não cabe. Ajustando para caber em G3: [53,35,15] -> +10 = [63,45,25].
    const prediction = predictBox({ weightGrams: 9000, sizeCm: 53, unitPriceBRL: 2000 }, dims(53, 35, 15), config);
    expect(prediction).toEqual({ label: "G3", chargedWeightG: 9000 + 500 });
  });

  it("sem extraBoxes configuradas, peça que não cabe em M fica sem caixa", () => {
    const configSemExtras: ShipmentConfig = { box: config.box, packagingWeightG: config.packagingWeightG };
    const prediction = predictBox({ weightGrams: 8500, sizeCm: 40, unitPriceBRL: 3000 }, dims(40, 20, 14), configSemExtras);
    expect(prediction).toEqual({ label: "nenhuma", chargedWeightG: null });
  });
});
