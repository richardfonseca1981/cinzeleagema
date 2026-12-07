-- CreateEnum
CREATE TYPE "OrderStatus" AS ENUM ('criado', 'aguardando_pagamento', 'pago', 'enviado', 'entregue', 'expirado', 'cancelado', 'reembolsado');

-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('PIX');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('pending', 'approved', 'rejected', 'expired', 'refunded', 'cancelled');

-- CreateEnum
CREATE TYPE "ReservationStatus" AS ENUM ('ACTIVE', 'CONSUMED', 'RELEASED', 'EXPIRED');

-- AlterTable (Order): campos novos, todos nullable (exceto country, com
-- default), para o checkout de pagamento futuro — nenhuma rota usa ainda.
ALTER TABLE "Order" ADD COLUMN     "addressNumber" TEXT,
ADD COLUMN     "city" TEXT,
ADD COLUMN     "complement" TEXT,
ADD COLUMN     "country" TEXT NOT NULL DEFAULT 'BR',
ADD COLUMN     "document" TEXT,
ADD COLUMN     "email" TEXT,
ADD COLUMN     "neighborhood" TEXT,
ADD COLUMN     "postalCode" TEXT,
ADD COLUMN     "state" TEXT,
ADD COLUMN     "street" TEXT;

-- AlterTable (Order.status): troca de texto livre para o enum OrderStatus
-- SEM apagar dado nenhum. O único valor gravado em produção até hoje é
-- "iniciado" (default antigo, nunca mudado por nenhuma rota — ver
-- order.routes.ts e CONTEXT.md "Registro de pedidos"); ele é remapeado
-- explicitamente para "criado" (mesmo significado: pedido chegou no
-- backend, sem pagamento ainda). Qualquer outro valor que por acaso exista
-- (nunca deveria) tenta um cast direto para o enum — se não existir lá, a
-- migration FALHA ALTO em vez de apagar/mascarar silenciosamente o dado
-- (diferente de um DROP COLUMN + ADD COLUMN com default, que destruiria
-- qualquer valor histórico sem avisar).
ALTER TABLE "Order" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "Order" ALTER COLUMN "status" TYPE "OrderStatus" USING (
  CASE "status"
    WHEN 'iniciado' THEN 'criado'
    ELSE "status"
  END::"OrderStatus"
);
ALTER TABLE "Order" ALTER COLUMN "status" SET DEFAULT 'criado';

-- CreateTable
CREATE TABLE "Payment" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "providerPaymentId" TEXT,
    "method" "PaymentMethod" NOT NULL DEFAULT 'PIX',
    "status" "PaymentStatus" NOT NULL DEFAULT 'pending',
    "amount" DECIMAL(10,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'BRL',
    "pixCopyPaste" TEXT,
    "pixQrCode" TEXT,
    "expiresAt" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Payment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Reservation" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "status" "ReservationStatus" NOT NULL DEFAULT 'ACTIVE',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Reservation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Payment_orderId_idx" ON "Payment"("orderId");

-- CreateIndex
CREATE INDEX "Payment_status_idx" ON "Payment"("status");

-- CreateIndex
CREATE UNIQUE INDEX "Payment_provider_providerPaymentId_key" ON "Payment"("provider", "providerPaymentId");

-- CreateIndex
CREATE INDEX "Reservation_productId_idx" ON "Reservation"("productId");

-- CreateIndex
CREATE INDEX "Reservation_orderId_idx" ON "Reservation"("orderId");

-- CreateIndex
CREATE INDEX "Reservation_expiresAt_idx" ON "Reservation"("expiresAt");

-- Índice único PARCIAL (o Prisma não suporta índice único condicional no
-- schema.prisma — por isso não existe `@@unique` equivalente em
-- schema.prisma para isto, só este SQL bruto na migration): garante que só
-- pode existir UMA reserva com status='ACTIVE' por peça (productId) ao
-- mesmo tempo, sem impedir o histórico de reservas RELEASED/EXPIRED/
-- CONSUMED antigas da mesma peça (elas não entram no índice, porque a
-- condição WHERE só inclui linhas ACTIVE). É a trava real de concorrência
-- contra duas pessoas reservando a mesma peça única ao mesmo tempo — ver
-- model Reservation em schema.prisma e CONTEXT.md "Pagamento – modelo".
CREATE UNIQUE INDEX "Reservation_productId_active_unique"
  ON "Reservation" ("productId")
  WHERE "status" = 'ACTIVE';

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Reservation" ADD CONSTRAINT "Reservation_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Reservation" ADD CONSTRAINT "Reservation_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE ON UPDATE CASCADE;
