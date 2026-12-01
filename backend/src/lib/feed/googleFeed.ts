import { resolveBodyText, resolveTitle } from "../catalog/content";
import { buildPublicSlug } from "../publicSlug";
import { formatWeightSizePt } from "../seo/meta";
import { escapeXml } from "../xml";
import { evaluateFeedEligibility, type FeedEligibilityInput } from "./feedEligibility";
import { GOOGLE_PRODUCT_CATEGORY_BY_CATEGORY_SLUG } from "./googleProductCategoryMap";
import { computeShipment, type ShipmentItem } from "../shipping/shipment";
import { fullShipmentConfig } from "../shipping/shipmentConfig";
import type { ShippingBox } from "../shipping/types";

// Sem marca própria por peça (cada peça é um item único, não industrializado
// — ver CONTEXT.md) — "brand" do Google é preenchido com o nome da loja,
// prática padrão para produto não industrializado/sem marca de fábrica.
const BRAND_NAME = "Cinzel e a Gema";

// Limite documentado do Google para <g:additional_image_link>: até 10 URLs
// além da principal (<g:image_link>).
const MAX_ADDITIONAL_IMAGES = 10;

export interface FeedCategory {
  slug: string;
  name: string;
}

export interface FeedSubcategory {
  name: string;
}

export interface FeedProduct extends FeedEligibilityInput {
  weightGrams: unknown; // Decimal do Prisma ou já convertido — 0 = "não informado".
  sizeCm: unknown; // Decimal do Prisma ou já convertido — 0 = "não informado".
  category: FeedCategory | null;
  subcategory: FeedSubcategory | null;
  // Medidas reais (opcionais, feat/frete-caixa-por-peca) — mesmo shape de
  // ShipmentItem (lib/shipping/shipment.ts), usadas só pra decidir o
  // shipping_label (ver resolveShippingLabel abaixo), nunca pra outro campo.
  realLengthCm: unknown;
  realWidthCm: unknown;
  realHeightCm: unknown;
}

export interface FeedItem {
  id: string;
  title: string;
  description: string;
  link: string;
  imageLink: string;
  additionalImageLinks: string[];
  priceBRL: number;
  weightKg: number | null;
  productLengthCm: number | null;
  productType: string | null;
  googleProductCategory: string | null;
  customLabel0: string | null;
  // feat/feed-shipping-label: "caixa_g2"/"caixa_g3"/"caixa_g4"/"caixa_m"/
  // "a_combinar" — TODA peça tem exatamente um (nunca null, ver CONTEXT.md:
  // decisão de não deixar nenhuma peça sem label, pra nenhuma tabela "todos
  // os produtos" do Merchant Center se sobrepor às tabelas por label).
  shippingLabel: ShippingLabel;
}

function truncate(value: string, maxLength: number): string {
  return value.length > maxLength ? value.slice(0, maxLength) : value;
}

// Mesmo formato de tamanho já usado no site (frontend/src/lib/format.ts
// formatWeightSize / backend/src/lib/seo/meta.ts formatWeightSizePt): número
// + "cm" SEM espaço entre os dois, separador decimal pt-BR. Duplicado de
// propósito aqui (mesma convenção de publicSlug.ts/productSlug.ts — nunca
// importar essa formatação entre camadas) porque o título do feed precisa só
// do tamanho (a descrição usa formatWeightSizePt, que já combina peso+tamanho).
function formatSizeCmPt(cm: number): string {
  return `${cm.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}cm`;
}

// Acrescenta a medida ao título quando houver `sizeCm` real (> 0) — "Título –
// 10cm". Sem medida, devolve o título como veio (nunca inventa "– 0cm").
function appendSizeToTitle(title: string, sizeCmNumber: number): string {
  return sizeCmNumber > 0 ? `${title} – ${formatSizeCmPt(sizeCmNumber)}` : title;
}

// Primeira linha da descrição: nome + peso/tamanho REAIS (formatWeightSizePt
// já combina os dois com " · ", omitindo o que for 0 — nunca inventa dado
// que a peça não tem). Sem peso nem tamanho, a linha é só o nome (nada a
// acrescentar).
function buildDescriptionLeadLine(baseTitle: string, weightGramsNumber: number, sizeCmNumber: number): string {
  const weightSize = formatWeightSizePt(weightGramsNumber, sizeCmNumber);
  return weightSize ? `${baseTitle} – ${weightSize}` : baseTitle;
}

export type ShippingLabel = "caixa_m" | "caixa_g2" | "caixa_g3" | "caixa_g4" | "a_combinar";

function sameBox(a: ShippingBox, b: ShippingBox): boolean {
  return a.lengthCm === b.lengthCm && a.widthCm === b.widthCm && a.heightCm === b.heightCm;
}

// Rótulo de cada posição de config.extraBoxes, na mesma ordem em que
// getExtraShipmentBoxes() as monta (G2, G3, G4) — ver shipment.ts.
const EXTRA_BOX_LABELS = ["caixa_g2", "caixa_g3", "caixa_g4"] as const;

// shipping_label do Merchant Center (feat/feed-shipping-label, DECISÃO: toda
// peça tem exatamente 1 label, nunca zero — ver CONTEXT.md. Com peça de
// caixa M sem label, uma tabela "todos os produtos" cadastrada no painel
// pra cobrir essas peças se sobreporia às tabelas de G2/G3/G4, e o Google
// usa a MENOR tarifa quando mais de uma tabela se aplica à mesma peça).
// Reaproveita a MESMA função real de escolha de caixa do backend
// (computeShipment), como um pedido de 1 peça, quantidade 1 — nunca
// reimplementa a regra de M/G2/G3/G4 aqui.
//  - cabe em M (regra do cubo de sempre, com ou sem medida real) ->
//    "caixa_m" (label próprio — mantém a MESMA tabela de frete atual, por
//    região, só que agora restrita a este label no painel);
//  - cabe em G2/G3/G4 (medidas reais + folga) -> o label correspondente;
//  - não cabe em nenhuma (over_limits) OU faltam peso/tamanho
//    (incomplete_product_data) -> "a_combinar" (nos dois casos não há
//    frete calculável pra essa peça isolada, mesmo resultado prático).
export function resolveShippingLabel(product: {
  weightGrams: number;
  sizeCm: number;
  realLengthCm: number | null;
  realWidthCm: number | null;
  realHeightCm: number | null;
}): ShippingLabel {
  const config = fullShipmentConfig();
  const item: ShipmentItem = {
    weightGrams: product.weightGrams,
    sizeCm: product.sizeCm,
    quantity: 1,
    unitPriceBRL: 0, // irrelevante pra escolha de caixa — só entra no seguro, não lido aqui.
    realLengthCm: product.realLengthCm,
    realWidthCm: product.realWidthCm,
    realHeightCm: product.realHeightCm,
  };

  const result = computeShipment([item], config);
  if (!result.ok) return "a_combinar";

  const { box: chosenBox } = result.shipment;
  if (sameBox(chosenBox, config.box)) return "caixa_m";

  const extraBoxes = config.extraBoxes ?? [];
  const tierIndex = extraBoxes.findIndex((tier) => sameBox(chosenBox, tier.box));
  return tierIndex >= 0 ? EXTRA_BOX_LABELS[tierIndex] ?? "caixa_m" : "caixa_m";
}

// Única função que decide o CONTEÚDO de um item do feed a partir de uma
// peça já elegível (ver evaluateFeedEligibility) — nunca filtra de novo
// aqui, só transforma. Chamador garante que só passa peças elegíveis
// (buildFeedItems abaixo faz esse filtro).
export function buildFeedItem(product: FeedProduct, siteUrl: string): FeedItem {
  const base = siteUrl.replace(/\/+$/, "");
  const baseTitle = resolveTitle(product, "pt");
  const body = resolveBodyText(product, "pt", baseTitle);
  const slug = buildPublicSlug(product.name, product.id);

  const [cover, ...rest] = product.images;

  const weightGramsNumber = Number(product.weightGrams);
  const weightKg = weightGramsNumber > 0 ? weightGramsNumber / 1000 : null;
  const sizeCmNumber = Number(product.sizeCm);
  const title = appendSizeToTitle(baseTitle, sizeCmNumber);

  const categorySlug = product.category?.slug ?? null;
  const categoryMapping = categorySlug ? GOOGLE_PRODUCT_CATEGORY_BY_CATEGORY_SLUG[categorySlug] ?? null : null;

  const productType = product.category
    ? product.subcategory
      ? `${product.category.name} > ${product.subcategory.name}`
      : product.category.name
    : null;

  // Linha inicial com os dados reais (nome + peso/tamanho), seguida do texto
  // já resolvido (identificação ou description própria) — sem corpo próprio
  // (`body` null), a descrição é só a linha inicial, nunca repete o nome de
  // novo como "corpo".
  const leadLine = buildDescriptionLeadLine(baseTitle, weightGramsNumber, sizeCmNumber);
  const description = body?.text ? `${leadLine}\n\n${body.text}` : leadLine;

  const shippingLabel = resolveShippingLabel({
    weightGrams: weightGramsNumber,
    sizeCm: sizeCmNumber,
    realLengthCm: product.realLengthCm !== null ? Number(product.realLengthCm) : null,
    realWidthCm: product.realWidthCm !== null ? Number(product.realWidthCm) : null,
    realHeightCm: product.realHeightCm !== null ? Number(product.realHeightCm) : null,
  });

  return {
    id: product.id,
    title: truncate(title, 150),
    description: truncate(description, 5000),
    link: `${base}/catalogo/${slug}`,
    imageLink: cover.url,
    additionalImageLinks: rest.slice(0, MAX_ADDITIONAL_IMAGES).map((image) => image.url),
    priceBRL: Number(product.price),
    weightKg,
    // `Product.sizeCm` é UMA medida só (não há length/width/height
    // separados no schema — ver CONTEXT.md) — mapeada só para
    // `product_length` (nunca inventa product_width/product_height sem
    // dado real, ver render abaixo).
    productLengthCm: sizeCmNumber > 0 ? sizeCmNumber : null,
    productType,
    googleProductCategory: categoryMapping?.path ?? null,
    customLabel0: categorySlug,
    shippingLabel,
  };
}

// Filtra pela regra de elegibilidade (evaluateFeedEligibility) e monta os
// itens das peças que sobraram — espelha buildSitemapUrls (lib/sitemap.ts).
export function buildFeedItems(products: FeedProduct[], siteUrl: string): FeedItem[] {
  return products.filter((p) => evaluateFeedEligibility(p).eligible).map((p) => buildFeedItem(p, siteUrl));
}

function renderItemXml(item: FeedItem): string {
  const additionalImages = item.additionalImageLinks
    .map((url) => `    <g:additional_image_link>${escapeXml(url)}</g:additional_image_link>`)
    .join("\n");

  const lines = [
    "  <item>",
    `    <g:id>${escapeXml(item.id)}</g:id>`,
    `    <title>${escapeXml(item.title)}</title>`,
    `    <description>${escapeXml(item.description)}</description>`,
    `    <link>${escapeXml(item.link)}</link>`,
    `    <g:image_link>${escapeXml(item.imageLink)}</g:image_link>`,
    ...(additionalImages ? [additionalImages] : []),
    "    <g:availability>in stock</g:availability>",
    `    <g:price>${item.priceBRL.toFixed(2)} BRL</g:price>`,
    "    <g:condition>new</g:condition>",
    `    <g:brand>${escapeXml(BRAND_NAME)}</g:brand>`,
    "    <g:identifier_exists>false</g:identifier_exists>",
    ...(item.googleProductCategory ? [`    <g:google_product_category>${escapeXml(item.googleProductCategory)}</g:google_product_category>`] : []),
    ...(item.productType ? [`    <g:product_type>${escapeXml(item.productType)}</g:product_type>`] : []),
    ...(item.customLabel0 ? [`    <g:custom_label_0>${escapeXml(item.customLabel0)}</g:custom_label_0>`] : []),
    // shipping_label (feat/feed-shipping-label) — emitido em TODO item, sem
    // condicional: toda peça tem exatamente 1 label (ver resolveShippingLabel
    // e CONTEXT.md), nunca fica de fora pra nenhuma tabela "todos os
    // produtos" do painel se sobrepor às tabelas por label.
    `    <g:shipping_label>${escapeXml(item.shippingLabel)}</g:shipping_label>`,
    ...(item.weightKg !== null ? [`    <g:shipping_weight>${item.weightKg.toFixed(3)} kg</g:shipping_weight>`] : []),
    // product_length/product_weight (atributos do Google, confirmados na
    // especificação oficial — support.google.com/merchants/answer/11018531,
    // formato "número espaço unidade") medem a peça em si, diferente de
    // shipping_weight (pensado pra cotação de frete) — mas como só há um
    // peso real cadastrado, o mesmo valor serve aos dois sem inventar nada.
    // product_width/product_height NUNCA são emitidos: o schema só guarda
    // uma medida (sizeCm), não há dado real pra eles.
    ...(item.productLengthCm !== null ? [`    <g:product_length>${item.productLengthCm.toFixed(1)} cm</g:product_length>`] : []),
    ...(item.weightKg !== null ? [`    <g:product_weight>${item.weightKg.toFixed(3)} kg</g:product_weight>`] : []),
    "  </item>",
  ];

  return lines.join("\n");
}

export function renderGoogleFeedXml(items: FeedItem[], siteUrl: string): string {
  const base = siteUrl.replace(/\/+$/, "");
  const itemsXml = items.map(renderItemXml).join("\n");

  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">\n` +
    `<channel>\n` +
    `  <title>${escapeXml(BRAND_NAME)}</title>\n` +
    `  <link>${escapeXml(base)}</link>\n` +
    `  <description>Catálogo de pedras e cristais únicos — ${escapeXml(BRAND_NAME)}</description>\n` +
    `${itemsXml}\n` +
    `</channel>\n` +
    `</rss>\n`
  );
}
