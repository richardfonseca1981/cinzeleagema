// Metatags (Open Graph/Twitter) e JSON-LD servidos pelo HTML de
// `routes/preview.routes.ts` — a página que User-Agents de bot (ver
// vercel.json) recebem no lugar da SPA normal. Dois ramos a partir do mesmo
// <head> (buildHeadMarkup): crawler de prévia social (WhatsApp,
// facebookexternalhit, Twitterbot etc., não executa JS) continua recebendo
// corpo vazio via renderPreviewHtml; robô de busca (Googlebot e equivalentes,
// ver botUserAgent.ts) passa a receber o <head> já correto por peça
// (title/description/canonical) injetado no corpo real da SPA via
// renderSearchBotHtml — revisão da premissa anterior ("o Googlebot nunca
// passa por aqui, o Google executa JS e a SPA é a fonte real"): essa
// premissa assumia que JS resolveria o SEO, mas o HTML cru idêntico entre
// peças fazia o Google escolher uma canônica arbitrária antes de renderizar
// (ver CONTEXT.md "SEO — Googlebot sem corpo canônico"). O mesmo JSON-LD
// continua também montado no FRONTEND (frontend/src/lib/jsonLd.ts,
// duplicação intencional — mesma convenção de lib/publicSlug.ts/productSlug.ts)
// e injetado via Seo.tsx, para quem chega direto na SPA (humano e qualquer
// bot que não bata no rewrite condicional do vercel.json).
import { OG_IMAGE_WIDTH, OG_IMAGE_HEIGHT } from "./ogImage";
import { mergeHeadIntoShell } from "./spaShell";

export const SITE_NAME = "Cinzel e a Gema";

// Alt genérico de og:image para Home/Catálogo (sem peça específica) — mesmo
// texto nas duas, pedido explícito do produto (ver CONTEXT.md "SEO — Rodada
// 2: og:image path").
const GENERIC_IMAGE_ALT = "Cinzel e a Gema — pedras preciosas";

// og-default.jpg (Home/Catálogo/fallback) é gerado em 1200x630 (ver
// generateOgDefaultImage.ts) e og-image por peça (ogImage.ts) também sai
// sempre em OG_IMAGE_WIDTH x OG_IMAGE_HEIGHT — por isso width/height do
// og:image é sempre o mesmo valor fixo em toda a Rodada 2, nunca lido do
// arquivo em tempo de execução.
const OG_IMAGE_TYPE = "image/jpeg";

// og:type fica sempre "website" nesta rodada — decisão explícita (ver
// CONTEXT.md "SEO — Rodada 2"): "product" exigiria manter price/availability
// sincronizados em dois formatos (OG e JSON-LD) para o mesmo dado; o preço
// real já vai em JSON-LD (Product), que é o que o Google de fato usa para
// rich results.
const OG_TYPE = "website";

export interface MetaTags {
  title: string;
  description: string;
  url: string;
  image: string;
  imageAlt: string;
  noindex: boolean;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// "</script" dentro do JSON-LD fecharia a tag prematuramente — mesma defesa
// padrão de qualquer JSON embutido em HTML (nunca ocorre com os dados reais
// da peça, mas a entrada não é validada antes daqui).
function serializeJsonLd(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

export function buildHomeMeta(siteUrl: string): MetaTags {
  return {
    title: `${SITE_NAME} — Pedras Preciosas`,
    description:
      "Cinzel e a Gema — curadoria e comercialização de pedras preciosas, com foco em qualidade e procedência.",
    url: siteUrl,
    image: `${siteUrl}/og-default.jpg`,
    imageAlt: GENERIC_IMAGE_ALT,
    noindex: false,
  };
}

export function buildCatalogMeta(siteUrl: string): MetaTags {
  return {
    title: `Catálogo de pedras preciosas — ${SITE_NAME}`,
    description:
      "Veja o catálogo completo de pedras preciosas da Cinzel e a Gema: peso, tamanho, categoria e disponibilidade de cada peça.",
    url: `${siteUrl}/catalogo`,
    image: `${siteUrl}/og-default.jpg`,
    imageAlt: GENERIC_IMAGE_ALT,
    noindex: false,
  };
}

// Mesma lógica de frontend/src/lib/format.ts formatWeightSize, duplicada de
// propósito (mesma convenção de publicSlug.ts/productSlug.ts) — aqui só
// pt-BR, já que o preview servido a crawlers (routes/preview.routes.ts) não
// tem i18n (ver CONTEXT.md "SEO — Rodada 1": idioma continua só localStorage,
// nunca visível ao Googlebot/crawlers de prévia social).
export function formatWeightSizePt(weightGrams: string | number, sizeCm: string | number): string | null {
  const grams = Number(weightGrams);
  const cm = Number(sizeCm);

  const weightLabel =
    grams > 0
      ? grams >= 1000
        ? `${(grams / 1000).toLocaleString("pt-BR", { minimumFractionDigits: 3, maximumFractionDigits: 3 })}kg`
        : `${grams.toLocaleString("pt-BR", { maximumFractionDigits: 2 })}g`
      : null;

  const sizeLabel = cm > 0 ? `${cm.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}cm` : null;

  if (!weightLabel && !sizeLabel) return null;
  return [weightLabel, sizeLabel].filter(Boolean).join(" · ");
}

export interface AvailableProductMetaInput {
  name: string;
  weightSize: string | null;
  canonicalSlug: string;
}

// Só chamada para peça elegível (ver isEligibleForSitemap) — mesmo texto de
// description do Seo.tsx do frontend (lib/format.ts + locales pt-BR "seo.product"),
// sem nenhuma afirmação sobre cor/tratamento (mesma razão da Rodada 1: ver
// CONTEXT.md, pendência enhance_color).
export function buildAvailableProductMeta(siteUrl: string, input: AvailableProductMetaInput): MetaTags {
  const url = `${siteUrl}/catalogo/${input.canonicalSlug}`;
  const description = input.weightSize
    ? `${input.name} — pedra preciosa à venda na ${SITE_NAME}. Peso e tamanho: ${input.weightSize}.`
    : `${input.name} — pedra preciosa à venda na ${SITE_NAME}.`;
  return {
    title: `${input.name} — ${SITE_NAME}`,
    description,
    url,
    // Fora de /api de propósito: frontend/public/robots.txt bloqueia /api
    // para todos os agentes (Disallow: /api), e o crawler de prévia social
    // do Facebook/WhatsApp respeita esse robots.txt ao buscar a IMAGEM do
    // og:image (requisição separada da do HTML) — com a URL antiga, o
    // Depurador do Facebook acusava "imagem corrompida" mesmo com o JPEG
    // válido. Rota antiga /api/preview/og-image/*.jpg continua respondendo
    // (ver vercel.json) só para não quebrar link já compartilhado.
    image: `${siteUrl}/og/${input.canonicalSlug}.jpg`,
    imageAlt: input.name,
    noindex: false,
  };
}

// Peça vendida/inativa/sem estoque: metatags GENÉRICAS (mesmo conteúdo da
// home), sem preço, sem Product JSON-LD — decisão do usuário (ver CONTEXT.md)
// para não promover em prévia social algo que não está mais à venda. `url`
// continua sendo a URL real da peça (é essa página que está sendo
// compartilhada), só o conteúdo é genérico.
export function buildUnavailableProductMeta(siteUrl: string, canonicalSlug: string): MetaTags {
  const home = buildHomeMeta(siteUrl);
  return { ...home, url: `${siteUrl}/catalogo/${canonicalSlug}`, noindex: true };
}

export function buildOrganizationJsonLd(siteUrl: string) {
  return {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: SITE_NAME,
    url: siteUrl,
    logo: `${siteUrl}/og-default.jpg`,
  };
}

export function buildWebsiteJsonLd(siteUrl: string) {
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: SITE_NAME,
    url: siteUrl,
  };
}

export interface BreadcrumbItem {
  name: string;
  url: string;
}

export function buildBreadcrumbJsonLd(items: BreadcrumbItem[]) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: item.name,
      item: item.url,
    })),
  };
}

export interface ProductJsonLdInput {
  name: string;
  description: string | null;
  sku: string | null;
  price: number;
  productImageUrl: string;
  canonicalUrl: string;
}

export interface ProductJsonLdDescriptionInput {
  name: string;
  categoryName: string | null;
  weightSize: string | null;
}

// `description` do Product JSON-LD: SEMPRE específica da peça (nome +
// categoria quando houver + peso/tamanho), NUNCA `product.description` em
// texto livre — hoje repete o mesmo texto de curadoria ("Curadoria
// Exclusiva – Exemplar Único") em várias peças, o que não ajuda rich
// results (Google trata como conteúdo duplicado entre peças diferentes).
// Uma linha só, sem quebra (daí o replace de \n/\r, defensivo: nome/categoria
// são texto curto de catálogo, nunca deveriam ter quebra, mas "nunca" não é
// garantido pelo schema do banco).
export function buildProductJsonLdDescription(input: ProductJsonLdDescriptionInput): string {
  const parts = [input.name, input.categoryName, input.weightSize].filter(
    (part): part is string => Boolean(part && part.trim())
  );
  return parts.join(" · ").replace(/\s*[\r\n]+\s*/g, " ");
}

// Só chamada para peça elegível — por isso `availability` é sempre InStock
// aqui: a própria elegibilidade (isEligibleForSitemap) já excluiu peça
// inativa e peça com controle de estoque zerado antes de chegar neste ponto.
// `itemCondition` é sempre NewCondition: peça única da natureza, nunca
// revendida por um dono anterior.
export function buildProductJsonLd(input: ProductJsonLdInput) {
  return {
    "@context": "https://schema.org",
    "@type": "Product",
    name: input.name,
    description: input.description ?? undefined,
    sku: input.sku ?? undefined,
    image: [input.productImageUrl],
    offers: {
      "@type": "Offer",
      url: input.canonicalUrl,
      priceCurrency: "BRL",
      price: input.price,
      availability: "https://schema.org/InStock",
      itemCondition: "https://schema.org/NewCondition",
    },
  };
}

// Conteúdo interno de <head>...</head> (sem as tags de abertura/fechamento),
// compartilhado por renderPreviewHtml (crawler de prévia social, corpo vazio)
// e renderSearchBotHtml (robô de busca, corpo real da SPA via spaShell.ts) —
// mesmo <head> nos dois casos, só o <body> em volta muda.
export function buildHeadMarkup(meta: MetaTags, jsonLd: unknown[] = []): string {
  const jsonLdScripts = jsonLd
    .map((entry) => `    <script type="application/ld+json">${serializeJsonLd(entry)}</script>`)
    .join("\n");

  return `    <meta charset="UTF-8" />
    <title>${escapeHtml(meta.title)}</title>
    <meta name="description" content="${escapeHtml(meta.description)}" />
    <link rel="canonical" href="${escapeHtml(meta.url)}" />
${meta.noindex ? '    <meta name="robots" content="noindex, follow" />\n' : ""}    <meta property="og:type" content="${OG_TYPE}" />
    <meta property="og:site_name" content="${escapeHtml(SITE_NAME)}" />
    <meta property="og:locale" content="pt_BR" />
    <meta property="og:title" content="${escapeHtml(meta.title)}" />
    <meta property="og:description" content="${escapeHtml(meta.description)}" />
    <meta property="og:url" content="${escapeHtml(meta.url)}" />
    <meta property="og:image" content="${escapeHtml(meta.image)}" />
    <meta property="og:image:secure_url" content="${escapeHtml(meta.image)}" />
    <meta property="og:image:type" content="${OG_IMAGE_TYPE}" />
    <meta property="og:image:width" content="${OG_IMAGE_WIDTH}" />
    <meta property="og:image:height" content="${OG_IMAGE_HEIGHT}" />
    <meta property="og:image:alt" content="${escapeHtml(meta.imageAlt)}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${escapeHtml(meta.title)}" />
    <meta name="twitter:description" content="${escapeHtml(meta.description)}" />
    <meta name="twitter:image" content="${escapeHtml(meta.image)}" />
${jsonLdScripts}`;
}

export function renderPreviewHtml(meta: MetaTags, jsonLd: unknown[] = []): string {
  return `<!doctype html>
<html lang="pt-BR">
  <head>
${buildHeadMarkup(meta, jsonLd)}
  </head>
  <body></body>
</html>
`;
}

// HTML real do build do frontend (ver lib/seo/spaShell.ts), com o <head>
// MESCLADO (nunca substituído por inteiro — ver mergeHeadIntoShell): os
// elementos de SEO do shell (title/description genéricos do index.html) são
// trocados pelos desta peça; tudo o mais do <head> (charset, viewport,
// favicon/manifest, <script type="module">, <link rel="stylesheet"> etc.) e
// todo o <body> (<div id="root">, scripts) ficam intactos — o robô de busca
// executa a SPA normalmente a partir de um <head> já correto na primeira
// resposta.
export function renderSearchBotHtml(meta: MetaTags, jsonLd: unknown[], shellHtml: string): string {
  return mergeHeadIntoShell(shellHtml, buildHeadMarkup(meta, jsonLd));
}
