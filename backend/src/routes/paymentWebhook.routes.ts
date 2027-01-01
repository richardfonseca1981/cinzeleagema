import express, { Router } from "express";
import { asyncHandler } from "../utils/asyncHandler";
import { requirePaymentsEnabled } from "../middleware/requirePaymentsEnabled";
import { createIpRateLimiter } from "../middleware/rateLimit";
import { getPaymentProvider } from "../lib/payment/providerFactory";
import { applyPaymentEvent } from "../lib/payment/paymentService";
import { notifyManualReviewInBackground, notifyPaymentApprovedInBackground } from "../lib/payment/paymentNotification";
import { InvalidWebhookSignatureError, MalformedWebhookError, PaymentNotFoundError } from "../lib/payment/errors";
import type { NormalizedWebhookEvent } from "../lib/payment/types";

export const paymentWebhookRouter = Router();

// Limite generoso por IP: o provedor real (Mercado Pago) entrega webhooks de
// um pool de IPs próprios, não de um único endereço fixo, e pode reentregar
// rapidamente em caso de timeout/erro do nosso lado — um limite apertado
// aqui arriscaria descartar eventos legítimos. Roda DEPOIS de
// requirePaymentsEnabled (não gasta nada com a flag desligada) e ANTES de
// qualquer parse de corpo/validação de assinatura — rejeita abuso vindo de
// UM IP o mais barato possível, antes de qualquer trabalho de CPU/IO.
const WEBHOOK_RATE_LIMIT_WINDOW_MS = 60_000;
const WEBHOOK_RATE_LIMIT_MAX_REQUESTS = 120;
const webhookRateLimiter = createIpRateLimiter({
  windowMs: WEBHOOK_RATE_LIMIT_WINDOW_MS,
  max: WEBHOOK_RATE_LIMIT_MAX_REQUESTS,
});

export function __resetWebhookRateLimitForTests(): void {
  webhookRateLimiter.__resetForTests();
}

// A assinatura do webhook é calculada sobre os BYTES exatos que o provedor
// mandou (ver provider.parseWebhook, lib/payment/types.ts) — por isso
// express.raw() aqui, nunca express.json(). Este middleware só existe
// NESTA rota; app.ts monta este router ANTES do express.json() global, para
// o corpo nunca passar por um parser que o reserializaria.
const rawBodyParser = express.raw({ type: "*/*", limit: "1mb" });

// headers do Express podem ter valor string | string[] | undefined — o
// contrato do provedor (parseWebhook) espera Record<string, string>; quando
// um header vem duplicado, usa só o primeiro valor (mesmo critério que a
// maioria dos provedores de pagamento documenta para assinatura).
function normalizeHeaders(raw: Record<string, string | string[] | undefined>): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "string") headers[key] = value;
    else if (Array.isArray(value) && value.length > 0) headers[key] = value[0];
  }
  return headers;
}

paymentWebhookRouter.post(
  "/",
  requirePaymentsEnabled,
  webhookRateLimiter,
  rawBodyParser,
  asyncHandler(async (req, res) => {
    const provider = getPaymentProvider();
    const rawBody: Buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from("");

    let event: NormalizedWebhookEvent;
    try {
      event = await provider.parseWebhook(normalizeHeaders(req.headers), rawBody);
    } catch (err) {
      if (err instanceof InvalidWebhookSignatureError) {
        return res.status(401).json({ error: "assinatura_invalida" });
      }
      if (err instanceof MalformedWebhookError) {
        return res.status(400).json({ error: "corpo_invalido" });
      }
      // Erro inesperado (não assinatura/corpo) — nunca devolve 200 para algo
      // que pode ser transitório; o provedor deve reenviar.
      throw err;
    }

    try {
      const result = await applyPaymentEvent(event);
      // Depois do commit da transação (applyPaymentEvent já retornou) —
      // fire-and-forget, nunca espera o e-mail antes de responder 200 ao
      // provedor (ver lib/payment/paymentNotification.ts).
      if (result.notification?.type === "approved") {
        notifyPaymentApprovedInBackground(result.notification.order, result.payment);
      } else if (result.notification?.type === "manual_review") {
        notifyManualReviewInBackground(result.notification.order, result.payment);
      }
    } catch (err) {
      if (err instanceof PaymentNotFoundError) {
        // Pagamento desconhecido aqui (ex.: evento de outro ambiente/
        // sandbox do provedor) — nunca trava o provedor nisso: loga e
        // responde 200 (sem dado pessoal, só o par provider/providerPaymentId,
        // que já são identificadores técnicos, não dados do comprador).
        console.warn(`[payment-webhook] evento ignorado, payment não encontrado: provider=${event.provider} providerPaymentId=${event.providerPaymentId}`);
        return res.status(200).json({ ok: true, ignored: true });
      }
      // Erro inesperado/transitório (ex.: banco fora do ar) — 500 para o
      // provedor reintentar; NUNCA 200 aqui (perderia o evento de vez).
      throw err;
    }

    res.status(200).json({ ok: true });
  })
);
