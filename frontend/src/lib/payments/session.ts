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

export function savePixSession(result: CheckoutResult): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(result));
  } catch {
    // sessionStorage indisponível (modo privado etc.) — F5 não recupera a
    // tela, mas o fluxo principal (criar o pedido, mostrar o Pix na hora)
    // continua funcionando.
  }
}

// Só devolve se o token bater com o pedido atual — evita mostrar o Pix de
// um pedido ANTERIOR (ex.: usuário voltou e criou um novo checkout) com o
// token da URL de um pedido diferente.
export function loadPixSession(orderId: string): CheckoutResult | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CheckoutResult;
    return parsed.orderId === orderId ? parsed : null;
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
