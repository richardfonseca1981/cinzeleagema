import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import "../i18n";
import { Checkout } from "./Checkout";
import { CartProvider } from "../lib/cart";
import { ConsentProvider } from "../lib/consent";
import { ExchangeRateProvider } from "../lib/exchangeRate";
import { ToastProvider } from "../components/Toast";
import { cartSignature } from "../lib/shipping/cartSignature";
import type { ShippingQuoteResult } from "../lib/shipping/types";
import type { CartItem } from "../types";

vi.mock("../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api")>();
  return {
    ...actual,
    api: {
      ...actual.api,
      createOrder: vi.fn(),
    },
  };
});

vi.mock("../lib/analytics", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/analytics")>();
  return { ...actual, trackEvent: vi.fn() };
});

import { api, ApiError } from "../lib/api";
import { trackEvent } from "../lib/analytics";

const CART_ITEM: CartItem = {
  productId: "p1",
  name: "Ametista",
  nameEn: null,
  sku: "SKU-1",
  unitPrice: 100,
  imageUrl: null,
  weightGrams: 500,
  sizeCm: 10,
  quantity: 1,
};

const QUOTE_RESULT: ShippingQuoteResult = {
  destination: { country: "BR", postalCode: "01310100", city: "São Paulo", state: "SP" },
  mode: "domestic",
  options: [{ id: "opt-cheap", carrier: "Correios", service: "PAC", priceBRL: 25, deliveryDaysMin: 5, deliveryDaysMax: 8, kind: "quoted" }],
  requiresConfirmation: false,
  notice: null,
  unavailable: null,
};

// Carrinho + frete JÁ cotado e fresco (ver confirmShipping/isReadyToConfirm) —
// o clique em "Confirmar pedido" vai direto pro envio, sem precisar mockar
// GET /api/shipping/quote de novo.
function seedCartAndFreshShipping() {
  localStorage.setItem("cinzeleagema_cart", JSON.stringify([CART_ITEM]));
  const signature = cartSignature([{ productId: CART_ITEM.productId, quantity: CART_ITEM.quantity }]);
  localStorage.setItem(
    "cinzeleagema_shipping",
    JSON.stringify({
      version: 2,
      country: "BR",
      postalCode: "01310100",
      city: "São Paulo",
      state: "SP",
      quote: { result: QUOTE_RESULT, signature, savedAt: Date.now() },
      selection: "opt-cheap",
      arrangeChoice: null,
    })
  );
}

function renderCheckout() {
  return render(
    <MemoryRouter initialEntries={["/finalizar"]}>
      <ConsentProvider>
        <CartProvider>
          <ExchangeRateProvider>
            <ToastProvider>
              <Checkout />
            </ToastProvider>
          </ExchangeRateProvider>
        </CartProvider>
      </ConsentProvider>
    </MemoryRouter>
  );
}

async function fillAndSubmit() {
  // Os campos "Nome"/"Telefone" não têm htmlFor/id (gap de acessibilidade
  // pré-existente, fora do escopo desta rodada) — getAllByRole na ordem do
  // DOM é o jeito estável de achar os dois inputs de texto do formulário.
  const [nameInput, phoneInput] = screen.getAllByRole("textbox");
  fireEvent.change(nameInput, { target: { value: "Maria" } });
  fireEvent.change(phoneInput, { target: { value: "11999990000" } });
  fireEvent.click(screen.getByRole("button", { name: "Confirmar pedido" }));
  await screen.findByText(/Pedido enviado!/);
}

beforeEach(() => {
  localStorage.clear();
  seedCartAndFreshShipping();
  vi.spyOn(window, "open").mockImplementation(() => null);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Checkout — eventos (GA4)", () => {
  it("dispara begin_checkout com value/currency/num_items ao confirmar", async () => {
    vi.mocked(api.createOrder).mockResolvedValue({ delivered: true });
    renderCheckout();

    await fillAndSubmit();

    expect(trackEvent).toHaveBeenCalledWith("begin_checkout", { value: 100, currency: "BRL", num_items: 1 });
  });

  it("pedido entregue via Fluxiodesk: generate_lead com method 'fluxiodesk'", async () => {
    vi.mocked(api.createOrder).mockResolvedValue({ delivered: true });
    renderCheckout();

    await fillAndSubmit();

    expect(trackEvent).toHaveBeenCalledWith("generate_lead", { method: "fluxiodesk", value: 100, currency: "BRL", shipping_insurance: "not_applicable" });
    expect(trackEvent).not.toHaveBeenCalledWith("whatsapp_click", expect.anything());
  });

  // feat/ga4-generate-lead: pedido pelo WhatsApp REGISTRADO com sucesso
  // (POST /api/orders respondeu OK, delivered=false — o caso real hoje,
  // FluxioDesk removido) dispara generate_lead com os parâmetros definidos
  // nesta feature: value/currency/origin, SEM dado pessoal (nome/telefone/
  // e-mail/CPF/endereço nunca entram nos params do evento) e SEM
  // whatsapp_click (evita duplicar a mesma conversão).
  it("pedido via WhatsApp registrado com sucesso: generate_lead (origin: carrinho_whatsapp), sem dado pessoal, sem whatsapp_click", async () => {
    vi.mocked(api.createOrder).mockResolvedValue({ delivered: false, orderId: "order-1" });
    renderCheckout();

    await fillAndSubmit();

    expect(trackEvent).toHaveBeenCalledWith("generate_lead", { value: 100, currency: "BRL", origin: "carrinho_whatsapp" });
    const call = vi.mocked(trackEvent).mock.calls.find(([name]) => name === "generate_lead");
    expect(JSON.stringify(call)).not.toContain("Maria");
    expect(JSON.stringify(call)).not.toContain("11999990000");
    expect(trackEvent).not.toHaveBeenCalledWith("whatsapp_click", expect.anything());
  });

  // Mesmo helper (trackEvent -> gtag) que whatsapp_click usa em todos os
  // outros pontos do site (WhatsAppFloatingButton.tsx, Footer.tsx,
  // ContactModal.tsx, ProductCard.tsx) — nenhuma checagem de consentimento
  // própria aqui; "sem consentimento, não envia" é o Consent Mode v2 do
  // Google (gtag("consent", ...), ver lib/analytics.ts), nunca um `if` no
  // nosso código. Este teste só documenta/confirma que não existe um
  // mecanismo PARALELO — a chamada é a mesma trackEvent importada de
  // lib/analytics, já teste de regressão se alguém criar um gate próprio.
  it("usa o mesmo trackEvent de lib/analytics que whatsapp_click — nenhum gate de consentimento próprio", async () => {
    vi.mocked(api.createOrder).mockResolvedValue({ delivered: false, orderId: "order-1" });
    renderCheckout();

    await fillAndSubmit();

    expect(trackEvent).toHaveBeenCalledWith("generate_lead", expect.not.objectContaining({ consent: expect.anything() }));
  });

  it("pedido recusado (409 peca_vendida): NÃO dispara generate_lead", async () => {
    vi.mocked(api.createOrder).mockRejectedValue(new ApiError(409, "peca_vendida"));
    renderCheckout();

    const [nameInput, phoneInput] = screen.getAllByRole("textbox");
    fireEvent.change(nameInput, { target: { value: "Maria" } });
    fireEvent.change(phoneInput, { target: { value: "11999990000" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirmar pedido" }));
    await screen.findByTestId("blocked-message");

    expect(trackEvent).not.toHaveBeenCalledWith("generate_lead", expect.anything());
  });

  // Comportamento NOVO desta feature: antes, qualquer erro (inclusive uma
  // falha de rede que nem chega a registrar o pedido) ainda disparava
  // generate_lead só por cair no fallback do WhatsApp — o pedido explícito
  // agora é "só quando o POST respondeu OK". O fallback do WhatsApp em si
  // (abrir a conversa) continua idêntico, só o evento de analytics muda.
  it("POST /api/orders falha por outro motivo (ex.: rede): ainda abre o fallback do WhatsApp, mas NÃO dispara generate_lead", async () => {
    vi.mocked(api.createOrder).mockRejectedValue(new Error("rede fora do ar"));
    renderCheckout();

    await fillAndSubmit();

    expect(window.open).toHaveBeenCalled();
    expect(trackEvent).not.toHaveBeenCalledWith("generate_lead", expect.anything());
  });

  // feat/order-number PR 2: a linha "Pedido nº" da mensagem do WhatsApp usa o
  // orderNumber devolvido pela API (não mais o cuid) quando ele vem presente.
  it("usa o orderNumber da API na mensagem do WhatsApp (linha 'Pedido nº')", async () => {
    vi.mocked(api.createOrder).mockResolvedValue({ delivered: false, orderId: "order-1", orderNumber: 1001 });
    renderCheckout();

    await fillAndSubmit();

    const [url] = vi.mocked(window.open).mock.calls[0];
    const message = decodeURIComponent(String(url).split("text=")[1]);
    expect(message).toContain("Pedido nº 1001");
    expect(message).not.toContain("order-1");
  });

  // orderNumber ausente (backend antigo/gravação sem o campo): cai no cuid,
  // mesmo comportamento de antes do PR 2.
  it("sem orderNumber: a mensagem do WhatsApp cai no cuid (orderId), como antes", async () => {
    vi.mocked(api.createOrder).mockResolvedValue({ delivered: false, orderId: "order-1" });
    renderCheckout();

    await fillAndSubmit();

    const [url] = vi.mocked(window.open).mock.calls[0];
    const message = decodeURIComponent(String(url).split("text=")[1]);
    expect(message).toContain("Pedido nº order-1");
  });
});

describe("Checkout — peça vendida (fix/peca-vendida-apos-pagamento)", () => {
  it("409 peca_vendida: NÃO cai no fallback do WhatsApp, mostra mensagem de peça indisponível e mantém a tela do formulário", async () => {
    vi.mocked(api.createOrder).mockRejectedValue(new ApiError(409, "peca_vendida"));
    renderCheckout();

    const [nameInput, phoneInput] = screen.getAllByRole("textbox");
    fireEvent.change(nameInput, { target: { value: "Maria" } });
    fireEvent.change(phoneInput, { target: { value: "11999990000" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirmar pedido" }));

    await screen.findByTestId("blocked-message");

    expect(window.open).not.toHaveBeenCalled();
    expect(screen.queryByText(/Pedido enviado!/)).not.toBeInTheDocument();
    expect(trackEvent).not.toHaveBeenCalledWith("generate_lead", expect.anything());
  });

  it("qualquer OUTRO erro (ex.: rede fora do ar) continua caindo no fallback de WhatsApp normalmente (comportamento inalterado)", async () => {
    vi.mocked(api.createOrder).mockRejectedValue(new Error("rede fora do ar"));
    renderCheckout();

    await fillAndSubmit();

    expect(window.open).toHaveBeenCalled();
    expect(screen.queryByTestId("blocked-message")).not.toBeInTheDocument();
  });
});

const QUOTE_RESULT_WITH_INSURANCE: ShippingQuoteResult = {
  ...QUOTE_RESULT,
  insuranceValueBRL: 100,
  options: [{ ...QUOTE_RESULT.options[0], priceWithoutInsuranceBRL: 18 }],
};

function seedCartAndShippingWithInsurance(insuranceEnabled: boolean, insuranceAcknowledged: boolean) {
  localStorage.setItem("cinzeleagema_cart", JSON.stringify([CART_ITEM]));
  const signature = cartSignature([{ productId: CART_ITEM.productId, quantity: CART_ITEM.quantity }]);
  localStorage.setItem(
    "cinzeleagema_shipping",
    JSON.stringify({
      version: 2,
      country: "BR",
      postalCode: "01310100",
      city: "São Paulo",
      state: "SP",
      quote: { result: QUOTE_RESULT_WITH_INSURANCE, signature, savedAt: Date.now() },
      selection: "opt-cheap",
      arrangeChoice: null,
      insuranceEnabled,
      insuranceAcknowledged,
    })
  );
}

describe("Checkout — seguro opcional (feat/seguro-opcional)", () => {
  it("seguro recusado SEM ciência: botão de finalizar fica bloqueado, com aviso e link para o carrinho", () => {
    seedCartAndShippingWithInsurance(false, false);
    renderCheckout();

    expect(screen.getByRole("button", { name: "Confirmar pedido" })).toBeDisabled();
    expect(screen.getByTestId("insurance-blocked")).toBeInTheDocument();
  });

  it("seguro recusado COM ciência: finaliza normalmente e manda shippingInsurance.included=false ao backend", async () => {
    seedCartAndShippingWithInsurance(false, true);
    vi.mocked(api.createOrder).mockResolvedValue({ delivered: true });
    renderCheckout();

    expect(screen.getByRole("button", { name: "Confirmar pedido" })).not.toBeDisabled();
    await fillAndSubmit();

    expect(api.createOrder).toHaveBeenCalledWith(
      expect.objectContaining({ shippingInsurance: { included: false, valueBRL: 100 } })
    );
  });

  it("seguro incluído (padrão): manda shippingInsurance.included=true", async () => {
    seedCartAndShippingWithInsurance(true, false);
    vi.mocked(api.createOrder).mockResolvedValue({ delivered: true });
    renderCheckout();

    await fillAndSubmit();

    expect(api.createOrder).toHaveBeenCalledWith(
      expect.objectContaining({ shippingInsurance: { included: true, valueBRL: 100 } })
    );
  });

  it("cotação sem seguro opcional (contrato antigo): shippingInsurance sai null e o botão nunca é bloqueado por seguro", async () => {
    seedCartAndFreshShipping(); // QUOTE_RESULT original, sem priceWithoutInsuranceBRL
    vi.mocked(api.createOrder).mockResolvedValue({ delivered: true });
    renderCheckout();

    expect(screen.getByRole("button", { name: "Confirmar pedido" })).not.toBeDisabled();
    await fillAndSubmit();

    expect(api.createOrder).toHaveBeenCalledWith(expect.objectContaining({ shippingInsurance: null }));
  });
});

describe("Checkout — shippingQuote (fix/pedido-whatsapp-frete-snapshot)", () => {
  it("frete nacional cotado, sem seguro opcional: manda shippingQuote com CEP/serviço/prazo/frete puro, sem seguro", async () => {
    seedCartAndFreshShipping(); // QUOTE_RESULT: PAC, priceBRL 25, deliveryDaysMax 8, CEP 01310100
    vi.mocked(api.createOrder).mockResolvedValue({ delivered: true });
    renderCheckout();

    await fillAndSubmit();

    expect(api.createOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        shippingQuote: { postalCode: "01310100", service: "PAC", deliveryDays: 8, shippingCost: 25, insuranceCost: 0, declaredValueBRL: null },
      })
    );
  });

  it("frete nacional cotado, seguro incluído: shippingCost é o frete SEM seguro, insuranceCost é só a diferença, declaredValueBRL vem da cotação", async () => {
    seedCartAndShippingWithInsurance(true, false); // priceBRL 25, priceWithoutInsuranceBRL 18, insuranceValueBRL 100
    vi.mocked(api.createOrder).mockResolvedValue({ delivered: true });
    renderCheckout();

    await fillAndSubmit();

    expect(api.createOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        shippingQuote: { postalCode: "01310100", service: "PAC", deliveryDays: 8, shippingCost: 18, insuranceCost: 7, declaredValueBRL: 100 },
      })
    );
  });

  it("frete nacional cotado, seguro recusado com ciência: insuranceCost zera, mas declaredValueBRL continua informado", async () => {
    seedCartAndShippingWithInsurance(false, true);
    vi.mocked(api.createOrder).mockResolvedValue({ delivered: true });
    renderCheckout();

    await fillAndSubmit();

    expect(api.createOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        shippingQuote: expect.objectContaining({ shippingCost: 18, insuranceCost: 0, declaredValueBRL: 100 }),
      })
    );
  });

  it("frete 'a combinar' (sem custo definido): NÃO manda shippingQuote (null)", async () => {
    localStorage.setItem("cinzeleagema_cart", JSON.stringify([CART_ITEM]));
    const signature = cartSignature([{ productId: CART_ITEM.productId, quantity: CART_ITEM.quantity }]);
    localStorage.setItem(
      "cinzeleagema_shipping",
      JSON.stringify({
        version: 2,
        country: "BR",
        postalCode: "01310100",
        city: "São Paulo",
        state: "SP",
        quote: null,
        selection: null,
        arrangeChoice: { signature, cause: "timeout", chosenAt: Date.now() },
        insuranceEnabled: true,
        insuranceAcknowledged: false,
      })
    );
    vi.mocked(api.createOrder).mockResolvedValue({ delivered: true });
    renderCheckout();

    await fillAndSubmit();

    expect(api.createOrder).toHaveBeenCalledWith(expect.objectContaining({ shippingQuote: null }));
  });
});
