import { Router } from "express";
import { asyncHandler } from "../utils/asyncHandler";
import { requirePaymentsEnabled } from "../middleware/requirePaymentsEnabled";
import { createIpRateLimiter } from "../middleware/rateLimit";
import { checkoutSchema } from "../schemas/checkout.schema";
import { createCheckout } from "../lib/payment/checkoutService";
import { prisma } from "../lib/prisma";
import { CheckoutPieceUnavailableError, PixDeadlineTooSoonError, ShippingQuoteUnavailableError } from "../lib/payment/errors";

export const checkoutRouter = Router();

// POST /api/checkout bate no provedor de frete (via computeOrderTotals) e
// grava no banco a cada chamada — mesmo motivo/mesmo padrão do limite de
// POST /api/shipping/quote (createIpRateLimiter, rateLimit.ts).
const CHECKOUT_RATE_LIMIT_WINDOW_MS = 60_000;
const CHECKOUT_RATE_LIMIT_MAX_REQUESTS = 10;
const checkoutRateLimiter = createIpRateLimiter({
  windowMs: CHECKOUT_RATE_LIMIT_WINDOW_MS,
  max: CHECKOUT_RATE_LIMIT_MAX_REQUESTS,
});

// Exposto só para os testes resetarem o estado do limitador entre casos
// (mesmo padrão de shipping.routes.ts).
export function __resetCheckoutRateLimitForTests(): void {
  checkoutRateLimiter.__resetForTests();
}

// GET /:orderId/status é só leitura (sem chamada externa nem escrita), mas
// ainda merece um limite por IP — sem um, nada impede um polling malicioso
// ou um bug no cliente de martelar o endpoint. O polling normal do
// CheckoutPix.tsx é a cada 4s (DEFAULT_POLL_INTERVAL_MS) = ~15 req/min por
// sessão ativa; 120/60s dá margem de 8x sobre isso — cobre várias pessoas
// comprando ao mesmo tempo atrás do mesmo IP (NAT de empresa/residência
// compartilhada) sem aproximar do custo de um abuso de verdade.
const STATUS_RATE_LIMIT_WINDOW_MS = 60_000;
const STATUS_RATE_LIMIT_MAX_REQUESTS = 120;
const statusRateLimiter = createIpRateLimiter({
  windowMs: STATUS_RATE_LIMIT_WINDOW_MS,
  max: STATUS_RATE_LIMIT_MAX_REQUESTS,
});

export function __resetStatusRateLimitForTests(): void {
  statusRateLimiter.__resetForTests();
}

checkoutRouter.post(
  "/",
  requirePaymentsEnabled,
  checkoutRateLimiter,
  asyncHandler(async (req, res) => {
    const data = checkoutSchema.parse(req.body);

    try {
      const result = await createCheckout(data);
      res.json({
        orderId: result.publicToken,
        totalAmount: result.totalAmount,
        summary: {
          itemsTotal: result.itemsTotal,
          shippingCost: result.shippingCost,
          insuranceCost: result.insuranceCost,
        },
        pixCopyPaste: result.pixCopyPaste,
        pixQrCode: result.pixQrCode,
        expiresAt: result.expiresAt,
      });
    } catch (err) {
      if (err instanceof CheckoutPieceUnavailableError) {
        return res.status(409).json({ error: "peca_indisponivel", productId: err.productId });
      }
      if (err instanceof ShippingQuoteUnavailableError) {
        return res.status(422).json({ error: "frete_indisponivel" });
      }
      if (err instanceof PixDeadlineTooSoonError) {
        return res.status(409).json({ error: "pix_prazo_insuficiente" });
      }
      throw err;
    }
  })
);

// GET /api/checkout/:orderId/status — polling do frontend enquanto o Pix
// não é confirmado. ":orderId" aqui é, na prática, o Order.publicToken (ver
// checkoutService.ts) — nunca o id interno do Order (cuid): evita
// enumeração (o token é aleatório de 256 bits, não previsível como o cuid,
// que embute timestamp+contador). Resposta minimalista de propósito: SEM
// nome/telefone/e-mail/endereço, só os 3 campos que o frontend precisa para
// decidir o que mostrar.
checkoutRouter.get(
  "/:orderId/status",
  requirePaymentsEnabled,
  statusRateLimiter,
  asyncHandler(async (req, res) => {
    const order = await prisma.order.findUnique({
      where: { publicToken: req.params.orderId },
      select: {
        status: true,
        payments: { orderBy: { createdAt: "desc" }, take: 1, select: { status: true, expiresAt: true } },
      },
    });

    // Mesmo 404 genérico para "token não existe" e "token em formato
    // estranho" — nunca diferencia (evita virar um oráculo de enumeração).
    if (!order) {
      return res.status(404).json({ error: "pedido_nao_encontrado" });
    }

    const payment = order.payments[0] ?? null;
    res.json({
      orderStatus: order.status,
      paymentStatus: payment?.status ?? null,
      expiresAt: payment?.expiresAt ?? null,
    });
  })
);
