import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import "./setup";

// Mocka só o envio de e-mail (sem servidor SMTP de verdade nos testes) — a
// gravação no banco e a validação do payload rodam de verdade.
vi.mock("../src/lib/email", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/email")>();
  return { ...actual, sendEmail: vi.fn() };
});

import { createApp } from "../src/app";
import { env } from "../src/lib/env";
import { prisma } from "../src/lib/prisma";
import { sendEmail } from "../src/lib/email";
import { cleanDatabase } from "./helpers";

const mockedSendEmail = vi.mocked(sendEmail);
const app = createApp();

const validPayload = {
  customerName: "Maria Silva",
  customerPhone: "+55 14 99999-0000",
  items: [{ productId: "prod-1", name: "Ametista Uruguaia 5ct", quantity: 1, unitPrice: 620 }],
  totalEstimate: 620,
};

beforeEach(async () => {
  await cleanDatabase();
  mockedSendEmail.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Order routes", () => {
  it("grava o pedido no banco e responde delivered=false com o orderId e o orderNumber (feat/order-number PR 2)", async () => {
    const res = await request(app).post("/api/orders").send(validPayload);

    expect(res.status).toBe(200);
    expect(res.body.delivered).toBe(false);
    expect(typeof res.body.orderId).toBe("string");
    expect(typeof res.body.orderNumber).toBe("number");
    expect(Number.isInteger(res.body.orderNumber)).toBe(true);

    const saved = await prisma.order.findUnique({ where: { id: res.body.orderId } });
    expect(saved).not.toBeNull();
    expect(saved?.orderNumber).toBe(res.body.orderNumber);
    expect(saved?.customerName).toBe(validPayload.customerName);
    expect(saved?.customerPhone).toBe(validPayload.customerPhone);
    expect(saved?.items).toEqual(validPayload.items);
    expect(Number(saved?.totalEstimate)).toBe(validPayload.totalEstimate);
    expect(saved?.channel).toBe("whatsapp");
    // "criado" (antigo "iniciado", texto livre) — feat/pagamento-modelo trocou
    // Order.status para o enum OrderStatus; mesmo significado, nomenclatura
    // nova. Fluxo do WhatsApp continua idêntico (nenhuma rota grava outro valor).
    expect(saved?.status).toBe("criado");
    expect(saved?.shippingInsurance).toBeNull();
  });

  it("rejects an invalid payload (não grava nada)", async () => {
    const res = await request(app)
      .post("/api/orders")
      .send({ customerName: "", customerPhone: "", items: [], totalEstimate: -1 });

    expect(res.status).toBe(400);
    expect(await prisma.order.count()).toBe(0);
  });

  it("falha ao gravar no banco: ainda responde delivered=false, sem orderId (nunca bloqueia o cliente)", async () => {
    // Troca manual (sem vi.spyOn): o delegate do Prisma Client não sobrevive
    // bem a mockRestore/restoreAllMocks (quebra "create" nos testes seguintes
    // com "is not a function") — reatribuição direta + restauração no finally
    // evita o problema.
    const originalCreate = prisma.order.create;
    prisma.order.create = vi.fn().mockRejectedValueOnce(new Error("conexão caiu")) as typeof prisma.order.create;
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      const res = await request(app).post("/api/orders").send(validPayload);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ delivered: false, orderId: null, orderNumber: null });
      expect(consoleErrorSpy).toHaveBeenCalled();
      // Nenhum argumento do log pode conter nome/telefone do cliente (LGPD).
      for (const call of consoleErrorSpy.mock.calls) {
        expect(JSON.stringify(call)).not.toContain(validPayload.customerName);
        expect(JSON.stringify(call)).not.toContain(validPayload.customerPhone);
      }
    } finally {
      prisma.order.create = originalCreate;
    }
  });

  describe("peça vendida/indisponível (fix/peca-vendida-apos-pagamento)", () => {
    async function makeProduct(overrides: Partial<{ active: boolean; trackStock: boolean; stockQty: number | null }> = {}) {
      return prisma.product.create({
        data: {
          name: "Peça de teste",
          slug: `peca-teste-${Math.random().toString(36).slice(2)}`,
          price: 500,
          weightGrams: 100,
          sizeCm: 5,
          active: overrides.active ?? true,
          trackStock: overrides.trackStock ?? false,
          stockQty: overrides.stockQty,
        },
      });
    }

    it("peça já vendida (active:false, ex.: Pix aprovado antes) — reproduz o bug: WhatsApp também recusava vender de novo. Agora 409 peca_vendida, nada gravado", async () => {
      const product = await makeProduct({ active: false });

      const res = await request(app)
        .post("/api/orders")
        .send({ ...validPayload, items: [{ ...validPayload.items[0], productId: product.id }] });

      expect(res.status).toBe(409);
      expect(res.body).toEqual({ error: "peca_vendida" });
      expect(await prisma.order.count()).toBe(0);
    });

    it("estoque zerado (trackStock=true, stockQty=0): mesma recusa, mesma mensagem (reaproveita isAvailableForReservation)", async () => {
      const product = await makeProduct({ trackStock: true, stockQty: 0 });

      const res = await request(app)
        .post("/api/orders")
        .send({ ...validPayload, items: [{ ...validPayload.items[0], productId: product.id }] });

      expect(res.status).toBe(409);
      expect(res.body).toEqual({ error: "peca_vendida" });
    });

    it("peça ativa e disponível: cria o pedido normalmente (nada muda para o caso comum)", async () => {
      const product = await makeProduct();

      const res = await request(app)
        .post("/api/orders")
        .send({ ...validPayload, items: [{ ...validPayload.items[0], productId: product.id }] });

      expect(res.status).toBe(200);
      expect(typeof res.body.orderId).toBe("string");
    });

    it("productId que não existe no banco: NÃO bloqueia (nunca bloqueou — contrato antigo preservado, só a disponibilidade de peça EXISTENTE é checada)", async () => {
      const res = await request(app).post("/api/orders").send(validPayload); // validPayload usa um productId fictício

      expect(res.status).toBe(200);
    });
  });

  describe("shippingInsurance (feat/seguro-opcional)", () => {
    it("aceita o payload sem shippingInsurance (campo opcional, contrato antigo preservado)", async () => {
      const res = await request(app).post("/api/orders").send(validPayload);
      expect(res.status).toBe(200);
    });

    it("aceita e grava shippingInsurance null (seguro não opcional nesta cotação/frete internacional)", async () => {
      const res = await request(app)
        .post("/api/orders")
        .send({ ...validPayload, shippingInsurance: null });

      expect(res.status).toBe(200);
      const saved = await prisma.order.findUnique({ where: { id: res.body.orderId } });
      expect(saved?.shippingInsurance).toBeNull();
    });

    it("aceita e grava shippingInsurance preenchido", async () => {
      const res = await request(app)
        .post("/api/orders")
        .send({ ...validPayload, shippingInsurance: { included: false, valueBRL: 2500 } });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ delivered: false, orderId: res.body.orderId, orderNumber: res.body.orderNumber });

      const saved = await prisma.order.findUnique({ where: { id: res.body.orderId } });
      expect(saved?.shippingInsurance).toEqual({ included: false, valueBRL: 2500 });
    });

    it("rejeita shippingInsurance malformado", async () => {
      const res = await request(app)
        .post("/api/orders")
        .send({ ...validPayload, shippingInsurance: { included: "sim", valueBRL: 2500 } });
      expect(res.status).toBe(400);
    });
  });

  describe("itemsTotal (sempre calculado no servidor, fix/pedido-whatsapp-frete-snapshot)", () => {
    it("grava itemsTotal a partir de quantidade × unitPrice dos itens, mesmo sem shippingQuote", async () => {
      const res = await request(app)
        .post("/api/orders")
        .send({
          ...validPayload,
          items: [
            { productId: "prod-1", name: "Ametista", quantity: 2, unitPrice: 100 },
            { productId: "prod-2", name: "Citrino", quantity: 1, unitPrice: 50 },
          ],
        });

      expect(res.status).toBe(200);
      const saved = await prisma.order.findUnique({ where: { id: res.body.orderId } });
      expect(Number(saved?.itemsTotal)).toBe(250);
    });
  });

  describe("shippingQuote — snapshot do frete do carrinho (fix/pedido-whatsapp-frete-snapshot)", () => {
    const validQuote = {
      postalCode: "17500000",
      service: "PAC",
      deliveryDays: 8,
      shippingCost: 18,
      insuranceCost: 7,
      declaredValueBRL: 620,
    };

    it("aceita o payload sem shippingQuote (contrato antigo preservado): campos de frete continuam null", async () => {
      const res = await request(app).post("/api/orders").send(validPayload);

      expect(res.status).toBe(200);
      const saved = await prisma.order.findUnique({ where: { id: res.body.orderId } });
      expect(saved?.shippingCost).toBeNull();
      expect(saved?.insuranceCost).toBeNull();
      expect(saved?.shippingService).toBeNull();
      expect(saved?.shippingDeadlineDays).toBeNull();
      expect(saved?.shippingPostalCode).toBeNull();
      expect(saved?.shippingQuotedAt).toBeNull();
    });

    it("aceita e grava shippingQuote null (carrinho sem frete definitivo nacional — a combinar/internacional)", async () => {
      const res = await request(app)
        .post("/api/orders")
        .send({ ...validPayload, shippingQuote: null });

      expect(res.status).toBe(200);
      const saved = await prisma.order.findUnique({ where: { id: res.body.orderId } });
      expect(saved?.shippingCost).toBeNull();
    });

    it("aceita e grava shippingQuote completo", async () => {
      const res = await request(app)
        .post("/api/orders")
        .send({ ...validPayload, shippingQuote: validQuote });

      expect(res.status).toBe(200);
      const saved = await prisma.order.findUnique({ where: { id: res.body.orderId } });
      expect(Number(saved?.shippingCost)).toBe(18);
      expect(Number(saved?.insuranceCost)).toBe(7);
      expect(saved?.shippingService).toBe("PAC");
      expect(saved?.shippingDeadlineDays).toBe(8);
      expect(saved?.shippingPostalCode).toBe("17500000");
      expect(saved?.shippingQuotedAt).not.toBeNull();
    });

    it("NUNCA grava totalAmount a partir do shippingQuote — reservado ao fluxo Pix/computeOrderTotals", async () => {
      const res = await request(app)
        .post("/api/orders")
        .send({ ...validPayload, shippingQuote: validQuote });

      expect(res.status).toBe(200);
      const saved = await prisma.order.findUnique({ where: { id: res.body.orderId } });
      expect(saved?.totalAmount).toBeNull();
    });

    it("rejeita CEP com máscara/menos de 8 dígitos", async () => {
      const res = await request(app)
        .post("/api/orders")
        .send({ ...validPayload, shippingQuote: { ...validQuote, postalCode: "17500-000" } });
      expect(res.status).toBe(400);
    });

    it.each(["shippingCost", "insuranceCost", "declaredValueBRL"] as const)(
      "rejeita %s negativo",
      async (field) => {
        const res = await request(app)
          .post("/api/orders")
          .send({ ...validPayload, shippingQuote: { ...validQuote, [field]: -1 } });
        expect(res.status).toBe(400);
      }
    );

    it("rejeita serviço vazio", async () => {
      const res = await request(app)
        .post("/api/orders")
        .send({ ...validPayload, shippingQuote: { ...validQuote, service: "" } });
      expect(res.status).toBe(400);
    });

    it("rejeita deliveryDays negativo ou não-inteiro", async () => {
      const res1 = await request(app)
        .post("/api/orders")
        .send({ ...validPayload, shippingQuote: { ...validQuote, deliveryDays: -1 } });
      expect(res1.status).toBe(400);

      const res2 = await request(app)
        .post("/api/orders")
        .send({ ...validPayload, shippingQuote: { ...validQuote, deliveryDays: 2.5 } });
      expect(res2.status).toBe(400);
    });

    it("aceita declaredValueBRL/deliveryDays null (seguro não opcional nesta cotação)", async () => {
      const res = await request(app)
        .post("/api/orders")
        .send({ ...validPayload, shippingQuote: { ...validQuote, declaredValueBRL: null, deliveryDays: null } });
      expect(res.status).toBe(200);
    });

    it("rejeita valor absurdamente alto (limite de sanidade, não regra de negócio)", async () => {
      const res = await request(app)
        .post("/api/orders")
        .send({ ...validPayload, shippingQuote: { ...validQuote, shippingCost: 999_999 } });
      expect(res.status).toBe(400);
    });
  });

  describe("aviso por e-mail ao lojista (ORDER_NOTIFY_EMAIL + SMTP)", () => {
    const original = {
      ORDER_NOTIFY_EMAIL: env.ORDER_NOTIFY_EMAIL,
      SMTP_HOST: env.SMTP_HOST,
      SMTP_USER: env.SMTP_USER,
      SMTP_PASSWORD: env.SMTP_PASSWORD,
    };

    afterEach(() => {
      Object.assign(env, original);
    });

    it("não envia e-mail quando ORDER_NOTIFY_EMAIL/SMTP não estão configurados", async () => {
      env.ORDER_NOTIFY_EMAIL = "";
      env.SMTP_HOST = "";
      env.SMTP_USER = "";
      env.SMTP_PASSWORD = "";

      await request(app).post("/api/orders").send(validPayload);
      // Dá chance do fire-and-forget (notifyNewOrderInBackground) rodar antes de checar.
      await new Promise((resolve) => setImmediate(resolve));

      expect(mockedSendEmail).not.toHaveBeenCalled();
    });

    it("envia e-mail ao lojista quando ORDER_NOTIFY_EMAIL e as credenciais SMTP estão configurados", async () => {
      env.ORDER_NOTIFY_EMAIL = "lojista@example.com";
      env.SMTP_HOST = "smtp.example.com";
      env.SMTP_USER = "usuario";
      env.SMTP_PASSWORD = "senha";

      const res = await request(app).post("/api/orders").send(validPayload);

      await vi.waitFor(() => expect(mockedSendEmail).toHaveBeenCalledTimes(1));
      expect(mockedSendEmail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: "lojista@example.com",
          subject: expect.stringContaining(String(res.body.orderNumber)),
          text: expect.stringContaining(String(res.body.orderNumber)),
        })
      );
    });

    // feat/order-number PR 2: assunto e corpo passam a usar orderNumber (não
    // mais o cuid) — o teste acima já cobre o caso comum; este confirma o
    // fallback para quando a coluna vier ausente (nunca acontece de verdade
    // hoje, Order.orderNumber é NOT NULL, mas é o contrato que
    // orderNotification.ts promete).
    it("sem orderNumber (coluna ausente/null): usa o cuid como antes, sem quebrar o envio", async () => {
      env.ORDER_NOTIFY_EMAIL = "lojista@example.com";
      env.SMTP_HOST = "smtp.example.com";
      env.SMTP_USER = "usuario";
      env.SMTP_PASSWORD = "senha";

      const { sendNewOrderNotification } = await import("../src/lib/orderNotification");
      await sendNewOrderNotification({ ...validPayload, id: "cuid-sem-numero", orderNumber: null });

      expect(mockedSendEmail).toHaveBeenCalledWith(
        expect.objectContaining({
          subject: expect.stringContaining("cuid-sem-numero"),
          text: expect.stringContaining("cuid-sem-numero"),
        })
      );
    });
  });
});
