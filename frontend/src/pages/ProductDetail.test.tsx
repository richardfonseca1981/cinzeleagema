import { afterEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import i18n from "../i18n";
import { ProductDetail } from "./ProductDetail";
import { CartProvider } from "../lib/cart";
import { ConsentProvider } from "../lib/consent";
import { ExchangeRateProvider } from "../lib/exchangeRate";
import { ToastProvider } from "../components/Toast";
import type { Product } from "../types";

vi.mock("../lib/api", async () => {
  const actual = await vi.importActual<typeof import("../lib/api")>("../lib/api");
  return {
    ...actual,
    api: {
      ...actual.api,
      getProductBySlug: vi.fn(),
    },
  };
});

vi.mock("../lib/analytics", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/analytics")>();
  return { ...actual, trackEvent: vi.fn() };
});

import { api, ApiError } from "../lib/api";
import { trackEvent } from "../lib/analytics";

function makeProduct(overrides: Partial<Product>): Product {
  return {
    id: "cm3x9f8s9f0000t3rggia1b2c3",
    name: "Ametista Bruta",
    slug: "ametista-bruta",
    description: null,
    nameEn: null,
    descriptionEn: null,
    categoryId: null,
    subcategoryId: null,
    category: null,
    subcategory: null,
    price: "1500",
    sku: null,
    weightGrams: "0",
    sizeCm: "0",
    packageLengthCm: null,
    packageWidthCm: null,
    packageHeightCm: null,
    realLengthCm: null,
    realWidthCm: null,
    realHeightCm: null,
    trackStock: false,
    stockQty: null,
    images: [],
    active: true,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function LocationDisplay() {
  const location = useLocation();
  return (
    <div data-testid="location-display">
      {location.pathname}
      {location.search}
    </div>
  );
}

function renderProductDetail(initialEntries: string[]) {
  return render(
    <MemoryRouter initialEntries={initialEntries}>
      <ConsentProvider>
        <CartProvider>
          <ExchangeRateProvider>
            <ToastProvider>
              <Routes>
                <Route path="/catalogo/:slugComId" element={<ProductDetail />} />
              </Routes>
              <LocationDisplay />
            </ToastProvider>
          </ExchangeRateProvider>
        </CartProvider>
      </ConsentProvider>
    </MemoryRouter>
  );
}

afterEach(async () => {
  cleanup();
  vi.clearAllMocks();
  await i18n.changeLanguage("pt-BR");
});

describe("ProductDetail — slug", () => {
  it("carrega a peça pelo slug atual e não redireciona quando a URL já é a canônica", async () => {
    const product = makeProduct({});
    vi.mocked(api.getProductBySlug).mockResolvedValue({ product, canonicalSlug: "ametista-bruta-a1b2c3", available: true });

    renderProductDetail(["/catalogo/ametista-bruta-a1b2c3"]);

    await screen.findByText("Ametista Bruta");
    expect(api.getProductBySlug).toHaveBeenCalledWith("ametista-bruta-a1b2c3");
    expect(screen.getByTestId("location-display")).toHaveTextContent("/catalogo/ametista-bruta-a1b2c3");
  });

  it("URL antiga (cuid puro): acha a peça e redireciona para o slug atual (compatibilidade de link)", async () => {
    const product = makeProduct({});
    vi.mocked(api.getProductBySlug).mockResolvedValue({ product, canonicalSlug: "ametista-bruta-a1b2c3", available: true });

    renderProductDetail(["/catalogo/cm3x9f8s9f0000t3rggia1b2c3"]);

    await waitFor(() =>
      expect(screen.getByTestId("location-display")).toHaveTextContent("/catalogo/ametista-bruta-a1b2c3")
    );
  });

  it("peça renomeada: o slug antigo ainda acha a peça (sufixo do id) e redireciona para o slug novo", async () => {
    const renamed = makeProduct({ name: "Ametista Importada" });
    // O backend já devolveria a peça renomeada; o canonicalSlug reflete o NOME ATUAL.
    vi.mocked(api.getProductBySlug).mockResolvedValue({ product: renamed, canonicalSlug: "ametista-importada-a1b2c3", available: true });

    renderProductDetail(["/catalogo/ametista-bruta-a1b2c3"]);

    await waitFor(() =>
      expect(screen.getByTestId("location-display")).toHaveTextContent("/catalogo/ametista-importada-a1b2c3")
    );
  });

  it("redirect pro slug canônico preserva utm_* da URL (ver lib/utm.ts)", async () => {
    const renamed = makeProduct({ name: "Ametista Importada" });
    vi.mocked(api.getProductBySlug).mockResolvedValue({ product: renamed, canonicalSlug: "ametista-importada-a1b2c3", available: true });

    renderProductDetail(["/catalogo/ametista-bruta-a1b2c3?utm_source=instagram&utm_medium=social"]);

    await waitFor(() =>
      expect(screen.getByTestId("location-display")).toHaveTextContent(
        "/catalogo/ametista-importada-a1b2c3?utm_source=instagram&utm_medium=social"
      )
    );
  });

  it("URL já canônica com utm_*: não redireciona e a query string permanece intacta", async () => {
    const product = makeProduct({});
    vi.mocked(api.getProductBySlug).mockResolvedValue({ product, canonicalSlug: "ametista-bruta-a1b2c3", available: true });

    renderProductDetail(["/catalogo/ametista-bruta-a1b2c3?utm_source=whatsapp"]);

    await screen.findByText("Ametista Bruta");
    expect(screen.getByTestId("location-display")).toHaveTextContent("/catalogo/ametista-bruta-a1b2c3?utm_source=whatsapp");
  });

  it("peça não encontrada (404) mostra a mensagem de não encontrada", async () => {
    vi.mocked(api.getProductBySlug).mockRejectedValue(new ApiError(404, "Produto não encontrado"));

    renderProductDetail(["/catalogo/peca-inexistente-ffffff"]);

    await screen.findByText("Peça não encontrada.");
  });
});

describe("ProductDetail — disponibilidade (fix/peca-vendida-apos-pagamento)", () => {
  it("peça disponível: mostra quantidade e o botão 'Adicionar ao pedido', sem mensagem de vendida", async () => {
    const product = makeProduct({});
    vi.mocked(api.getProductBySlug).mockResolvedValue({ product, canonicalSlug: "ametista-bruta-a1b2c3", available: true });

    renderProductDetail(["/catalogo/ametista-bruta-a1b2c3"]);
    await screen.findByText("Ametista Bruta");

    expect(screen.getByRole("button", { name: "Adicionar ao pedido" })).toBeInTheDocument();
    expect(screen.queryByTestId("product-sold")).not.toBeInTheDocument();
  });

  it("peça indisponível (available=false, ex.: vendida pelo Pix): NÃO oferece 'Adicionar ao pedido', mostra mensagem de vendida", async () => {
    const product = makeProduct({ name: "Peça Vendida" });
    vi.mocked(api.getProductBySlug).mockResolvedValue({ product, canonicalSlug: "peca-vendida-a1b2c3", available: false });

    renderProductDetail(["/catalogo/peca-vendida-a1b2c3"]);
    await screen.findByText("Peça Vendida");

    expect(screen.queryByRole("button", { name: "Adicionar ao pedido" })).not.toBeInTheDocument();
    expect(screen.getByTestId("product-sold")).toBeInTheDocument();
  });

  it("peça indisponível E sem preço cadastrado: mostra vendida, não 'Consultar pelo WhatsApp' (não reoferece uma peça vendida)", async () => {
    const product = makeProduct({ name: "Peça Vendida Sem Preço", price: null });
    vi.mocked(api.getProductBySlug).mockResolvedValue({ product, canonicalSlug: "peca-vendida-sem-preco-a1b2c3", available: false });

    renderProductDetail(["/catalogo/peca-vendida-sem-preco-a1b2c3"]);
    await screen.findByText("Peça Vendida Sem Preço");

    expect(screen.getByTestId("product-sold")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Consultar pelo WhatsApp" })).not.toBeInTheDocument();
  });
});

describe("ProductDetail — SEO", () => {
  it("define title, description e canonical próprios da peça", async () => {
    const product = makeProduct({ name: "Ametista Bruta", weightGrams: "45", sizeCm: "3.2" });
    vi.mocked(api.getProductBySlug).mockResolvedValue({ product, canonicalSlug: "ametista-bruta-a1b2c3", available: true });

    renderProductDetail(["/catalogo/ametista-bruta-a1b2c3"]);
    await screen.findByText("Ametista Bruta");

    await waitFor(() => expect(document.title).toBe("Ametista Bruta — Cinzel e a Gema"));

    const description = document.querySelector('meta[name="description"]')?.getAttribute("content") ?? "";
    expect(description).toContain("Ametista Bruta");
    expect(description.toLowerCase()).not.toContain("cor");
    expect(description.toLowerCase()).not.toContain("tratamento");

    expect(document.querySelector('link[rel="canonical"]')?.getAttribute("href")).toBe(
      "https://www.cinzeleagema.com.br/catalogo/ametista-bruta-a1b2c3"
    );

    expect(document.querySelector('meta[name="robots"]')).toBeNull();

    const scripts = document.querySelectorAll('script[type="application/ld+json"]');
    const jsonLd = Array.from(scripts).map((el) => JSON.parse(el.textContent ?? "{}"));
    expect(jsonLd).toContainEqual(expect.objectContaining({ "@type": "BreadcrumbList" }));
    expect(jsonLd).toContainEqual(
      expect.objectContaining({ "@type": "Product", name: "Ametista Bruta" })
    );
  });

  it("description do Product JSON-LD usa nome + categoria + peso/tamanho, nunca product.description", async () => {
    const product = makeProduct({
      name: "Drusa de Ametista",
      description: "Curadoria Exclusiva – Exemplar Único.\nTexto repetido em várias peças.",
      weightGrams: "2770",
      sizeCm: "22",
      category: { id: "cat1", name: "Pedras Brutas", slug: "pedras-brutas" },
    });
    vi.mocked(api.getProductBySlug).mockResolvedValue({
      product,
      canonicalSlug: "drusa-de-ametista-a1b2c3",
      available: true,
    });

    renderProductDetail(["/catalogo/drusa-de-ametista-a1b2c3"]);
    await screen.findByText("Drusa de Ametista");

    await waitFor(() => {
      const scripts = document.querySelectorAll('script[type="application/ld+json"]');
      const jsonLd = Array.from(scripts).map((el) => JSON.parse(el.textContent ?? "{}"));
      const productJsonLd = jsonLd.find((entry) => entry["@type"] === "Product");
      expect(productJsonLd?.description).toBe("Drusa de Ametista · Pedras Brutas · 2,770kg · 22cm");
    });
  });

  it("peça indisponível (available=false): noindex e sem Product JSON-LD", async () => {
    const product = makeProduct({ name: "Peça Vendida" });
    vi.mocked(api.getProductBySlug).mockResolvedValue({
      product,
      canonicalSlug: "peca-vendida-a1b2c3",
      available: false,
    });

    renderProductDetail(["/catalogo/peca-vendida-a1b2c3"]);
    await screen.findByText("Peça Vendida");

    await waitFor(() =>
      expect(document.querySelector('meta[name="robots"]')?.getAttribute("content")).toBe("noindex, follow")
    );

    const scripts = document.querySelectorAll('script[type="application/ld+json"]');
    const jsonLd = Array.from(scripts).map((el) => JSON.parse(el.textContent ?? "{}"));
    expect(jsonLd).not.toContainEqual(expect.objectContaining({ "@type": "Product" }));
  });

  it("peça sem preço (\"Consulte o valor\"): sem Product JSON-LD mesmo disponível", async () => {
    const product = makeProduct({ name: "Esfera de Ágata", price: null });
    vi.mocked(api.getProductBySlug).mockResolvedValue({
      product,
      canonicalSlug: "esfera-de-agata-a1b2c3",
      available: true,
    });

    renderProductDetail(["/catalogo/esfera-de-agata-a1b2c3"]);
    await screen.findByText("Esfera de Ágata");

    const scripts = document.querySelectorAll('script[type="application/ld+json"]');
    const jsonLd = Array.from(scripts).map((el) => JSON.parse(el.textContent ?? "{}"));
    expect(jsonLd).not.toContainEqual(expect.objectContaining({ "@type": "Product" }));
  });
});

describe("ProductDetail — eventos (GA4)", () => {
  it("dispara view_item ao carregar a peça, com categoria e preço", async () => {
    const product = makeProduct({
      name: "Drusa de Ametista",
      sku: "SKU-1",
      price: "610",
      category: { id: "cat1", name: "Pedras Brutas", slug: "pedras-brutas" },
    });
    vi.mocked(api.getProductBySlug).mockResolvedValue({ product, canonicalSlug: "drusa-de-ametista-a1b2c3", available: true });

    renderProductDetail(["/catalogo/drusa-de-ametista-a1b2c3"]);
    await screen.findByText("Drusa de Ametista");

    await waitFor(() =>
      expect(trackEvent).toHaveBeenCalledWith("view_item", {
        item_id: "SKU-1",
        item_name: "Drusa de Ametista",
        item_category: "Pedras Brutas",
        price: 610,
        currency: "BRL",
      })
    );
  });

  it("peça sem preço: view_item não inclui price/currency", async () => {
    const product = makeProduct({ name: "Esfera de Ágata", price: null, sku: null });
    vi.mocked(api.getProductBySlug).mockResolvedValue({ product, canonicalSlug: "esfera-de-agata-a1b2c3", available: true });

    renderProductDetail(["/catalogo/esfera-de-agata-a1b2c3"]);
    await screen.findByText("Esfera de Ágata");

    await waitFor(() =>
      expect(trackEvent).toHaveBeenCalledWith("view_item", {
        item_id: product.id,
        item_name: "Esfera de Ágata",
        item_category: null,
      })
    );
  });

  it("dispara add_to_cart ao clicar em Adicionar ao pedido, com a quantidade escolhida", async () => {
    const product = makeProduct({ name: "Drusa de Ametista", sku: "SKU-1", price: "610" });
    vi.mocked(api.getProductBySlug).mockResolvedValue({ product, canonicalSlug: "drusa-de-ametista-a1b2c3", available: true });

    renderProductDetail(["/catalogo/drusa-de-ametista-a1b2c3"]);
    await screen.findByText("Drusa de Ametista");
    vi.mocked(trackEvent).mockClear(); // descarta o view_item do load, foco no clique

    fireEvent.click(screen.getByText("Adicionar ao pedido"));

    expect(trackEvent).toHaveBeenCalledWith("add_to_cart", {
      item_id: "SKU-1",
      item_name: "Drusa de Ametista",
      price: 610,
      currency: "BRL",
      quantity: 1,
    });
  });

  it("dispara whatsapp_click (origin: price_inquiry) ao clicar em 'Consultar pelo WhatsApp'", async () => {
    const product = makeProduct({ name: "Esfera de Ágata", price: null });
    vi.mocked(api.getProductBySlug).mockResolvedValue({ product, canonicalSlug: "esfera-de-agata-a1b2c3", available: true });

    renderProductDetail(["/catalogo/esfera-de-agata-a1b2c3"]);
    await screen.findByText("Esfera de Ágata");
    vi.mocked(trackEvent).mockClear();

    fireEvent.click(screen.getByText("Consultar pelo WhatsApp"));

    expect(trackEvent).toHaveBeenCalledWith("whatsapp_click", {
      origin: "price_inquiry",
      page: "/catalogo/esfera-de-agata-a1b2c3",
    });
  });
});

describe("ProductDetail — conteúdo educativo (feat/conteudo-mineral-tipo-peca)", () => {
  it("nome com mineral e tipo reconhecidos: mostra os dois blocos, ABAIXO da descrição existente, sem alterá-la", async () => {
    const product = makeProduct({ name: "Capela de Ametista", description: "Curadoria Exclusiva – Exemplar Único." });
    vi.mocked(api.getProductBySlug).mockResolvedValue({ product, canonicalSlug: "capela-de-ametista-a1b2c3", available: true });

    renderProductDetail(["/catalogo/capela-de-ametista-a1b2c3"]);
    await screen.findByText("Capela de Ametista");

    // Descrição cadastrada continua intacta (nada de filtro/esconder aviso).
    expect(screen.getByText("Curadoria Exclusiva – Exemplar Único.")).toBeInTheDocument();

    expect(screen.getByTestId("about-piece-type")).toBeInTheDocument();
    expect(screen.getByText("Sobre este tipo de peça")).toBeInTheDocument();
    expect(screen.getByTestId("about-minerals")).toBeInTheDocument();
    expect(screen.getByText("Sobre este mineral")).toBeInTheDocument();

    // A descrição vem ANTES dos blocos educativos no DOM.
    const description = screen.getByText("Curadoria Exclusiva – Exemplar Único.");
    const pieceTypeBlock = screen.getByTestId("about-piece-type");
    expect(description.compareDocumentPosition(pieceTypeBlock) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("2 minerais reconhecidos: título no plural ('Sobre estes minerais')", async () => {
    const product = makeProduct({ name: "Capela de Ametista com Calcita" });
    vi.mocked(api.getProductBySlug).mockResolvedValue({ product, canonicalSlug: "capela-a1b2c3", available: true });

    renderProductDetail(["/catalogo/capela-a1b2c3"]);
    await screen.findByText("Capela de Ametista com Calcita");

    expect(screen.getByText("Sobre estes minerais")).toBeInTheDocument();
    expect(screen.queryByText("Sobre este mineral")).not.toBeInTheDocument();
  });

  it("nome sem nenhuma keyword reconhecida: nenhum bloco educativo aparece", async () => {
    const product = makeProduct({ name: "Pingente Dourado Liso" });
    vi.mocked(api.getProductBySlug).mockResolvedValue({ product, canonicalSlug: "pingente-a1b2c3", available: true });

    renderProductDetail(["/catalogo/pingente-a1b2c3"]);
    await screen.findByText("Pingente Dourado Liso");

    expect(screen.queryByTestId("about-piece-type")).not.toBeInTheDocument();
    expect(screen.queryByTestId("about-minerals")).not.toBeInTheDocument();
    expect(screen.queryByText("Sobre este tipo de peça")).not.toBeInTheDocument();
  });

  it("peça sem nome: nenhum bloco educativo aparece (sem erro)", async () => {
    const product = makeProduct({ name: null, sku: "SKU-X" });
    vi.mocked(api.getProductBySlug).mockResolvedValue({ product, canonicalSlug: "sku-x-a1b2c3", available: true });

    renderProductDetail(["/catalogo/sku-x-a1b2c3"]);
    await screen.findByText("SKU-X");

    expect(screen.queryByTestId("about-piece-type")).not.toBeInTheDocument();
    expect(screen.queryByTestId("about-minerals")).not.toBeInTheDocument();
  });

  it("troca de idioma (PT/EN): blocos e descrição acompanham o idioma atual do site", async () => {
    const product = makeProduct({ name: "Capela de Ametista" });
    vi.mocked(api.getProductBySlug).mockResolvedValue({ product, canonicalSlug: "capela-de-ametista-a1b2c3", available: true });

    await i18n.changeLanguage("en");
    renderProductDetail(["/catalogo/capela-de-ametista-a1b2c3"]);
    await screen.findByText("Capela de Ametista");

    expect(screen.getByText("About this type of piece")).toBeInTheDocument();
    expect(screen.getByText("About this mineral")).toBeInTheDocument();
    expect(screen.queryByText("Sobre este tipo de peça")).not.toBeInTheDocument();
  });
});
