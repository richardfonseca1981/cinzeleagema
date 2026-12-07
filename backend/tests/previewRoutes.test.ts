import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import sharp from "sharp";
import "./setup";

vi.mock("../src/lib/r2", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/r2")>();
  return { ...actual, getObject: vi.fn() };
});

import { createApp } from "../src/app";
import { prisma } from "../src/lib/prisma";
import * as r2 from "../src/lib/r2";
import { cleanDatabase } from "./helpers";
import { buildPublicSlug } from "../src/lib/publicSlug";
import { env } from "../src/lib/env";
import { __resetProductionShellCacheForTests } from "../src/lib/seo/spaShell";

const mockedGetObject = vi.mocked(r2.getObject);

const GOOGLEBOT_UA = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";

// Estrutura REAL de um build do Vite (copiada de frontend/dist/index.html) —
// fix/search-bot-head-assets: script/CSS do bundle e os demais elementos
// "não-SEO" ficam dentro do <head>, não do <body>. Uma fixture simplificada
// demais (como a usada antes deste PR) nunca exercitava a mesclagem de
// <head> e escondia o bug de injectHeadIntoShell substituindo o <head>
// inteiro (ver CONTEXT.md).
const PRODUCTION_SHELL = `<!doctype html>
<html lang="pt-BR">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="description" content="Cinzel e a Gema — curadoria e comercialização de pedras preciosas, com foco em qualidade e procedência." />
    <title>Cinzel e a Gema — Pedras Preciosas</title>
    <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
    <link rel="icon" type="image/x-icon" href="/favicon.ico" sizes="any" />
    <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
    <link rel="manifest" href="/site.webmanifest" />
    <meta name="theme-color" content="#00020C" />
    <script type="module" crossorigin src="/assets/index-aBc123.js"></script>
    <link rel="stylesheet" crossorigin href="/assets/index-aBc123.css">
  </head>
  <body>
    <div id="root"></div>
  </body>
</html>
`;

function mockShellFetch() {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => PRODUCTION_SHELL } as unknown as Response)
  );
}

async function makePortraitPhoto(): Promise<Buffer> {
  return sharp({ create: { width: 1080, height: 1920, channels: 3, background: { r: 120, g: 60, b: 180 } } })
    .webp()
    .toBuffer();
}

const app = createApp();

let categoryId: string;

beforeEach(async () => {
  await cleanDatabase();
  const category = await prisma.category.create({ data: { name: "Homedecor", slug: "homedecor" } });
  categoryId = category.id;
});

afterEach(() => {
  mockedGetObject.mockReset();
  vi.unstubAllGlobals();
  __resetProductionShellCacheForTests();
});

afterAll(async () => {
  await cleanDatabase();
  await prisma.$disconnect();
});

describe("GET /api/preview/", () => {
  it("devolve HTML com Organization/WebSite JSON-LD e og-image estático", async () => {
    const res = await request(app).get("/api/preview/");
    expect(res.status).toBe(200);
    expect(res.type).toBe("text/html");
    expect(res.text).toContain('"@type":"Organization"');
    expect(res.text).toContain('"@type":"WebSite"');
    expect(res.text).toContain("/og-default.jpg");
    expect(res.text).not.toContain('name="robots"');
  });
});

describe("GET /api/preview/catalogo", () => {
  it("devolve HTML com BreadcrumbList Home > Catálogo", async () => {
    const res = await request(app).get("/api/preview/catalogo");
    expect(res.status).toBe(200);
    expect(res.text).toContain('"@type":"BreadcrumbList"');
    expect(res.text).toContain("Catálogo");
  });
});

describe("GET /api/preview/catalogo/:slugComId", () => {
  it("peça disponível: title/description da peça, breadcrumb e Product JSON-LD", async () => {
    const product = await prisma.product.create({
      data: { name: "Drusa de Ametista", slug: "drusa-de-ametista", price: 610, categoryId, weightGrams: 2770, sizeCm: 22 },
    });
    const slug = buildPublicSlug(product.name, product.id);

    const res = await request(app).get(`/api/preview/catalogo/${slug}`);

    expect(res.status).toBe(200);
    expect(res.text).toContain(`<title>Drusa de Ametista — Cinzel e a Gema</title>`);
    expect(res.text).toContain('"@type":"BreadcrumbList"');
    expect(res.text).toContain('"@type":"Product"');
    expect(res.text).toContain('"price":610');
    expect(res.text).not.toContain('name="robots"');
    // og:image fora de /api (ver meta.ts buildAvailableProductMeta) — robots.txt
    // bloqueia /api para todos os agentes, rota antiga nunca mais é usada aqui.
    expect(res.text).toContain(`<meta property="og:image" content="${env.PUBLIC_SITE_URL}/og/${slug}.jpg" />`);
    expect(res.text).not.toContain("/api/preview/og-image/");
    expect(res.text).toContain(`<meta property="og:image:width" content="1200" />`);
    expect(res.text).toContain(`<meta property="og:image:height" content="630" />`);
    // description do Product JSON-LD é nome + categoria + peso/tamanho — NUNCA
    // o texto livre de product.description (não foi setado neste teste de
    // propósito, para garantir que não é essa a fonte usada).
    expect(res.text).toContain('"description":"Drusa de Ametista · Homedecor · 2,770kg · 22cm"');
  });

  it("peça sem preço (\"Consulte o valor\"): sem Product JSON-LD, mas com breadcrumb", async () => {
    const product = await prisma.product.create({
      data: { name: "Esfera de Ágata", slug: "esfera-de-agata", categoryId },
    });
    const slug = buildPublicSlug(product.name, product.id);

    const res = await request(app).get(`/api/preview/catalogo/${slug}`);

    expect(res.status).toBe(200);
    expect(res.text).toContain('"@type":"BreadcrumbList"');
    expect(res.text).not.toContain('"@type":"Product"');
  });

  it("peça inativa: metatags genéricas (mesmas da home) e noindex", async () => {
    const product = await prisma.product.create({
      data: { name: "Peça Vendida", slug: "peca-vendida", price: 610, categoryId, active: false },
    });
    const slug = buildPublicSlug(product.name, product.id);

    const res = await request(app).get(`/api/preview/catalogo/${slug}`);

    expect(res.status).toBe(200);
    expect(res.text).toContain('<meta name="robots" content="noindex, follow" />');
    expect(res.text).toContain("Cinzel e a Gema — Pedras Preciosas");
    expect(res.text).not.toContain('"@type":"Product"');
  });

  it("sufixo sem nenhuma peça correspondente devolve 404", async () => {
    const res = await request(app).get("/api/preview/catalogo/peca-inexistente-ffffff");
    expect(res.status).toBe(404);
  });

  it("slug não-canônico (link antigo por id, ou peça renomeada): 301 para a URL canônica", async () => {
    const product = await prisma.product.create({
      data: { name: "Drusa de Ametista", slug: "drusa-de-ametista-3", price: 610, categoryId },
    });
    const canonicalSlug = buildPublicSlug(product.name, product.id);

    // Mesmo sufixo do id, nome errado de propósito (simula link antigo pelo
    // cuid puro OU peça renomeada depois do link já compartilhado) — ver
    // ProductDetail.tsx (mesma condição client-side, agora também no backend).
    const res = await request(app).get(`/api/preview/catalogo/nome-errado-${canonicalSlug.split("-").pop()}`);

    expect(res.status).toBe(301);
    expect(res.headers.location).toBe(`${env.PUBLIC_SITE_URL}/catalogo/${canonicalSlug}`);
  });

  describe("robô de busca (Googlebot e equivalentes)", () => {
    it("peça disponível: <head> mesclado (SEO da peça + elementos reais do build) e corpo real da SPA, nada duplicado", async () => {
      mockShellFetch();
      const product = await prisma.product.create({
        data: { name: "Topázio Imperial", slug: "topazio-imperial", price: 1200, categoryId, weightGrams: 500, sizeCm: 5 },
      });
      const slug = buildPublicSlug(product.name, product.id);

      const res = await request(app).get(`/api/preview/catalogo/${slug}`).set("User-Agent", GOOGLEBOT_UA);

      expect(res.status).toBe(200);
      expect(res.headers["x-spa-shell"]).toBe("live");

      // SEO da peça: título/canonical únicos, nada genérico residual.
      expect(res.text.match(/<title>/gi) ?? []).toHaveLength(1);
      expect(res.text).toContain(`<title>Topázio Imperial — Cinzel e a Gema</title>`);
      expect(res.text).not.toContain("Pedras Preciosas</title>");
      expect(res.text.match(/<link[^>]*rel="canonical"/gi) ?? []).toHaveLength(1);
      expect(res.text).toContain(`<link rel="canonical" href="${env.PUBLIC_SITE_URL}/catalogo/${slug}" />`);
      expect(res.text.match(/<meta[^>]*name="description"/gi) ?? []).toHaveLength(1);
      expect(res.text).not.toContain("curadoria e comercialização de pedras preciosas");

      // Elementos reais do build (fix/search-bot-head-assets): o bug anterior
      // descartava TUDO isso ao substituir o <head> inteiro pelo gerado.
      expect(res.text.match(/<meta[^>]*charset=/gi) ?? []).toHaveLength(1);
      expect(res.text).toContain('<meta name="viewport" content="width=device-width, initial-scale=1.0" />');
      expect(res.text).toContain('<link rel="icon" type="image/svg+xml" href="/favicon.svg" />');
      expect(res.text).toContain('<link rel="manifest" href="/site.webmanifest" />');
      expect(res.text).toContain('<script type="module" crossorigin src="/assets/index-aBc123.js"></script>');
      expect(res.text).toContain('<link rel="stylesheet" crossorigin href="/assets/index-aBc123.css">');
      expect(res.text).toContain('<div id="root"></div>');
    });

    it("sem shell bom disponível (nem em cache): 503 com Retry-After para o robô, nunca a página sem conteúdo", async () => {
      vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Vercel fora do ar")));

      const product = await prisma.product.create({
        data: { name: "Granada Facetada", slug: "granada-facetada", price: 450, categoryId, weightGrams: 300, sizeCm: 3 },
      });
      const slug = buildPublicSlug(product.name, product.id);

      const res = await request(app).get(`/api/preview/catalogo/${slug}`).set("User-Agent", GOOGLEBOT_UA);

      expect(res.status).toBe(503);
      expect(res.headers["x-spa-shell"]).toBe("unavailable");
      expect(res.headers["retry-after"]).toBeDefined();
      expect(res.headers["cache-control"]).toBe("no-store");
      expect(res.text).not.toContain('<div id="root">');
    });

    it("peça indisponível (inativa): mantém o HTML mínimo com noindex, sem o corpo da SPA", async () => {
      // Fetch stubado para FALHAR se for chamado: a branch de peça indisponível
      // nunca deve buscar o shell de produção (getProductionShell), mesmo para
      // robô de busca — se chamasse, este teste falharia em vez de bater na rede.
      const fetchMock = vi.fn().mockRejectedValue(new Error("getProductionShell não deveria ser chamado aqui"));
      vi.stubGlobal("fetch", fetchMock);

      const product = await prisma.product.create({
        data: { name: "Peça Vendida Bot Busca", slug: "peca-vendida-bot-busca", price: 610, categoryId, active: false },
      });
      const slug = buildPublicSlug(product.name, product.id);

      const res = await request(app).get(`/api/preview/catalogo/${slug}`).set("User-Agent", GOOGLEBOT_UA);

      expect(res.status).toBe(200);
      expect(res.text).toContain('<meta name="robots" content="noindex, follow" />');
      expect(res.text).not.toContain('<div id="root">');
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("slug não-canônico também recebe 301 (mesmo comportamento de qualquer bot)", async () => {
      const product = await prisma.product.create({
        data: { name: "Esmeralda Lapidada", slug: "esmeralda-lapidada", price: 900, categoryId },
      });
      const canonicalSlug = buildPublicSlug(product.name, product.id);

      const res = await request(app)
        .get(`/api/preview/catalogo/nome-errado-${canonicalSlug.split("-").pop()}`)
        .set("User-Agent", GOOGLEBOT_UA);

      expect(res.status).toBe(301);
      expect(res.headers.location).toBe(`${env.PUBLIC_SITE_URL}/catalogo/${canonicalSlug}`);
    });
  });

  it("cabeçalhos: Cache-Control de borda e Vary: User-Agent em toda resposta", async () => {
    const product = await prisma.product.create({
      data: { name: "Drusa de Ametista", slug: "drusa-de-ametista-4", price: 610, categoryId },
    });
    const slug = buildPublicSlug(product.name, product.id);

    const res = await request(app).get(`/api/preview/catalogo/${slug}`);

    expect(res.headers["cache-control"]).toBe("public, s-maxage=600, stale-while-revalidate=86400");
    expect(res.headers["vary"]).toBe("User-Agent");
  });
});

describe("GET /api/preview/og-image/:fileName", () => {
  it("peça disponível com foto: gera JPEG 1200x630 a partir da capa", async () => {
    const product = await prisma.product.create({
      data: { name: "Drusa de Ametista", slug: "drusa-de-ametista-2", price: 610, categoryId },
    });
    await prisma.productImage.create({
      data: { productId: product.id, url: "https://pub-x.r2.dev/foo.webp", key: "products/foo.webp", position: 0 },
    });
    mockedGetObject.mockResolvedValue(await makePortraitPhoto());

    const slug = buildPublicSlug(product.name, product.id);
    const res = await request(app).get(`/api/preview/og-image/${slug}.jpg`);

    expect(res.status).toBe(200);
    expect(res.type).toBe("image/jpeg");
    const meta = await sharp(res.body).metadata();
    expect(meta.width).toBe(1200);
    expect(meta.height).toBe(630);
  });

  it("peça sem foto cai para og-default.jpg (redirect)", async () => {
    const product = await prisma.product.create({
      data: { name: "Sem Foto", slug: "sem-foto", price: 610, categoryId },
    });
    const slug = buildPublicSlug(product.name, product.id);

    const res = await request(app).get(`/api/preview/og-image/${slug}.jpg`);

    expect(res.status).toBe(302);
    expect(res.headers.location).toContain("/og-default.jpg");
  });

  it("peça indisponível (inativa) cai para og-default.jpg mesmo tendo foto", async () => {
    const product = await prisma.product.create({
      data: { name: "Inativa Com Foto", slug: "inativa-com-foto", price: 610, categoryId, active: false },
    });
    await prisma.productImage.create({
      data: { productId: product.id, url: "https://pub-x.r2.dev/foo.webp", key: "products/foo.webp", position: 0 },
    });
    const slug = buildPublicSlug(product.name, product.id);

    const res = await request(app).get(`/api/preview/og-image/${slug}.jpg`);

    expect(res.status).toBe(302);
    expect(res.headers.location).toContain("/og-default.jpg");
    expect(mockedGetObject).not.toHaveBeenCalled();
  });

  it("sufixo sem peça correspondente cai para og-default.jpg", async () => {
    const res = await request(app).get("/api/preview/og-image/peca-inexistente-ffffff.jpg");
    expect(res.status).toBe(302);
    expect(res.headers.location).toContain("/og-default.jpg");
  });
});
