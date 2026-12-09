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
  it("grava o pedido no banco e responde delivered=false com o orderId", async () => {
    const res = await request(app).post("/api/orders").send(validPayload);

    expect(res.status).toBe(200);
    expect(res.body.delivered).toBe(false);
    expect(typeof res.body.orderId).toBe("string");

    const saved = await prisma.order.findUnique({ where: { id: res.body.orderId } });
    expect(saved).not.toBeNull();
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
      expect(res.body).toEqual({ delivered: false, orderId: null });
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
      expect(res.body).toEqual({ delivered: false, orderId: res.body.orderId });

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
          subject: expect.stringContaining(res.body.orderId),
          text: expect.stringContaining(res.body.orderId),
        })
      );
    });
  });
});
