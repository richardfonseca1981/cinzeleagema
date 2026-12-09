// Valores do checkout de pagamento vêm sempre em BRL (Pix é só nacional,
// ver backend CONTEXT.md "Brasil apenas") — diferente de lib/shipping/money.ts,
// NUNCA convertido para dólar, mesmo com o site em inglês: o valor cobrado de
// verdade é sempre em reais.
export function formatBRL(value: string | number): string {
  return Number(value).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

// mm:ss até expiresAt — nunca negativo (fica em 00:00 até o próximo poll
// confirmar o estado real no servidor).
export function formatCountdown(msRemaining: number): string {
  const totalSeconds = Math.max(0, Math.floor(msRemaining / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}
