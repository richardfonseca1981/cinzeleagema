import fs from "fs";
import path from "path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import "./setup";

vi.mock("../src/lib/claude", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/claude")>();
  return { ...actual, generateMlFieldSuggestion: vi.fn(), isAnthropicConfigured: vi.fn(() => true) };
});
vi.mock("../src/lib/r2", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/r2")>();
  return { ...actual, isR2Configured: vi.fn(() => true), putObject: vi.fn(), getObject: vi.fn() };
});

import { createApp } from "../src/app";
import { prisma } from "../src/lib/prisma";
import { generateMlFieldSuggestion, isAnthropicConfigured } from "../src/lib/claude";
import * as r2 from "../src/lib/r2";
import { cleanDatabase, generateTestToken } from "./helpers";

const mockedSuggest = vi.mocked(generateMlFieldSuggestion);
const mockedIsAnthropicConfigured = vi.mocked(isAnthropicConfigured);
const mockedPutObject = vi.mocked(r2.putObject);
const mockedGetObject = vi.mocked(r2.getObject);

const app = createApp();
const token = generateTestToken();
const authHeader = { Authorization: `Bearer ${token}` };

const MODEL_PATH = path.join(__dirname, "../docs/mercadolivre/Anunciar-12-07-10_04_53.xlsx");
const MODEL_BUFFER = fs.readFileSync(MODEL_PATH);

async function makeCategory(name: string) {
  // slug precisa ser único (ver schema), name não — nunca sufixa o NOME com
  // algo aleatório aqui: a checagem de categoria suportada (categoryScope.ts)
  // compara o nome por igualdade exata.
  return prisma.category.create({ data: { name, slug: `${name.toLowerCase().replace(/\s+/g, "-")}-${Math.random().toString(36).slice(2)}` } });
}

async function makeProduct(overrides: Partial<Parameters<typeof prisma.product.create>[0]["data"]> = {}) {
  return prisma.product.create({
    data: {
      name: "Ametista Uruguaia 5ct",
      slug: `peca-${Math.random().toString(36).slice(2)}`,
      price: 500,
      weightGrams: 300,
      sizeCm: 5,
      color: "Violeta",
      gemstoneName: "Ametista",
      ...overrides,
    },
  });
}

beforeEach(async () => {
  await cleanDatabase();
  mockedPutObject.mockReset().mockResolvedValue("https://cdn.example.com/templates/x.xlsx");
  mockedGetObject.mockReset().mockResolvedValue(MODEL_BUFFER);
  mockedSuggest.mockReset();
  mockedIsAnthropicConfigured.mockReset().mockReturnValue(true);
});

describe("Mercado Livre export — auth", () => {
  it("todas as rotas exigem admin autenticado", async () => {
    const res = await request(app).get("/api/admin/mercadolivre/template");
    expect(res.status).toBe(401);
  });
});

describe("Mercado Livre export — modelo (upload/status)", () => {
  it("sobe o modelo real baixado da ML: 201, usedAt null", async () => {
    const res = await request(app)
      .post("/api/admin/mercadolivre/template")
      .set(authHeader)
      .attach("file", MODEL_BUFFER, "modelo.xlsx");

    expect(res.status).toBe(201);
    expect(res.body.usedAt).toBeNull();
    expect(typeof res.body.uploadedAt).toBe("string");
  });

  it("arquivo que não é um .xlsx válido: 400, nada salvo", async () => {
    const res = await request(app)
      .post("/api/admin/mercadolivre/template")
      .set(authHeader)
      .attach("file", Buffer.from("isso não é um xlsx"), "modelo.xlsx");

    expect(res.status).toBe(400);
    expect(await prisma.mlTemplate.count()).toBe(0);
  });

  it("GET /template sem nenhum modelo enviado: { template: null }", async () => {
    const res = await request(app).get("/api/admin/mercadolivre/template").set(authHeader);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ template: null });
  });

  it("GET /template devolve o modelo mais recente", async () => {
    await request(app).post("/api/admin/mercadolivre/template").set(authHeader).attach("file", MODEL_BUFFER, "modelo1.xlsx");
    const res = await request(app).get("/api/admin/mercadolivre/template").set(authHeader);
    expect(res.body.template).not.toBeNull();
    expect(res.body.template.usedAt).toBeNull();
  });
});

describe("Mercado Livre export — pendências", () => {
  it("peça completa em categoria suportada: sem pendência", async () => {
    const category = await makeCategory("Pedras Brutas");
    const product = await makeProduct({ categoryId: category.id });
    await prisma.productImage.create({ data: { productId: product.id, url: "https://cdn.example.com/foto.webp", key: "k1" } });

    const res = await request(app).post("/api/admin/mercadolivre/pendencies").set(authHeader).send({ productIds: [product.id] });

    expect(res.status).toBe(200);
    expect(res.body.pendencies).toEqual([{ productId: product.id, blocking: false, reasons: [] }]);
  });

  it("peça sem foto e em categoria não suportada (Homedecor): pendências com os motivos", async () => {
    const category = await makeCategory("Homedecor");
    const product = await makeProduct({ categoryId: category.id });

    const res = await request(app).post("/api/admin/mercadolivre/pendencies").set(authHeader).send({ productIds: [product.id] });

    expect(res.body.pendencies[0].blocking).toBe(true);
    const codes = res.body.pendencies[0].reasons.map((r: { code: string }) => r.code);
    expect(codes).toContain("categoria_nao_suportada");
    expect(codes).toContain("sem_foto");
  });
});

describe("Mercado Livre export — pré-visualização (/preview)", () => {
  it("devolve miniatura, campos atuais e pendências por peça numa única chamada", async () => {
    const category = await makeCategory("Pedras Brutas");
    const product = await makeProduct({
      categoryId: category.id,
      name: "Ametista Lapidada",
      color: "Violeta",
      gemstoneName: "Ametista",
      shape: "Ponta bruta",
      cutTreatment: "Lapidado",
    });
    await prisma.productImage.create({ data: { productId: product.id, url: "https://cdn.example.com/foto.webp", key: "k1" } });

    const res = await request(app).post("/api/admin/mercadolivre/preview").set(authHeader).send({ productIds: [product.id] });

    expect(res.status).toBe(200);
    expect(res.body.items).toEqual([
      {
        productId: product.id,
        name: "Ametista Lapidada",
        thumbnailUrl: "https://cdn.example.com/foto.webp",
        price: "500",
        color: "Violeta",
        gemstoneName: "Ametista",
        shape: "Ponta bruta",
        cutTreatment: "Lapidado",
        blocking: false,
        reasons: [],
      },
    ]);
  });

  it("peça com pendência: reasons preenchido e blocking true, mesmo assim aparece no preview (não é filtrada)", async () => {
    const product = await makeProduct({ color: null });

    const res = await request(app).post("/api/admin/mercadolivre/preview").set(authHeader).send({ productIds: [product.id] });

    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0].blocking).toBe(true);
    expect(res.body.items[0].reasons.length).toBeGreaterThan(0);
  });
});

describe("Mercado Livre export — alerta de pausar anúncio (/pause-alerts)", () => {
  it("lista só peças com mlPauseAlertAt preenchido, mais antigas primeiro", async () => {
    const older = await makeProduct({
      name: "Peça alertada há mais tempo",
      mlExportedAt: new Date(),
      mlPauseAlertAt: new Date(Date.now() - 60_000),
    });
    const newer = await makeProduct({
      name: "Peça alertada agora",
      mlExportedAt: new Date(),
      mlPauseAlertAt: new Date(),
    });
    await makeProduct({ name: "Peça sem alerta" });

    const res = await request(app).get("/api/admin/mercadolivre/pause-alerts").set(authHeader);

    expect(res.status).toBe(200);
    expect(res.body.items.map((i: { id: string }) => i.id)).toEqual([older.id, newer.id]);
  });

  it("sem nenhuma peça alertada: lista vazia", async () => {
    await makeProduct();
    const res = await request(app).get("/api/admin/mercadolivre/pause-alerts").set(authHeader);
    expect(res.body.items).toEqual([]);
  });
});

describe("Mercado Livre export — sugestão e confirmação de campos", () => {
  it("propõe cor/pedra/forma/tratamento via IA (texto, sem foto) e devolve por peça", async () => {
    const product = await makeProduct({ color: null, gemstoneName: null, name: "Esfera de Citrino Natural" });
    mockedSuggest.mockResolvedValue({ color: "Amarelo", gemstoneName: "Citrino", shape: "Esfera", cutTreatment: "Lapidado" });

    const res = await request(app).post("/api/admin/mercadolivre/suggestions").set(authHeader).send({ productIds: [product.id] });

    expect(res.status).toBe(200);
    expect(res.body.suggestions[product.id]).toEqual({ color: "Amarelo", gemstoneName: "Citrino", shape: "Esfera", cutTreatment: "Lapidado" });
  });

  it("IA não configurada: devolve sugestão vazia em vez de falhar", async () => {
    mockedIsAnthropicConfigured.mockReturnValue(false);
    const product = await makeProduct();

    const res = await request(app).post("/api/admin/mercadolivre/suggestions").set(authHeader).send({ productIds: [product.id] });

    expect(res.body.suggestions[product.id]).toEqual({ color: null, gemstoneName: null, shape: null, cutTreatment: null });
    expect(mockedSuggest).not.toHaveBeenCalled();
  });

  it("confirma os campos em massa: grava na peça", async () => {
    const product = await makeProduct({ color: null, gemstoneName: null, shape: null, cutTreatment: null });

    const res = await request(app)
      .patch("/api/admin/mercadolivre/fields")
      .set(authHeader)
      .send({ items: [{ productId: product.id, color: "Violeta", gemstoneName: "Ametista", shape: "Ponta bruta", cutTreatment: "Em bruto" }] });

    expect(res.status).toBe(200);
    expect(res.body.updated).toBe(1);
    const saved = await prisma.product.findUnique({ where: { id: product.id } });
    expect(saved).toMatchObject({ color: "Violeta", gemstoneName: "Ametista", shape: "Ponta bruta", cutTreatment: "Em bruto" });
  });

  it("rejeita uma cor fora da lista aceita pela ML", async () => {
    const product = await makeProduct();
    const res = await request(app)
      .patch("/api/admin/mercadolivre/fields")
      .set(authHeader)
      .send({ items: [{ productId: product.id, color: "Cor inventada", gemstoneName: null, shape: null, cutTreatment: null }] });

    expect(res.status).toBe(400);
  });
});

describe("Mercado Livre export — gerar .xlsx e baixar", () => {
  async function makeReadyProduct(overrides: Partial<Parameters<typeof prisma.product.create>[0]["data"]> = {}) {
    const category = await makeCategory("Pedras Brutas");
    const product = await makeProduct({ categoryId: category.id, ...overrides });
    await prisma.productImage.create({ data: { productId: product.id, url: "https://cdn.example.com/foto.webp", key: "k1" } });
    return product;
  }

  it("sem modelo enviado: 400 claro", async () => {
    const product = await makeReadyProduct();
    const res = await request(app).post("/api/admin/mercadolivre/generate").set(authHeader).send({ productIds: [product.id] });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/Nenhum modelo/);
  });

  it("gera com 1 peça pronta + 1 com pendência: só a pronta entra, a outra aparece em skipped com o motivo", async () => {
    await request(app).post("/api/admin/mercadolivre/template").set(authHeader).attach("file", MODEL_BUFFER, "modelo.xlsx");

    const ready = await makeReadyProduct();
    const blocked = await makeProduct({ color: null }); // sem categoria, sem foto, sem cor

    const res = await request(app)
      .post("/api/admin/mercadolivre/generate")
      .set(authHeader)
      .send({ productIds: [ready.id, blocked.id] });

    expect(res.status).toBe(200);
    expect(res.body.includedProductIds).toEqual([ready.id]);
    expect(res.body.skipped.map((s: { productId: string }) => s.productId)).toEqual([blocked.id]);
    expect(res.body.batchId).toBeTruthy();

    const template = await prisma.mlTemplate.findFirst();
    expect(template?.usedAt).not.toBeNull();
  });

  it("baixa o lote gerado com o Content-Type/nome de arquivo certos", async () => {
    await request(app).post("/api/admin/mercadolivre/template").set(authHeader).attach("file", MODEL_BUFFER, "modelo.xlsx");
    const ready = await makeReadyProduct();

    const generateRes = await request(app).post("/api/admin/mercadolivre/generate").set(authHeader).send({ productIds: [ready.id] });
    const downloadRes = await request(app).get(`/api/admin/mercadolivre/generate/${generateRes.body.batchId}/download`).set(authHeader);

    expect(downloadRes.status).toBe(200);
    expect(downloadRes.headers["content-type"]).toContain("spreadsheetml");
    expect(downloadRes.headers["content-disposition"]).toContain("mercadolivre-cinzel-");
  });

  it("modelo já usado: segunda geração sem force é bloqueada (409); com force=true funciona", async () => {
    await request(app).post("/api/admin/mercadolivre/template").set(authHeader).attach("file", MODEL_BUFFER, "modelo.xlsx");
    const ready = await makeReadyProduct();

    await request(app).post("/api/admin/mercadolivre/generate").set(authHeader).send({ productIds: [ready.id] });

    const blockedRes = await request(app).post("/api/admin/mercadolivre/generate").set(authHeader).send({ productIds: [ready.id] });
    expect(blockedRes.status).toBe(409);
    expect(blockedRes.body.error).toMatch(/não aceita o mesmo modelo duas vezes/);

    const forcedRes = await request(app)
      .post("/api/admin/mercadolivre/generate")
      .set(authHeader)
      .send({ productIds: [ready.id], force: true });
    expect(forcedRes.status).toBe(200);
  });

  it("'Já subi no ML': marca mlExportedAt só nas peças informadas", async () => {
    const ready = await makeReadyProduct();
    const other = await makeReadyProduct();

    const res = await request(app).post("/api/admin/mercadolivre/mark-exported").set(authHeader).send({ productIds: [ready.id] });

    expect(res.status).toBe(200);
    expect(res.body.updated).toBe(1);
    expect((await prisma.product.findUnique({ where: { id: ready.id } }))?.mlExportedAt).not.toBeNull();
    expect((await prisma.product.findUnique({ where: { id: other.id } }))?.mlExportedAt).toBeNull();
  });
});
