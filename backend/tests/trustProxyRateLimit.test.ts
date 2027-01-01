import { afterEach, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import "./setup";
import { createApp } from "../src/app";
import { cleanDatabase } from "./helpers";
import { __resetStatusRateLimitForTests } from "../src/routes/checkout.routes";
import { __resetWebhookRateLimitForTests } from "../src/routes/paymentWebhook.routes";

// Cobre a B2a (branch feat/trust-proxy-ratelimit): app.set("trust proxy", 1)
// em app.ts + os 2 rate limiters novos (GET /status e POST /webhook). Usa
// GET /api/checkout/:orderId/status com um token inexistente como alvo —
// é barato (1 query, sem fetch externo) e o limiter roda ANTES do 404 de
// "pedido não encontrado" (requirePaymentsEnabled → statusRateLimiter →
// handler), então o código 404/429 já basta para distinguir "passou do
// limiter" de "bloqueado pelo limiter".
const app = createApp();

beforeEach(async () => {
  await cleanDatabase();
  __resetStatusRateLimitForTests();
  __resetWebhookRateLimitForTests();
  process.env.PAYMENTS_ENABLED = "true";
});

afterEach(async () => {
  delete process.env.PAYMENTS_ENABLED;
  await cleanDatabase();
});

describe("trust proxy (app.set, app.ts)", () => {
  it("dois X-Forwarded-For diferentes caem em buckets diferentes: nenhum dos dois é bloqueado sozinho", async () => {
    // 120 requisições é o limite de GET /status (STATUS_RATE_LIMIT_MAX_REQUESTS,
    // checkout.routes.ts) — cada IP abaixo fica em 60, metade do limite.
    for (let i = 0; i < 60; i++) {
      await request(app).get("/api/checkout/token-inexistente/status").set("X-Forwarded-For", "10.0.0.1");
    }
    const resA = await request(app).get("/api/checkout/token-inexistente/status").set("X-Forwarded-For", "10.0.0.1");
    const resB = await request(app).get("/api/checkout/token-inexistente/status").set("X-Forwarded-For", "10.0.0.2");

    // Nenhum dos dois estourou: se os dois IPs caíssem no mesmo bucket
    // (trust proxy mal configurado), a soma (61 + 1 = 62) ainda não bateria
    // 120 sozinha — o teste abaixo ("mesmo IP, mesmo bucket") é quem prova
    // que o acúmulo por IP individual funciona; aqui só confirmamos que
    // ambos continuam recebendo a resposta normal (404), não 429.
    expect(resA.status).toBe(404);
    expect(resB.status).toBe(404);
  });

  it("mesmo X-Forwarded-For: acumula no MESMO bucket até estourar o limite (120/60s)", async () => {
    let lastStatus = 0;
    for (let i = 0; i < 121; i++) {
      const res = await request(app).get("/api/checkout/token-inexistente/status").set("X-Forwarded-For", "10.0.1.1");
      lastStatus = res.status;
    }
    expect(lastStatus).toBe(429);
    expect((await request(app).get("/api/checkout/token-inexistente/status").set("X-Forwarded-For", "10.0.1.1")).status).toBe(429);
  });

  it("X-Forwarded-For forjado com vários valores: só o ÚLTIMO hop (o mais próximo do proxy confiável) conta", async () => {
    // trust proxy=1 confia só o hop mais próximo (o edge do Railway) — o
    // valor usado como req.ip é o ÚLTIMO da lista (o que o edge viu
    // diretamente), nunca o primeiro (que o próprio cliente pode escrever
    // livremente). Aqui o cliente varia o primeiro valor a cada chamada
    // (tentando burlar o limite "trocando de IP"), mas mantém o último fixo
    // ("203.0.113.9", o IP real visto pelo edge) — se o limiter usasse o
    // PRIMEIRO valor (ingênuo), nenhuma dessas chamadas se acumularia no
    // mesmo bucket e o limite nunca estouraria.
    let lastStatus = 0;
    for (let i = 0; i < 121; i++) {
      const res = await request(app)
        .get("/api/checkout/token-inexistente/status")
        .set("X-Forwarded-For", `1.2.3.${i}, 203.0.113.9`);
      lastStatus = res.status;
    }
    expect(lastStatus).toBe(429);
  });

  it("sem X-Forwarded-For (chamada direta): continua funcionando normalmente (cai no IP de socket)", async () => {
    const res = await request(app).get("/api/checkout/token-inexistente/status");
    expect(res.status).toBe(404);
  });
});

describe("rate limit — GET /api/checkout/:orderId/status", () => {
  it("dentro do limite: todas as requisições passam (não 429)", async () => {
    for (let i = 0; i < 50; i++) {
      const res = await request(app).get("/api/checkout/token-inexistente/status").set("X-Forwarded-For", "10.0.2.1");
      expect(res.status).toBe(404);
    }
  });

  it("acima do limite: 429 em JSON, sem detalhe interno", async () => {
    for (let i = 0; i < 120; i++) {
      await request(app).get("/api/checkout/token-inexistente/status").set("X-Forwarded-For", "10.0.2.2");
    }
    const res = await request(app).get("/api/checkout/token-inexistente/status").set("X-Forwarded-For", "10.0.2.2");
    expect(res.status).toBe(429);
    expect(res.body).toEqual({ error: "Muitas requisições, tente novamente em alguns instantes" });
  });

  it("PAYMENTS_ENABLED=false: 404 checkout_indisponivel ANTES do rate limiter (requirePaymentsEnabled é sempre o primeiro middleware)", async () => {
    delete process.env.PAYMENTS_ENABLED;
    const res = await request(app).get("/api/checkout/token-inexistente/status").set("X-Forwarded-For", "10.0.2.3");
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "checkout_indisponivel" });
  });
});

describe("rate limit — POST /api/payments/webhook", () => {
  it("dentro do limite: segue para o parse do corpo (401 por assinatura ausente/errada, não 429)", async () => {
    for (let i = 0; i < 50; i++) {
      const res = await request(app)
        .post("/api/payments/webhook")
        .set("X-Forwarded-For", "10.0.3.1")
        .set("Content-Type", "application/json")
        .send(JSON.stringify({}));
      expect(res.status).toBe(401);
    }
  });

  it("acima do limite: 429 em JSON, bloqueado ANTES do parse do corpo (nunca chega a validar assinatura)", async () => {
    for (let i = 0; i < 120; i++) {
      await request(app)
        .post("/api/payments/webhook")
        .set("X-Forwarded-For", "10.0.3.2")
        .set("Content-Type", "application/json")
        .send(JSON.stringify({}));
    }
    const res = await request(app)
      .post("/api/payments/webhook")
      .set("X-Forwarded-For", "10.0.3.2")
      .set("Content-Type", "application/json")
      .send(JSON.stringify({}));

    expect(res.status).toBe(429);
    expect(res.body).toEqual({ error: "Muitas requisições, tente novamente em alguns instantes" });
  });

  it("limite é por IP: um segundo IP não é afetado pelo primeiro ter estourado", async () => {
    for (let i = 0; i < 121; i++) {
      await request(app)
        .post("/api/payments/webhook")
        .set("X-Forwarded-For", "10.0.3.3")
        .set("Content-Type", "application/json")
        .send(JSON.stringify({}));
    }
    const res = await request(app)
      .post("/api/payments/webhook")
      .set("X-Forwarded-For", "10.0.3.4")
      .set("Content-Type", "application/json")
      .send(JSON.stringify({}));

    expect(res.status).toBe(401);
  });
});
