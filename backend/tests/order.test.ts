import { afterEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import "./setup";
import { createApp } from "../src/app";
import { env } from "../src/lib/env";

const app = createApp();

const validPayload = {
  customerName: "Maria Silva",
  customerPhone: "+55 14 99999-0000",
  items: [{ productId: "prod-1", name: "Ametista Uruguaia 5ct", quantity: 1, unitPrice: 620 }],
  totalEstimate: 620,
};

describe("Order routes", () => {
  it("returns delivered=false without requiring auth when FluxioDesk isn't configured", async () => {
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
    const original = { FLUXIODESK_API_URL: env.FLUXIODESK_API_URL, FLUXIODESK_API_KEY: env.FLUXIODESK_API_KEY };

    afterEach(() => {
      vi.unstubAllGlobals();
      Object.assign(env, original);
    });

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

    it("repassa a escolha do seguro ao FluxioDesk quando configurado", async () => {
      env.FLUXIODESK_API_URL = "https://fluxiodesk.example.com/webhook";
      env.FLUXIODESK_API_KEY = "test-key";
      const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 } as Response);
      vi.stubGlobal("fetch", fetchMock);

      const res = await request(app)
        .post("/api/orders")
        .send({ ...validPayload, shippingInsurance: { included: false, valueBRL: 2500 } });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ delivered: true });
      const [, init] = fetchMock.mock.calls[0];
      expect(JSON.parse(init.body).shippingInsurance).toEqual({ included: false, valueBRL: 2500 });
    });

    it("rejeita shippingInsurance malformado", async () => {
      const res = await request(app)
        .post("/api/orders")
        .send({ ...validPayload, shippingInsurance: { included: "sim", valueBRL: 2500 } });
      expect(res.status).toBe(400);
    });
  });
});
