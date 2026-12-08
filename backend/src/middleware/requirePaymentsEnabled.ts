import { NextFunction, Request, Response } from "express";
import { isPaymentsEnabled } from "../lib/payment/providerFactory";

// Gate das 3 rotas novas de pagamento (feat/pagamento-checkout-api):
// POST /api/checkout, GET /api/checkout/:orderId/status e
// POST /api/payments/webhook. Quando PAYMENTS_ENABLED não é "true"
// (padrão), responde 404 ANTES de qualquer acesso ao banco — por isso é
// sempre o PRIMEIRO middleware de cada rota, antes de qualquer leitura/
// escrita no Prisma.
export function requirePaymentsEnabled(_req: Request, res: Response, next: NextFunction): void {
  if (!isPaymentsEnabled()) {
    res.status(404).json({ error: "checkout_indisponivel" });
    return;
  }
  next();
}
