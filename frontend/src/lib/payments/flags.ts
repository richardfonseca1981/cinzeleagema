// Flag do checkout com pagamento (Pix) — feat/pagamento-checkout-frontend.
// Padrão desligada: sem a variável definida (produção hoje), o site fica
// IDÊNTICO ao atual — nenhuma rota/tela/botão novo aparece. Mesmo padrão de
// VITE_GA_MEASUREMENT_ID (lib/analytics.ts): só liga com o valor exato
// "true", nunca um "truthy" qualquer.
export function isPaymentsEnabled(): boolean {
  return import.meta.env.VITE_PAYMENTS_ENABLED === "true";
}
