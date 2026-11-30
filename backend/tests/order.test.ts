import { describe, expect, it } from "vitest";
import request from "supertest";
import "./setup";
import { createApp } from "../src/app";

const app = createApp();

const validPayload = {
  customerName: "Maria Silva",
  customerPhone: "+55 14 99999-0000",
  items: [{ productId: "prod-1", name: "Ametista Uruguaia 5ct", quantity: 1, unitPrice: 620 }],
  totalEstimate: 620,
};

describe("Order routes", () => {
  it("returns delivered=false without requiring auth (sem mecanismo de entrega — ver CONTEXT.md 'FluxioDesk removido')", async () => {
    const res = await request(app).post("/api/orders").send(validPayload);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ delivered: false });
  });

  it("rejects an invalid payload", async () => {
    const res = await request(app)
      .post("/api/orders")
      .send({ customerName: "", customerPhone: "", items: [], totalEstimate: -1 });

    expect(res.status).toBe(400);
  });

  describe("shippingInsurance (feat/seguro-opcional)", () => {
    it("aceita o payload sem shippingInsurance (campo opcional, contrato antigo preservado)", async () => {
      const res = await request(app).post("/api/orders").send(validPayload);
      expect(res.status).toBe(200);
    });

    it("aceita shippingInsurance null (seguro não opcional nesta cotação/frete internacional)", async () => {
      const res = await request(app)
        .post("/api/orders")
        .send({ ...validPayload, shippingInsurance: null });
      expect(res.status).toBe(200);
    });

    it("aceita shippingInsurance preenchido", async () => {
      const res = await request(app)
        .post("/api/orders")
        .send({ ...validPayload, shippingInsurance: { included: false, valueBRL: 2500 } });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ delivered: false });
    });

    it("rejeita shippingInsurance malformado", async () => {
      const res = await request(app)
        .post("/api/orders")
        .send({ ...validPayload, shippingInsurance: { included: "sim", valueBRL: 2500 } });
      expect(res.status).toBe(400);
    });
  });
});
