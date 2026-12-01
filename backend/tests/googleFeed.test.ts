import { describe, expect, it } from "vitest";
import { buildFeedItem, buildFeedItems, renderGoogleFeedXml, type FeedProduct } from "../src/lib/feed/googleFeed";

function product(overrides: Partial<FeedProduct> = {}): FeedProduct {
  return {
    id: "cmxxxxxxxxxxa1b2c3",
    name: "Ametista Bruta",
    nameEn: null,
    sku: "SKU-1",
    description: null,
    descriptionEn: null,
    identificationPt: null,
    identificationEn: null,
    price: 1500,
    active: true,
    trackStock: false,
    stockQty: null,
    weightGrams: 0,
    sizeCm: 0,
    realLengthCm: null,
    realWidthCm: null,
    realHeightCm: null,
    images: [{ url: "https://pub-r2.example.com/foto1.webp" }],
    category: { slug: "pedras-brutas", name: "Pedras Brutas" },
    subcategory: null,
    ...overrides,
  };
}

const SITE_URL = "https://www.cinzeleagema.com.br";

describe("buildFeedItem", () => {
  it("monta o item com link canônico (sem UTM) usando o slug público", () => {
    const item = buildFeedItem(product({ id: "cm-base-id-a1b2c3", name: "Ametista Bruta" }), SITE_URL);
    expect(item.link).toBe("https://www.cinzeleagema.com.br/catalogo/ametista-bruta-a1b2c3");
    expect(item.link).not.toContain("utm_");
    expect(item.link).not.toContain("?");
  });

  it("imagem principal é a primeira (posição 0) e as demais vão para additionalImageLinks", () => {
    const item = buildFeedItem(
      product({
        images: [{ url: "https://r2/foto-capa.webp" }, { url: "https://r2/foto-2.webp" }, { url: "https://r2/foto-3.webp" }],
      }),
      SITE_URL
    );
    expect(item.imageLink).toBe("https://r2/foto-capa.webp");
    expect(item.additionalImageLinks).toEqual(["https://r2/foto-2.webp", "https://r2/foto-3.webp"]);
  });

  it("limita additionalImageLinks a 10 fotos (limite documentado do Google)", () => {
    const images = Array.from({ length: 15 }, (_, i) => ({ url: `https://r2/foto-${i}.webp` }));
    const item = buildFeedItem(product({ images }), SITE_URL);
    expect(item.additionalImageLinks).toHaveLength(10);
  });

  it("com sizeCm > 0, acrescenta a medida ao final do título no formato já usado no site ('– 10cm')", () => {
    const item = buildFeedItem(product({ name: "Ametista Bruta", sizeCm: 10 }), SITE_URL);
    expect(item.title).toBe("Ametista Bruta – 10cm");
  });

  it("sem sizeCm (0 = não informado), mantém o título atual sem sufixo", () => {
    const item = buildFeedItem(product({ name: "Ametista Bruta", sizeCm: 0 }), SITE_URL);
    expect(item.title).toBe("Ametista Bruta");
  });

  it("medida com casa decimal usa vírgula (pt-BR), mesma convenção do site", () => {
    const item = buildFeedItem(product({ name: "Citrino", sizeCm: 12.5 }), SITE_URL);
    expect(item.title).toBe("Citrino – 12,5cm");
  });

  it("título + medida respeita o limite de 150 caracteres do Google", () => {
    const longName = "A".repeat(145);
    const item = buildFeedItem(product({ name: longName, sizeCm: 10 }), SITE_URL);
    expect(item.title.length).toBeLessThanOrEqual(150);
  });

  it("descrição começa com nome + peso/tamanho reais, mesmo quando o título já tem o sufixo de medida", () => {
    const item = buildFeedItem(
      product({ name: "Ametista Bruta", sizeCm: 10, weightGrams: 250, description: "Peça rara, lapidação exclusiva.", identificationPt: null }),
      SITE_URL
    );
    expect(item.description.startsWith("Ametista Bruta – 250g · 10cm\n\n")).toBe(true);
    expect(item.description).toContain("Peça rara, lapidação exclusiva.");
  });

  it("sem peso nem tamanho, a linha inicial da descrição é só o nome (não inventa '· 0cm')", () => {
    const item = buildFeedItem(product({ name: "Ametista Bruta", weightGrams: 0, sizeCm: 0, description: "Texto próprio." }), SITE_URL);
    expect(item.description.startsWith("Ametista Bruta\n\n")).toBe(true);
    expect(item.description).not.toContain("0cm");
    expect(item.description).not.toContain("0g");
  });

  it("sem description/identificação própria (body null), a descrição é só a linha inicial — não duplica o nome", () => {
    const item = buildFeedItem(
      product({ name: "Ametista Bruta", sizeCm: 10, weightGrams: 250, description: null, identificationPt: null }),
      SITE_URL
    );
    expect(item.description).toBe("Ametista Bruta – 250g · 10cm");
  });

  it("preço formatado como número decimal + ' BRL'", () => {
    const item = buildFeedItem(product({ price: 1234 }), SITE_URL);
    expect(item.priceBRL).toBe(1234);
  });

  it("peso em gramas > 0 é convertido para kg; peso 0 ('não informado') vira null", () => {
    expect(buildFeedItem(product({ weightGrams: 250 }), SITE_URL).weightKg).toBeCloseTo(0.25);
    expect(buildFeedItem(product({ weightGrams: 0 }), SITE_URL).weightKg).toBeNull();
  });

  it("productLengthCm vem de sizeCm > 0; sizeCm 0 ('não informado') vira null — nunca inventa product_width/product_height", () => {
    expect(buildFeedItem(product({ sizeCm: 10 }), SITE_URL).productLengthCm).toBe(10);
    expect(buildFeedItem(product({ sizeCm: 0 }), SITE_URL).productLengthCm).toBeNull();
  });


  it("product_type combina categoria e subcategoria; sem subcategoria usa só a categoria", () => {
    const withSub = buildFeedItem(
      product({ category: { slug: "pedras-brutas", name: "Pedras Brutas" }, subcategory: { name: "Pedras Exclusivas" } }),
      SITE_URL
    );
    expect(withSub.productType).toBe("Pedras Brutas > Pedras Exclusivas");

    const withoutSub = buildFeedItem(product({ subcategory: null }), SITE_URL);
    expect(withoutSub.productType).toBe("Pedras Brutas");

    const withoutCategory = buildFeedItem(product({ category: null, subcategory: null }), SITE_URL);
    expect(withoutCategory.productType).toBeNull();
  });

  it("google_product_category vem do mapa por slug de categoria; categoria sem mapeamento fica null", () => {
    const mapped = buildFeedItem(product({ category: { slug: "pedras-brutas", name: "Pedras Brutas" } }), SITE_URL);
    expect(mapped.googleProductCategory).toContain("Loose Stones");

    const unmapped = buildFeedItem(product({ category: { slug: "categoria-inexistente", name: "X" } }), SITE_URL);
    expect(unmapped.googleProductCategory).toBeNull();

    const noCategory = buildFeedItem(product({ category: null }), SITE_URL);
    expect(noCategory.googleProductCategory).toBeNull();
  });

  // As 7 categorias reais de produção (ver auditoria 2026-11-27 ->
  // googleProductCategoryMap.ts): confere que CADA slug real do site resulta
  // exatamente no google_product_category esperado — detecta regressão se
  // alguém reordenar/remover uma entrada do mapa.
  it.each([
    ["pedras-brutas", "Arts & Entertainment > Hobbies & Creative Arts > Arts & Crafts > Art & Crafting Materials > Embellishments & Trims > Loose Stones"],
    ["pedras-polidas", "Arts & Entertainment > Hobbies & Creative Arts > Arts & Crafts > Art & Crafting Materials > Embellishments & Trims > Loose Stones"],
    ["capelas", "Home & Garden > Decor"],
    ["esferas", "Home & Garden > Decor"],
    ["obeliscos", "Home & Garden > Decor > Artwork > Sculptures & Statues"],
    ["esculturas", "Home & Garden > Decor > Artwork > Sculptures & Statues"],
    ["joias", "Apparel & Accessories > Jewelry"],
  ])("slug real '%s' -> google_product_category '%s'", (slug, expectedPath) => {
    const item = buildFeedItem(product({ category: { slug, name: slug } }), SITE_URL);
    expect(item.googleProductCategory).toBe(expectedPath);
  });

  it("título e descrição truncados nos limites do Google (150 / 5000)", () => {
    const longName = "A".repeat(200);
    const longDescription = "B".repeat(6000);
    const item = buildFeedItem(product({ name: longName, description: longDescription }), SITE_URL);
    expect(item.title.length).toBeLessThanOrEqual(150);
    expect(item.description.length).toBeLessThanOrEqual(5000);
  });

  it("sem description própria, cai para o título (nunca manda <description> vazia)", () => {
    const item = buildFeedItem(product({ description: null, identificationPt: null }), SITE_URL);
    expect(item.description).toBe(item.title);
  });
});

// feat/feed-shipping-label: shippingLabel reaproveita a MESMA função real de
// escolha de caixa do backend (computeShipment, via resolveShippingLabel) —
// usa os valores padrão de lib/env.ts (M 40x30x25, G2 50x30x25, G3 65x45x25,
// G4 70x40x30, folga 5cm), já que o .env de teste não sobrescreve
// SHIPPING_BOX_*. DECISÃO: toda peça tem exatamente 1 label (nunca null) —
// caixa M tem label próprio "caixa_m", não fica sem nenhum.
describe("buildFeedItem — shippingLabel", () => {
  it("peça com 3 medidas reais que só cabe em G2 (40x20x14, capela C13 real) -> 'caixa_g2'", () => {
    const item = buildFeedItem(
      product({ sizeCm: 40, weightGrams: 8500, realLengthCm: 40, realWidthCm: 20, realHeightCm: 14 }),
      SITE_URL
    );
    expect(item.shippingLabel).toBe("caixa_g2");
  });

  it("peça com 3 medidas reais que só cabe em G3 (54x23x10, capela C34 real) -> 'caixa_g3'", () => {
    const item = buildFeedItem(
      product({ sizeCm: 54, weightGrams: 12100, realLengthCm: 54, realWidthCm: 23, realHeightCm: 10 }),
      SITE_URL
    );
    expect(item.shippingLabel).toBe("caixa_g3");
  });

  it("peça com 3 medidas reais que só cabe em G4 (52x24x16, capela C18 real) -> 'caixa_g4'", () => {
    const item = buildFeedItem(
      product({ sizeCm: 52, weightGrams: 18100, realLengthCm: 52, realWidthCm: 24, realHeightCm: 16 }),
      SITE_URL
    );
    expect(item.shippingLabel).toBe("caixa_g4");
  });

  it("peça de caixa M, mesmo com as 3 medidas reais presentes, tem label próprio 'caixa_m' (toda peça tem exatamente 1 label)", () => {
    const item = buildFeedItem(
      product({ sizeCm: 21, weightGrams: 2300, realLengthCm: 21, realWidthCm: 16, realHeightCm: 7 }),
      SITE_URL
    );
    expect(item.shippingLabel).toBe("caixa_m");
  });

  it("peça pequena, sem nenhuma medida real cadastrada, tem label 'caixa_m' (cabe em M pelo cubo de sempre)", () => {
    const item = buildFeedItem(product({ sizeCm: 10, weightGrams: 250 }), SITE_URL);
    expect(item.shippingLabel).toBe("caixa_m");
  });

  it("C47 (41x50x10, com as 3 medidas reais) não cabe em NENHUMA caixa -> 'a_combinar'", () => {
    const item = buildFeedItem(
      product({ sizeCm: 41, weightGrams: 12400, realLengthCm: 41, realWidthCm: 50, realHeightCm: 10 }),
      SITE_URL
    );
    expect(item.shippingLabel).toBe("a_combinar");
  });

  it("peça sem medidas reais e sizeCm > 25 (ex.: obelisco) -> 'a_combinar' (over_limits, sem como testar G2/G3/G4)", () => {
    const item = buildFeedItem(product({ sizeCm: 62, weightGrams: 15780 }), SITE_URL);
    expect(item.shippingLabel).toBe("a_combinar");
  });
});

describe("buildFeedItems", () => {
  it("filtra peças não elegíveis (reaproveita evaluateFeedEligibility) e só monta item das elegíveis", () => {
    const eligible = product({ id: "cm-ok-a1b2c3" });
    const inactive = product({ id: "cm-off-b2c3d4", active: false });
    const noPrice = product({ id: "cm-off-c3d4e5", price: null });
    const noPhoto = product({ id: "cm-off-d4e5f6", images: [] });

    const items = buildFeedItems([eligible, inactive, noPrice, noPhoto], SITE_URL);
    expect(items.map((i) => i.id)).toEqual(["cm-ok-a1b2c3"]);
  });

  // Categoria sem entrada no mapa (slug renomeado/removido, categoria nova
  // ainda não mapeada etc.) nunca deve derrubar o feed nem excluir a peça —
  // só o campo opcional google_product_category fica ausente (ver
  // googleProductCategoryMap.ts). O total de itens gerados é o mesmo com ou
  // sem mapeamento.
  it("categoria sem mapeamento não quebra o feed nem muda o total de itens — só fica sem google_product_category", () => {
    const mappedProduct = product({ id: "cm-mapeado-a1b2c3", category: { slug: "pedras-brutas", name: "Pedras Brutas" } });
    const unmappedProduct = product({ id: "cm-sem-mapa-b2c3d4", category: { slug: "categoria-nova-sem-mapa", name: "Categoria Nova" } });

    const items = buildFeedItems([mappedProduct, unmappedProduct], SITE_URL);
    expect(items).toHaveLength(2);

    const xml = renderGoogleFeedXml(items, SITE_URL);
    expect(xml.match(/<item>/g)).toHaveLength(2);

    const unmappedItem = items.find((i) => i.id === "cm-sem-mapa-b2c3d4")!;
    expect(unmappedItem.googleProductCategory).toBeNull();
  });
});

describe("renderGoogleFeedXml", () => {
  it("gera RSS 2.0 válido com namespace g: e os campos obrigatórios", () => {
    const items = buildFeedItems([product()], SITE_URL);
    const xml = renderGoogleFeedXml(items, SITE_URL);

    expect(xml).toContain('<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">');
    expect(xml).toContain("<g:id>cmxxxxxxxxxxa1b2c3</g:id>");
    expect(xml).toContain("<g:availability>in stock</g:availability>");
    expect(xml).toContain("<g:price>1500.00 BRL</g:price>");
    expect(xml).toContain("<g:condition>new</g:condition>");
    expect(xml).toContain("<g:identifier_exists>false</g:identifier_exists>");
    expect(xml).toContain("<g:brand>Cinzel e a Gema</g:brand>");
  });

  it("product_length/product_weight aparecem no formato oficial 'número espaço unidade' quando há dado real", () => {
    const items = buildFeedItems([product({ sizeCm: 10, weightGrams: 250 })], SITE_URL);
    const xml = renderGoogleFeedXml(items, SITE_URL);

    expect(xml).toContain("<g:product_length>10.0 cm</g:product_length>");
    expect(xml).toContain("<g:product_weight>0.250 kg</g:product_weight>");
  });

  it("sem sizeCm/weightGrams (0 = não informado), product_length/product_weight ficam de fora do XML", () => {
    const items = buildFeedItems([product({ sizeCm: 0, weightGrams: 0 })], SITE_URL);
    const xml = renderGoogleFeedXml(items, SITE_URL);

    expect(xml).not.toContain("product_length");
    expect(xml).not.toContain("product_weight");
  });

  it("escapa caracteres especiais em título/descrição (& < > \" ')", () => {
    const items = buildFeedItems(
      [product({ name: 'Pedra "Única" & Rara <especial>', description: "Peça com 'aspas' & sinais <raros>" })],
      SITE_URL
    );
    const xml = renderGoogleFeedXml(items, SITE_URL);

    expect(xml).not.toContain('"Única"');
    expect(xml).not.toContain("<especial>");
    expect(xml).toContain("&amp;");
    expect(xml).toContain("&lt;especial&gt;");
    expect(xml).toContain("&quot;");
    expect(xml).toContain("&apos;");
  });

  it("sem peça elegível gera canal vazio (sem <item>), nunca quebra o XML", () => {
    const xml = renderGoogleFeedXml([], SITE_URL);
    expect(xml).toContain("<channel>");
    expect(xml).not.toContain("<item>");
  });

  it("peça vendida (desativada) não aparece no XML final", () => {
    const sold = product({ id: "cm-vendida-a1b2c3", active: false });
    const items = buildFeedItems([sold], SITE_URL);
    const xml = renderGoogleFeedXml(items, SITE_URL);
    expect(xml).not.toContain("cm-vendida-a1b2c3");
  });

  it("<g:shipping_label> aparece para peça de G2/G3/G4/a_combinar", () => {
    const g2 = product({ id: "cm-g2-a1b2c3", sizeCm: 40, weightGrams: 8500, realLengthCm: 40, realWidthCm: 20, realHeightCm: 14 });
    const items = buildFeedItems([g2], SITE_URL);
    const xml = renderGoogleFeedXml(items, SITE_URL);
    expect(xml).toContain("<g:shipping_label>caixa_g2</g:shipping_label>");
  });

  it("<g:shipping_label>caixa_m</g:shipping_label> aparece TAMBÉM pra peça de caixa M — toda peça tem exatamente 1 label, nunca fica sem nenhum", () => {
    const m = product({ id: "cm-m-a1b2c3", sizeCm: 10, weightGrams: 250 });
    const items = buildFeedItems([m], SITE_URL);
    const xml = renderGoogleFeedXml(items, SITE_URL);
    expect(xml).toContain("<g:shipping_label>caixa_m</g:shipping_label>");
  });

  it("todo item do feed tem exatamente um <g:shipping_label> — nenhum fica de fora", () => {
    const pieces = [
      product({ id: "cm-m-x1", sizeCm: 10, weightGrams: 250 }),
      product({ id: "cm-g2-x2", sizeCm: 40, weightGrams: 8500, realLengthCm: 40, realWidthCm: 20, realHeightCm: 14 }),
      product({ id: "cm-ac-x3", sizeCm: 41, weightGrams: 12400, realLengthCm: 41, realWidthCm: 50, realHeightCm: 10 }),
    ];
    const items = buildFeedItems(pieces, SITE_URL);
    const xml = renderGoogleFeedXml(items, SITE_URL);
    expect(xml.match(/<g:shipping_label>/g)).toHaveLength(3);
  });
});
