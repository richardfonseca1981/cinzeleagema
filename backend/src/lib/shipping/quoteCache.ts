import type { ShippingQuoteResult } from "./types";

// Validade da cotação. O frontend usa o MESMO valor e o MESMO nome
// (QUOTE_CACHE_TTL_MS em frontend/src/lib/shipping/storage.ts): uma cotação
// só vale como frete definitivo por 10 minutos.
export const QUOTE_CACHE_TTL_MS = 10 * 60 * 1000;

interface CacheEntry {
  result: ShippingQuoteResult;
  expiresAt: number;
}

const store = new Map<string, CacheEntry>();

// Chave = país + CEP + itens e quantidades (ordem estável, para que o mesmo
// carrinho em ordens diferentes ainda bata no cache).
//
// Verificado em feat/frete-caixa-por-peca: a caixa escolhida (M/G2/G3) é
// função pura de productId+quantity (via sizeCm/realLengthCm/WidthCm/
// HeightCm, lidos do banco em quoteService.ts) e das variáveis de ambiente
// de caixa/folga — os MESMOS insumos que já definem esta chave. Duas
// cotações com a mesma chave sempre escolheriam a mesma caixa; não há
// necessidade de incluir a caixa na chave. (Se o admin editar as medidas da
// peça ou a configuração de caixa mudar, uma cotação já em cache por até 10
// min pode ficar com a caixa antiga — mesmo risco que já existia hoje para
// peso/preço/sizeCm, não uma lacuna nova desta feature.)
export function buildQuoteCacheKey(
  country: string,
  postalCode: string,
  items: { productId: string; quantity: number }[]
): string {
  const normalizedItems = items
    .map((item) => `${item.productId}:${item.quantity}`)
    .sort()
    .join("|");
  return `${country}|${postalCode}|${normalizedItems}`;
}

export function getCachedQuote(key: string): ShippingQuoteResult | null {
  const entry = store.get(key);
  if (!entry) return null;

  if (Date.now() > entry.expiresAt) {
    store.delete(key);
    return null;
  }

  return entry.result;
}

export function setCachedQuote(key: string, result: ShippingQuoteResult): void {
  store.set(key, { result, expiresAt: Date.now() + QUOTE_CACHE_TTL_MS });
}

// Zonas/tarifas internacionais mudaram no admin: descarta as cotações
// internacionais em cache (as do Brasil não dependem da tabela).
export function clearInternationalQuoteCache(): void {
  for (const [key, entry] of store) {
    if (entry.result.mode === "international") store.delete(key);
  }
}

// Exposto só para os testes resetarem o estado do módulo entre casos.
export function __resetShippingQuoteCacheForTests(): void {
  store.clear();
}
