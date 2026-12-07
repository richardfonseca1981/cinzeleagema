import { Router, type Response } from "express";
import { prisma } from "../lib/prisma";
import { asyncHandler } from "../utils/asyncHandler";
import { env } from "../lib/env";
import { getObject } from "../lib/r2";
import { extractIdSuffix, pickProductBySuffixMatch, buildPublicSlug } from "../lib/publicSlug";
import { isEligibleForSitemap } from "../lib/sitemapEligibility";
import { resolveTitle } from "../lib/catalog/content";
import {
  buildAvailableProductMeta,
  buildBreadcrumbJsonLd,
  buildCatalogMeta,
  buildHomeMeta,
  buildOrganizationJsonLd,
  buildProductJsonLd,
  buildProductJsonLdDescription,
  buildUnavailableProductMeta,
  buildWebsiteJsonLd,
  formatWeightSizePt,
  renderPreviewHtml,
  renderSearchBotHtml,
} from "../lib/seo/meta";
import { renderProductOgImage } from "../lib/seo/ogImage";
import { isSearchEngineBot } from "../lib/seo/botUserAgent";
import { getProductionShell } from "../lib/seo/spaShell";

// HTML servido SÓ a User-Agents de bot, via rewrite condicionado por
// User-Agent no `vercel.json` (nunca visto por um navegador comum — ver
// lib/seo/botUserAgent.ts). Dois ramos a partir daqui: crawler de prévia
// social (WhatsApp, Twitterbot, facebookexternalhit etc.) recebe o HTML
// mínimo de sempre (renderPreviewHtml, corpo vazio); robô de busca
// (Googlebot e equivalentes) recebe o mesmo <head> injetado no corpo real da
// SPA (renderSearchBotHtml + spaShell.ts) — ver lib/seo/meta.ts.
export const previewRouter = Router();

const PREVIEW_CACHE_CONTROL = "public, s-maxage=600, stale-while-revalidate=86400";

// "Vary: User-Agent" garante que um CDN/proxy intermediário nunca sirva esta
// resposta (pensada para bot) a um navegador comum a partir do mesmo cache —
// o rewrite do vercel.json já varia a resposta por essa mesma condição no
// edge da Vercel, mas a resposta do backend declara isso explicitamente para
// qualquer camada de cache entre os dois (ou um `curl` manual testando a
// rota direto). Cache-Control já existia (s-maxage=600/swr=86400) desde a
// Rodada 2 — mesmo valor mantido, só com o Vary adicionado.
function setPreviewHeaders(res: Response): void {
  res.set("Cache-Control", PREVIEW_CACHE_CONTROL);
  res.set("Vary", "User-Agent");
}

// Segundos de Retry-After na resposta 503 quando não há shell bom nem em
// cache (ver lib/seo/spaShell.ts, status "unavailable") — curto de propósito:
// a próxima tentativa do robô (ou a renovação em segundo plano já disparada
// por getProductionShell) deve achar o cache recuperado rapidamente.
const SHELL_UNAVAILABLE_RETRY_AFTER_SECONDS = 30;

const PRODUCT_INCLUDE = { images: { orderBy: { position: "asc" as const } }, category: true };

previewRouter.get(
  "/",
  asyncHandler(async (_req, res) => {
    const meta = buildHomeMeta(env.PUBLIC_SITE_URL);
    const html = renderPreviewHtml(meta, [buildOrganizationJsonLd(env.PUBLIC_SITE_URL), buildWebsiteJsonLd(env.PUBLIC_SITE_URL)]);
    setPreviewHeaders(res);
    res.type("html").send(html);
  })
);

previewRouter.get(
  "/catalogo",
  asyncHandler(async (_req, res) => {
    const meta = buildCatalogMeta(env.PUBLIC_SITE_URL);
    const breadcrumb = buildBreadcrumbJsonLd([
      { name: "Home", url: env.PUBLIC_SITE_URL },
      { name: "Catálogo", url: meta.url },
    ]);
    const html = renderPreviewHtml(meta, [breadcrumb]);
    setPreviewHeaders(res);
    res.type("html").send(html);
  })
);

// Mesma busca por SUFIXO do id de product.routes.ts (GET /by-slug/:slugComId)
// — atende slug novo e URL antiga (cuid puro) sem distinguir formato.
previewRouter.get(
  "/catalogo/:slugComId",
  asyncHandler(async (req, res) => {
    const suffix = extractIdSuffix(req.params.slugComId);
    const candidates = await prisma.product.findMany({
      where: { id: { endsWith: suffix } },
      include: PRODUCT_INCLUDE,
    });
    const product = pickProductBySuffixMatch(candidates, req.params.slugComId);

    if (!product) {
      res.status(404);
      setPreviewHeaders(res);
      res.type("html").send(renderPreviewHtml(buildUnavailableProductMeta(env.PUBLIC_SITE_URL, req.params.slugComId)));
      return;
    }

    const canonicalSlug = buildPublicSlug(product.name, product.id);

    // Slug da URL diferente do canônico atual (link antigo por cuid puro, ou
    // peça renomeada depois do link ser compartilhado/indexado) — 301 de
    // verdade para o bot consolidar na URL certa, em vez de depender do
    // `navigate(..., { replace: true })` client-side da SPA (ProductDetail.tsx),
    // que um bot não segue como sinal de redirecionamento (ver CONTEXT.md
    // "SEO — Googlebot sem corpo canônico": é um dos fatores que levava o
    // Google a escolher uma canônica arbitrária entre URLs da mesma peça).
    if (req.params.slugComId.toLowerCase() !== canonicalSlug) {
      setPreviewHeaders(res);
      res.redirect(301, `${env.PUBLIC_SITE_URL}/catalogo/${canonicalSlug}`);
      return;
    }

    const available = isEligibleForSitemap(product);

    if (!available) {
      // Peça indisponível/inelegível: mantém o HTML mínimo de sempre com
      // noindex, para QUALQUER User-Agent (bot de prévia social ou robô de
      // busca) — não ganha o corpo real da SPA, só a peça disponível abaixo
      // ganha esse tratamento.
      const meta = buildUnavailableProductMeta(env.PUBLIC_SITE_URL, canonicalSlug);
      setPreviewHeaders(res);
      res.type("html").send(renderPreviewHtml(meta));
      return;
    }

    const name = resolveTitle(product, "pt");
    const weightSize = formatWeightSizePt(Number(product.weightGrams), Number(product.sizeCm));
    const meta = buildAvailableProductMeta(env.PUBLIC_SITE_URL, { name, weightSize, canonicalSlug });

    const breadcrumb = buildBreadcrumbJsonLd([
      { name: "Home", url: env.PUBLIC_SITE_URL },
      { name: "Catálogo", url: `${env.PUBLIC_SITE_URL}/catalogo` },
      { name, url: meta.url },
    ]);

    // Preço null = "Consulte o valor" (nunca entra em carrinho/total, ver
    // product.routes.ts) — sem um preço real não há Offer/price para
    // prometer ao Google, então a peça ganha só breadcrumb, sem Product
    // JSON-LD (evita um <Offer> inventado ou ausente onde o schema exige).
    const jsonLd: unknown[] = [breadcrumb];
    if (product.price !== null) {
      const cover = product.images[0];
      jsonLd.push(
        buildProductJsonLd({
          name,
          description: buildProductJsonLdDescription({ name, categoryName: product.category?.name ?? null, weightSize }),
          sku: product.sku,
          price: Number(product.price),
          productImageUrl: cover?.url ?? meta.image,
          canonicalUrl: meta.url,
        })
      );
    }

    // Robô de busca (Googlebot e equivalentes, ver botUserAgent.ts): o mesmo
    // <head> acima, injetado no corpo real da SPA (lib/seo/spaShell.ts) —
    // ele executa JS, então passa a receber tudo que precisa já na primeira
    // resposta. Crawler de prévia social (WhatsApp/Twitter/etc., não executa
    // JS) mantém o HTML mínimo de sempre, sem mudança.
    if (isSearchEngineBot(req.headers["user-agent"])) {
      const shell = await getProductionShell();
      res.set("X-Spa-Shell", shell.status);

      // Nunca serve o corpo vazio/degradado a um robô de busca (ver
      // CONTEXT.md "SPA shell — fallback degradado atingia o Googlebot"):
      // sem shell bom nem em cache (nem fresco, nem dentro da retenção
      // longa de 24h), responde 503 com Retry-After curto em vez de uma
      // página sem <script>/<link> de asset — o robô tenta de novo depois,
      // e não há risco de o Google indexar uma página vazia nesse meio-tempo.
      if (shell.status === "unavailable") {
        res.set("Cache-Control", "no-store");
        res.set("Retry-After", String(SHELL_UNAVAILABLE_RETRY_AFTER_SECONDS));
        res.status(503).type("html").send("<!doctype html><title>Temporariamente indisponível</title>");
        return;
      }

      setPreviewHeaders(res);
      res.type("html").send(renderSearchBotHtml(meta, jsonLd, shell.html));
      return;
    }

    setPreviewHeaders(res);
    res.type("html").send(renderPreviewHtml(meta, jsonLd));
  })
);

// og:image/twitter:image por peça (ver buildAvailableProductMeta) — derivado
// sob demanda da foto de capa (primeira por posição), nunca gravado no R2:
// o tráfego de crawler de prévia social é baixo e gerar na hora evita mais
// um objeto para limpar depois (mesma preocupação já registrada para outros
// derivados em CONTEXT.md "Tratamento de foto"/"autoFit").
previewRouter.get(
  "/og-image/:fileName",
  asyncHandler(async (req, res) => {
    const slugComId = req.params.fileName.replace(/\.jpe?g$/i, "");
    const suffix = extractIdSuffix(slugComId);
    const candidates = await prisma.product.findMany({
      where: { id: { endsWith: suffix } },
      include: PRODUCT_INCLUDE,
    });
    const product = pickProductBySuffixMatch(candidates, slugComId);
    const cover = product?.images[0];

    // Peça não encontrada/indisponível/sem foto: cai para o og:image estático
    // da home (mesmo arquivo usado por buildHomeMeta/buildUnavailableProductMeta)
    // em vez de devolver erro — um <meta property="og:image"> quebrado é pior
    // para a prévia social do que mostrar a logo genérica.
    if (!product || !cover || !isEligibleForSitemap(product)) {
      res.redirect(302, `${env.PUBLIC_SITE_URL}/og-default.jpg`);
      return;
    }

    try {
      const source = await getObject(cover.key);
      const jpeg = await renderProductOgImage(source);
      res.set("Cache-Control", "public, s-maxage=3600, stale-while-revalidate=86400");
      res.type("jpeg").send(jpeg);
    } catch {
      // Foto corrompida/formato inesperado/R2 fora do ar: mesma rede de
      // segurança acima, nunca um 500 para o crawler.
      res.redirect(302, `${env.PUBLIC_SITE_URL}/og-default.jpg`);
    }
  })
);
