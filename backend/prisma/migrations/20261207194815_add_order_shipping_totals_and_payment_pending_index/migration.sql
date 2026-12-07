-- AlterTable (Order): frete/seguro congelados + total do pedido — todos
-- nullable, nenhuma coluna obrigatória, nenhum dado existente é tocado.
-- Pedidos gravados antes desta migration (e o fluxo do WhatsApp, que nunca
-- chama computeOrderTotals) continuam válidos com esses campos NULL.
ALTER TABLE "Order" ADD COLUMN     "insuranceCost" DECIMAL(10,2),
ADD COLUMN     "itemsTotal" DECIMAL(10,2),
ADD COLUMN     "shippingCost" DECIMAL(10,2),
ADD COLUMN     "shippingDeadlineDays" INTEGER,
ADD COLUMN     "shippingPostalCode" TEXT,
ADD COLUMN     "shippingQuotedAt" TIMESTAMP(3),
ADD COLUMN     "shippingService" TEXT,
ADD COLUMN     "totalAmount" DECIMAL(10,2);

-- Índice único PARCIAL em Payment: só uma cobrança com status='pending' por
-- pedido ao mesmo tempo. Diferente de um `UNIQUE (orderId)` comum (que
-- travaria o pedido para sempre no primeiro Payment, mesmo depois dele ser
-- aprovado/rejeitado/expirado) — a condição WHERE restringe a unicidade só
-- às linhas PENDENTES; uma vez que o status muda para qualquer outro valor,
-- uma nova cobrança (pending) pode ser criada normalmente para o mesmo
-- pedido (ex.: tentativa anterior rejeitada, comprador tenta de novo).
--
-- O Prisma não suporta índice único condicional no schema.prisma — por isso
-- este índice só existe aqui, em SQL bruto (mesmo padrão do índice parcial
-- de Reservation, na migration do PR 1).
--
-- Sem risco de falhar por dados existentes: a tabela Payment só existe desde
-- a migration do PR 1 (20261207173347_add_payment_reservation_order_status)
-- e nenhuma rota grava nela ainda (createPixPayment nunca foi chamado por
-- HTTP até hoje) — não há como já existirem dois Payment 'pending' para o
-- mesmo orderId em nenhum ambiente.
CREATE UNIQUE INDEX "Payment_orderId_pending_unique"
  ON "Payment" ("orderId")
  WHERE "status" = 'pending';
