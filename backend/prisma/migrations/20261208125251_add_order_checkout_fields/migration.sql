-- AlterTable (Order): 3 colunas NULLÁVEIS, nenhum DROP, nenhuma linha
-- existente é tocada — feat/pagamento-checkout-api.
--
-- publicToken: token público de acesso ao pedido (GET /api/checkout/:orderId/
-- status), gerado só por POST /api/checkout (32 bytes aleatórios em hex).
-- Null para qualquer pedido do WhatsApp (POST /api/orders) e para pedidos
-- gravados antes desta migration — nenhum deles usa a rota de status.
--
-- requiresManualReview/manualReviewReason: sinalização de atenção manual
-- para o caso "approved-after-expiry" (ver lib/payment/paymentService.ts,
-- applyPaymentEvent) — NUNCA um novo valor do enum OrderStatus.
ALTER TABLE "Order" ADD COLUMN     "manualReviewReason" TEXT,
ADD COLUMN     "publicToken" TEXT,
ADD COLUMN     "requiresManualReview" BOOLEAN DEFAULT false;

-- CreateIndex
-- Único, mas NULL não conflita com NULL (Postgres trata NULL como distinto
-- em unique constraints) — igual ao índice de Payment.providerPaymentId já
-- usado no projeto (ver migration do PR 1).
CREATE UNIQUE INDEX "Order_publicToken_key" ON "Order"("publicToken");
