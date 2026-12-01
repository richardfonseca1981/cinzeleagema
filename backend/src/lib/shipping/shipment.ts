import { PACKAGE_MIN_WEIGHT_G } from "./limits";
import type { ShippingBox, ShippingShipment, ShippingUnavailableReason } from "./types";

// Decisão do cliente: NÃO há cadastro de tamanho de caixa. Todo pedido é
// cotado como UMA única caixa fixa de 40 x 30 x 25 cm (comprimento x largura
// x altura) com 300 g de embalagem vazia. Os valores podem ser sobrescritos
// por SHIPPING_BOX_* / SHIPPING_PACKAGING_WEIGHT_G (lib/env.ts).
export const DEFAULT_BOX_LENGTH_CM = 40;
export const DEFAULT_BOX_WIDTH_CM = 30;
export const DEFAULT_BOX_HEIGHT_CM = 25;
export const DEFAULT_PACKAGING_WEIGHT_G = 300;

// Fração do volume da caixa que as peças podem ocupar (o resto é
// enchimento/proteção). Premissa conservadora. Só vale pra regra do cubo
// (caixa M) — as caixas extras (G2/G3/G4) usam a regra 3D, sem fator de
// ocupação (ver fits3DWithMargin).
export const BOX_FILL_FACTOR = 0.6;

// Caixas extras (feat/frete-caixa-por-peca, ver CONTEXT.md) — só entram em
// jogo quando um pedido de 1 peça com as 3 medidas reais não cabe na caixa M
// pela regra do cubo de sempre. Mesmos valores padrão de lib/env.ts.
export const DEFAULT_BOX_G2_LENGTH_CM = 50;
export const DEFAULT_BOX_G2_WIDTH_CM = 30;
export const DEFAULT_BOX_G2_HEIGHT_CM = 25;
export const DEFAULT_BOX_G2_PACKAGING_WEIGHT_G = 500;
export const DEFAULT_BOX_G3_LENGTH_CM = 65;
export const DEFAULT_BOX_G3_WIDTH_CM = 45;
export const DEFAULT_BOX_G3_HEIGHT_CM = 25;
export const DEFAULT_BOX_G3_PACKAGING_WEIGHT_G = 500;
// G4 (feat/frete-caixa-g4, decisão do dono) — testada DEPOIS de G3. Maior
// lado (70cm) dentro do limite de transportadora (PACKAGE_MAX_SIDE_CM=105,
// ver limits.ts); a tarifa real dos Correios para esse tamanho é A
// CONFIRMAR na cotação real (não simulada neste módulo).
export const DEFAULT_BOX_G4_LENGTH_CM = 70;
export const DEFAULT_BOX_G4_WIDTH_CM = 40;
export const DEFAULT_BOX_G4_HEIGHT_CM = 30;
export const DEFAULT_BOX_G4_PACKAGING_WEIGHT_G = 500;
// Folga por lado (cm), somada 2x a cada medida real (frente + fundo do
// espaço livre dentro da caixa) antes de comparar com G2/G3/G4.
export const DEFAULT_BOX_EXTRA_MARGIN_CM = 5;

export interface ShipmentBoxTier {
  box: ShippingBox;
  packagingWeightG: number;
}

export interface ShipmentConfig {
  box: ShippingBox;
  packagingWeightG: number;
  // Caixas extras testadas nessa ordem (a menor que servir), só quando o
  // pedido é de 1 peça com as 3 medidas reais e essa peça não cabe em `box`
  // pela regra do cubo. Ausente/vazio = comportamento idêntico ao de antes
  // desta feature (só a caixa M, só a regra do cubo).
  extraBoxes?: ShipmentBoxTier[];
  extraBoxMarginCm?: number;
}

export interface ShipmentItem {
  weightGrams: number;
  sizeCm: number;
  quantity: number;
  unitPriceBRL: number;
  // Medidas reais da peça (opcionais, feat/frete-caixa-por-peca) — só usadas
  // quando o PEDIDO TODO é essa única peça com quantidade 1 e ela não cabe
  // na caixa padrão pela regra do cubo de sempre (ver computeShipment).
  // Nunca mudam o resultado de quem já cota hoje (sizeCm/weightGrams
  // continuam a fonte de verdade para a caixa M).
  realLengthCm?: number | null;
  realWidthCm?: number | null;
  realHeightCm?: number | null;
}

export type ComputeShipmentResult =
  | { ok: true; shipment: ShippingShipment }
  | { ok: false; reason: Extract<ShippingUnavailableReason, "incomplete_product_data" | "over_limits"> };

export function getShipmentConfig(source: {
  SHIPPING_BOX_LENGTH_CM: number;
  SHIPPING_BOX_WIDTH_CM: number;
  SHIPPING_BOX_HEIGHT_CM: number;
  SHIPPING_PACKAGING_WEIGHT_G: number;
}): ShipmentConfig {
  return {
    box: {
      lengthCm: source.SHIPPING_BOX_LENGTH_CM,
      widthCm: source.SHIPPING_BOX_WIDTH_CM,
      heightCm: source.SHIPPING_BOX_HEIGHT_CM,
    },
    packagingWeightG: source.SHIPPING_PACKAGING_WEIGHT_G,
  };
}

// Caixas G2, G3 e G4 (nessa ordem, a menor que servir) a partir das
// variáveis de ambiente — ver ShipmentConfig.extraBoxes. Função separada de
// getShipmentConfig para não mudar a assinatura/retorno que
// /api/shipping/status e o "simulate" do admin já leem (ambos só iteram o
// array, então G4 aparece neles sem mudança adicional).
export function getExtraShipmentBoxes(source: {
  SHIPPING_BOX_G2_LENGTH_CM: number;
  SHIPPING_BOX_G2_WIDTH_CM: number;
  SHIPPING_BOX_G2_HEIGHT_CM: number;
  SHIPPING_BOX_G2_PACKAGING_WEIGHT_G: number;
  SHIPPING_BOX_G3_LENGTH_CM: number;
  SHIPPING_BOX_G3_WIDTH_CM: number;
  SHIPPING_BOX_G3_HEIGHT_CM: number;
  SHIPPING_BOX_G3_PACKAGING_WEIGHT_G: number;
  SHIPPING_BOX_G4_LENGTH_CM: number;
  SHIPPING_BOX_G4_WIDTH_CM: number;
  SHIPPING_BOX_G4_HEIGHT_CM: number;
  SHIPPING_BOX_G4_PACKAGING_WEIGHT_G: number;
}): ShipmentBoxTier[] {
  return [
    {
      box: {
        lengthCm: source.SHIPPING_BOX_G2_LENGTH_CM,
        widthCm: source.SHIPPING_BOX_G2_WIDTH_CM,
        heightCm: source.SHIPPING_BOX_G2_HEIGHT_CM,
      },
      packagingWeightG: source.SHIPPING_BOX_G2_PACKAGING_WEIGHT_G,
    },
    {
      box: {
        lengthCm: source.SHIPPING_BOX_G3_LENGTH_CM,
        widthCm: source.SHIPPING_BOX_G3_WIDTH_CM,
        heightCm: source.SHIPPING_BOX_G3_HEIGHT_CM,
      },
      packagingWeightG: source.SHIPPING_BOX_G3_PACKAGING_WEIGHT_G,
    },
    {
      box: {
        lengthCm: source.SHIPPING_BOX_G4_LENGTH_CM,
        widthCm: source.SHIPPING_BOX_G4_WIDTH_CM,
        heightCm: source.SHIPPING_BOX_G4_HEIGHT_CM,
      },
      packagingWeightG: source.SHIPPING_BOX_G4_PACKAGING_WEIGHT_G,
    },
  ];
}

// Regra de sempre (caixa M): nenhuma peça pode ter sizeCm maior que o menor
// lado da caixa, e a soma de sizeCm³ x quantidade não pode passar de
// BOX_FILL_FACTOR x volume da caixa (exatamente no limite ainda passa).
function fitsCubeAggregate(items: ShipmentItem[], box: ShippingBox): boolean {
  const maxItemSizeCm = Math.min(box.lengthCm, box.widthCm, box.heightCm);
  if (items.some((item) => item.sizeCm > maxItemSizeCm)) return false;

  const itemsVolumeCm3 = items.reduce((sum, item) => sum + item.sizeCm ** 3 * item.quantity, 0);
  const boxVolumeCm3 = box.lengthCm * box.widthCm * box.heightCm;
  return itemsVolumeCm3 <= boxVolumeCm3 * BOX_FILL_FACTOR + 1e-9;
}

// As 3 medidas reais, só se as 3 estiverem preenchidas e positivas — null
// quando faltar qualquer uma (cai no comportamento de sempre).
function extractRealDims(item: ShipmentItem): [number, number, number] | null {
  const { realLengthCm, realWidthCm, realHeightCm } = item;
  if (!realLengthCm || realLengthCm <= 0 || !realWidthCm || realWidthCm <= 0 || !realHeightCm || realHeightCm <= 0) {
    return null;
  }
  return [realLengthCm, realWidthCm, realHeightCm];
}

// Regra 3D com medidas reais (feat/frete-caixa-por-peca): cada lado da peça
// + 2x a folga (frente e fundo do espaço livre dentro da caixa) precisa
// caber no lado correspondente da caixa — os 3 lados de cada um comparados
// já ordenados do maior pro menor, sem rotação adicional além disso. Sem
// checagem de volume/ocupação aqui: a folga já é a margem de proteção, por
// lado real da peça.
function fits3DWithMargin(dims: [number, number, number], box: ShippingBox, marginCm: number): boolean {
  const item = [...dims].sort((a, b) => b - a).map((d) => d + 2 * marginCm);
  const boxSides = [box.lengthCm, box.widthCm, box.heightCm].sort((a, b) => b - a);
  return item[0] <= boxSides[0] && item[1] <= boxSides[1] && item[2] <= boxSides[2];
}

// Função pura: itens do pedido -> um único volume (uma caixa só, nunca
// dividimos o pedido em várias).
//  - peso/tamanho zerados -> incomplete_product_data;
//  - testa a caixa M pela regra do cubo de SEMPRE (idêntica à anterior a
//    esta feature) — se couber, usa M e PARA AQUI (resultado idêntico ao de
//    antes para quem já cota hoje, com ou sem medida real cadastrada);
//  - só se NÃO couber em M: se o pedido for de uma única peça (quantity 1)
//    com as 3 medidas reais, testa as caixas extras (G2, G3, G4, nessa
//    ordem) pela regra 3D com folga; a primeira que servir é a escolhida;
//  - qualquer outro caso que não coube em M (peça sem as 3 medidas, ou
//    pedido com mais de uma peça/quantidade) -> over_limits, sem testar
//    caixa extra — exatamente o comportamento de antes desta feature;
//  - peso: soma de peso x quantidade + embalagem da caixa ESCOLHIDA; o
//    limite de peso da transportadora é checado pelo provedor (limits.ts);
//  - seguro: soma de preço x quantidade, igual sempre.
// Reutilizável pela tabela internacional (internationalProvider.ts).
export function computeShipment(items: ShipmentItem[], config: ShipmentConfig): ComputeShipmentResult {
  if (items.some((item) => !(item.weightGrams > 0) || !(item.sizeCm > 0))) {
    return { ok: false, reason: "incomplete_product_data" };
  }

  const { box, packagingWeightG, extraBoxes = [], extraBoxMarginCm = 0 } = config;

  let chosenBox = box;
  let chosenPackagingWeightG = packagingWeightG;

  if (!fitsCubeAggregate(items, box)) {
    const singleItem = items.length === 1 ? items[0] : null;
    const realDims = singleItem && singleItem.quantity === 1 ? extractRealDims(singleItem) : null;
    const tier = realDims ? extraBoxes.find((t) => fits3DWithMargin(realDims, t.box, extraBoxMarginCm)) : undefined;

    if (!tier) {
      return { ok: false, reason: "over_limits" };
    }
    chosenBox = tier.box;
    chosenPackagingWeightG = tier.packagingWeightG;
  }

  const itemsWeightG = items.reduce((sum, item) => sum + item.weightGrams * item.quantity, 0);
  const insuranceValueBRL = items.reduce((sum, item) => sum + item.unitPriceBRL * item.quantity, 0);

  return {
    ok: true,
    shipment: {
      box: { ...chosenBox },
      weightGrams: Math.max(itemsWeightG + chosenPackagingWeightG, PACKAGE_MIN_WEIGHT_G),
      insuranceValueBRL: Math.round(insuranceValueBRL * 100) / 100,
    },
  };
}
