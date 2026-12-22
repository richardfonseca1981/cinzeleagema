import { describe, expect, it, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import "./setup";

import { prisma } from "../src/lib/prisma";
import { cleanDatabase } from "./helpers";

// feat/order-number: `Order.orderNumber` é um Int @unique @default(autoincrement())
// — número sequencial só para EXIBIÇÃO humana (admin/WhatsApp/e-mail), nunca
// uma chave técnica (id/cuid continua sendo). Ver CONTEXT.md e o comentário
// em schema.prisma.

beforeEach(async () => {
  await cleanDatabase();
});

async function makeOrder() {
  return prisma.order.create({
    data: {
      customerName: "Maria Silva",
      customerPhone: "+55 14 99999-0000",
      items: [{ productId: "prod-1", name: "Ametista", quantity: 1, unitPrice: 300 }],
      totalEstimate: 300,
    },
  });
}

describe("Order.orderNumber — coluna e unicidade", () => {
  it("todo pedido novo nasce com orderNumber numérico, inteiro e ≥1001, sem precisar informar nada", async () => {
    const order = await makeOrder();
    expect(Number.isInteger(order.orderNumber)).toBe(true);
    // ≥1001 e nunca 0/negativo: a sequência (ver migration) reinicia em
    // 1001 num banco limpo; não é um teste de "é exatamente 1001" porque
    // outros arquivos de teste desta suíte também criam Order na MESMA
    // conexão/banco (cleanDatabase() faz DELETE, não TRUNCATE ... RESTART
    // IDENTITY — a sequência do Postgres nunca volta sozinha).
    expect(order.orderNumber).toBeGreaterThanOrEqual(1001);
  });

  it("dois pedidos criados em sequência recebem orderNumber DIFERENTES", async () => {
    const first = await makeOrder();
    const second = await makeOrder();
    expect(second.orderNumber).not.toBe(first.orderNumber);
  });

  it("unicidade é garantida pelo banco, não só pela aplicação: inserir o mesmo orderNumber à força viola a constraint", async () => {
    const order = await makeOrder();

    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO "Order" (id, "orderNumber", "customerName", "customerPhone", items, "totalEstimate") ` +
          `VALUES ('test-duplicate-order-number', $1, 'Outro Cliente', '+55 14 90000-0000', '[]'::jsonb, 0)`,
        order.orderNumber
      )
    ).rejects.toThrow();
  });
});

describe("Migration desta coluna — sequência reiniciada em 1001", () => {
  it("o SQL da migration add_order_order_number reinicia a sequência em 1001 (pin contra edição acidental)", () => {
    const migrationsDir = path.resolve(__dirname, "../prisma/migrations");
    const dir = fs.readdirSync(migrationsDir).find((name) => name.endsWith("_add_order_order_number"));
    expect(dir, "pasta da migration add_order_order_number não encontrada").toBeTruthy();

    const sql = fs.readFileSync(path.join(migrationsDir, dir as string, "migration.sql"), "utf8");
    expect(sql).toContain('ADD COLUMN     "orderNumber" SERIAL NOT NULL');
    expect(sql).toContain('CREATE UNIQUE INDEX "Order_orderNumber_key" ON "Order"("orderNumber")');
    // A decisão do dono (começar em 1001, sem backfill) é SÓ esta linha —
    // sem ela, a coluna existiria mas a sequência ficaria no padrão do
    // Postgres (1).
    expect(sql).toContain('ALTER SEQUENCE "Order_orderNumber_seq" RESTART WITH 1001;');
  });
});
