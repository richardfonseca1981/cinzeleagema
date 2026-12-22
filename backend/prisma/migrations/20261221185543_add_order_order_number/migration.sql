-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "orderNumber" SERIAL NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "Order_orderNumber_key" ON "Order"("orderNumber");

-- feat/order-number: a coluna acima já nasce com a sequência do Postgres
-- (SERIAL), que por padrão começa em 1. Decisão do dono: a numeração visível
-- ao público (admin/WhatsApp/e-mail, ver comentário em schema.prisma) deve
-- começar em 1001, não em 1 — reinicia a sequência SÓ para o PRÓXIMO INSERT
-- em diante. SEM backfill de propósito: a tabela "Order" está vazia no
-- momento deste PR, então não há pedido antigo para renumerar; se algum
-- ambiente já tiver linhas quando esta migration rodar, elas já teriam
-- recebido 1, 2, 3... da própria SERIAL acima (ordem física da tabela, não
-- necessariamente a ordem de "createdAt") ANTES deste RESTART — isso é uma
-- limitação aceita, não um bug: só o próximo pedido criado depois desta
-- migration garantidamente começa em 1001.
ALTER SEQUENCE "Order_orderNumber_seq" RESTART WITH 1001;
