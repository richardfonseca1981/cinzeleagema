import { env } from "../env";
import { getExtraShipmentBoxes, getShipmentConfig, type ShipmentConfig } from "./shipment";

// Config completa (caixa M + caixas extras G2/G3/G4, feat/frete-caixa-por-peca
// / feat/frete-caixa-g4) a partir do env — usada por quoteService.ts (cotação
// nacional e internacional, computeShipment é a mesma função pura nos dois)
// e pelo feed do Google (feat/feed-shipping-label, ver lib/feed/googleFeed.ts),
// pra decidir o shipping_label de cada peça com a MESMA config de verdade.
// Módulo próprio (em vez de só uma função dentro de quoteService.ts) pra
// quem só precisa da config não importar o resto de quoteService.ts
// (provider da Melhor Envio, cache, ViaCEP etc.).
export function fullShipmentConfig(): ShipmentConfig {
  return {
    ...getShipmentConfig(env),
    extraBoxes: getExtraShipmentBoxes(env),
    extraBoxMarginCm: env.SHIPPING_BOX_EXTRA_MARGIN_CM,
  };
}
