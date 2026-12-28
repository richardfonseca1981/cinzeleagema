import type { CheckoutResult } from "./types";

// Sobrevivência a F5 na tela do Pix (feat/pagamento-checkout-frontend).
//
// GET /api/checkout/:orderId/status NUNCA devolve pixCopyPaste/pixQrCode/
// totalAmount (resposta minimalista do backend, ver CONTEXT.md) — só o
// resultado de POST /api/checkout (uma única vez, na criação) tem esses
// campos. Por isso, além do token (orderId), guardamos aqui o restante do
// resultado do checkout — NUNCA dado pessoal (nome/telefone/e-mail/CPF/
// endereço não fazem parte de CheckoutResult, só valores do pedido/Pix).
// sessionStorage (não localStorage): some ao fechar a aba, nunca persiste
// entre sessões — suficiente para sobreviver a um F5 na mesma aba.
const STORAGE_KEY = "cinzeleagema_pix_session";

// Snapshot do carrinho no momento do checkout (feat/pix-prontidao-aviso-
// analytics) — só o necessário para o evento GA4 "purchase" na aprovação
// (ver pages/CheckoutPix.tsx): id/sku/nome da peça, NUNCA dado pessoal do
// comprador (CheckoutResult também não tem). Não vem do backend (POST /api/
// checkout não devolve itens) — por isso é capturado aqui, do carrinho, ANTES
// do `clear()` em CheckoutPayment.tsx.
export interface PixSessionItem {
  productId: string;
  sku: string | null;
  name: string | null;
}

export type PixSessionData = CheckoutResult & { items: PixSessionItem[] };

export function savePixSession(result: CheckoutResult, items: PixSessionItem[] = []): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ ...result, items }));
  } catch {
    // sessionStorage indisponível (modo privado etc.) — F5 não recupera a
    // tela, mas o fluxo principal (criar o pedido, mostrar o Pix na hora)
    // continua funcionando.
  }
}

// Só devolve se o token bater com o pedido atual — evita mostrar o Pix de
// um pedido ANTERIOR (ex.: usuário voltou e criou um novo checkout) com o
// token da URL de um pedido diferente. `items ?? []` cobre uma sessão salva
// ANTES desta mudança (sem o campo) — nunca quebra por isso.
export function loadPixSession(orderId: string): PixSessionData | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PixSessionData>;
    if (parsed.orderId !== orderId) return null;
    return { ...parsed, items: parsed.items ?? [] } as PixSessionData;
  } catch {
    return null;
  }
}

export function clearPixSession(): void {
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // ok ignorar — mesmo motivo do save acima
  }
}

// Trava do evento GA4 "purchase" (feat/pix-prontidao-aviso-analytics) — UMA
// vez por pedido, mesmo recarregando a página de confirmação várias vezes.
// Chave própria (não reaproveita STORAGE_KEY): clearPixSession() já roda
// quando o pedido chega num status terminal (ver CheckoutPix.tsx poll), e a
// trava de "já rastreei" precisa sobreviver a isso.
const PURCHASE_TRACKED_KEY_PREFIX = "cinzeleagema_purchase_tracked_";

export function wasPurchaseTracked(orderId: string): boolean {
  try {
    return sessionStorage.getItem(PURCHASE_TRACKED_KEY_PREFIX + orderId) === "1";
  } catch {
    return false;
  }
}

export function markPurchaseTracked(orderId: string): void {
  try {
    sessionStorage.setItem(PURCHASE_TRACKED_KEY_PREFIX + orderId, "1");
  } catch {
    // sessionStorage indisponível — pior caso o evento pode disparar de novo
    // num F5, mas nunca quebra a tela (mesmo critério do resto deste arquivo).
  }
}
