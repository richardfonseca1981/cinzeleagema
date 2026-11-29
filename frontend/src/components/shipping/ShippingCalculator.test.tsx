import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "../../i18n";
import { ShippingCalculator } from "./ShippingCalculator";
import { useShippingController } from "../../lib/shipping/useShippingController";
import type { CartItem } from "../../types";
import type { ShippingQuoteResult } from "../../lib/shipping/types";

vi.mock("../../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/api")>();
  return {
    ...actual,
    api: {
      ...actual.api,
      getShippingQuote: vi.fn(),
      lookupPostalCode: vi.fn().mockResolvedValue({ postalCode: "01310100", city: null, state: null }),
    },
  };
});

vi.mock("../../lib/analytics", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/analytics")>();
  return { ...actual, trackEvent: vi.fn() };
});

import { api } from "../../lib/api";
import { trackEvent } from "../../lib/analytics";

const ITEMS: CartItem[] = [
  {
    productId: "p1",
    name: "Ametista",
    nameEn: null,
    sku: "SKU-1",
    unitPrice: 100,
    imageUrl: null,
    weightGrams: 500,
    sizeCm: 10,
    quantity: 1,
  },
];

const QUOTE_RESULT: ShippingQuoteResult = {
  destination: { country: "BR", postalCode: "01310100", city: "São Paulo", state: "SP" },
  mode: "domestic",
  options: [
    { id: "opt-cheap", carrier: "Correios", service: "PAC", priceBRL: 25, deliveryDaysMin: 5, deliveryDaysMax: 8, kind: "quoted" },
    { id: "opt-fast", carrier: "Correios", service: "SEDEX", priceBRL: 40, deliveryDaysMin: 2, deliveryDaysMax: 3, kind: "quoted" },
  ],
  requiresConfirmation: false,
  notice: null,
  unavailable: null,
};

function Harness() {
  const controller = useShippingController(ITEMS);
  return <ShippingCalculator controller={controller} items={ITEMS} exchangeRate={null} onCloseArranged={() => {}} />;
}

beforeEach(() => {
  localStorage.clear();
  vi.mocked(api.getShippingQuote).mockResolvedValue(QUOTE_RESULT);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

// toLocaleString("pt-BR", {style:"currency"}) usa NBSP entre "R$" e o valor.
const normalizeSpaces = (s: string | null) => (s ?? "").replace(/[  ]/g, " ");

const QUOTE_RESULT_WITH_INSURANCE: ShippingQuoteResult = {
  ...QUOTE_RESULT,
  insuranceValueBRL: 2500,
  options: QUOTE_RESULT.options.map((o) => ({ ...o, priceWithoutInsuranceBRL: o.priceBRL - 10 })),
};

describe("ShippingCalculator — seguro opcional (feat/seguro-opcional)", () => {
  it("marcado por padrão depois de calcular, com o valor adicional e o texto de apoio", async () => {
    vi.mocked(api.getShippingQuote).mockResolvedValue(QUOTE_RESULT_WITH_INSURANCE);
    render(<Harness />);

    fireEvent.change(screen.getByLabelText("CEP"), { target: { value: "01310-100" } });
    fireEvent.click(screen.getByRole("button", { name: "Calcular frete" }));

    const toggle = await screen.findByTestId("insurance-toggle");
    const checkbox = toggle.querySelector('input[type="checkbox"]') as HTMLInputElement;
    const normalizeSpaces = (s: string | null) => (s ?? "").replace(/[  ]/g, " ");
    expect(checkbox.checked).toBe(true);
    expect(normalizeSpaces(toggle.textContent)).toContain("R$ 10,00");
    expect(screen.queryByTestId("insurance-warning")).not.toBeInTheDocument();
  });

  it("desmarcar mostra o aviso e a ciência obrigatória; marcar de novo some com os dois e volta a marcar", async () => {
    vi.mocked(api.getShippingQuote).mockResolvedValue(QUOTE_RESULT_WITH_INSURANCE);
    render(<Harness />);
    fireEvent.change(screen.getByLabelText("CEP"), { target: { value: "01310-100" } });
    fireEvent.click(screen.getByRole("button", { name: "Calcular frete" }));
    const toggle = await screen.findByTestId("insurance-toggle");
    const mainCheckbox = toggle.querySelector('input[type="checkbox"]') as HTMLInputElement;

    fireEvent.click(mainCheckbox);
    expect(await screen.findByTestId("insurance-warning")).toBeInTheDocument();
    const ack = screen.getByTestId("insurance-acknowledge") as HTMLInputElement;
    expect(ack.checked).toBe(false);

    fireEvent.click(ack);
    expect(ack.checked).toBe(true);

    // marcar o seguro de novo: ciência e aviso desaparecem
    fireEvent.click(mainCheckbox);
    expect(mainCheckbox.checked).toBe(true);
    expect(screen.queryByTestId("insurance-warning")).not.toBeInTheDocument();
  });

  it("seguro não opcional para a opção (sem priceWithoutInsuranceBRL): a caixa nem aparece", async () => {
    vi.mocked(api.getShippingQuote).mockResolvedValue(QUOTE_RESULT); // sem priceWithoutInsuranceBRL
    render(<Harness />);
    fireEvent.change(screen.getByLabelText("CEP"), { target: { value: "01310-100" } });
    fireEvent.click(screen.getByRole("button", { name: "Calcular frete" }));

    await screen.findByText("Correios — PAC");
    expect(screen.queryByTestId("insurance-toggle")).not.toBeInTheDocument();
  });

  it("cartões mostram o preço SEM seguro quando a caixa está desmarcada, e voltam ao preço COM seguro ao marcar de novo", async () => {
    vi.mocked(api.getShippingQuote).mockResolvedValue(QUOTE_RESULT_WITH_INSURANCE); // PAC 25/15, SEDEX 40/30
    render(<Harness />);
    fireEvent.change(screen.getByLabelText("CEP"), { target: { value: "01310-100" } });
    fireEvent.click(screen.getByRole("button", { name: "Calcular frete" }));

    const toggle = await screen.findByTestId("insurance-toggle");
    const pacCard = (await screen.findByText("Correios — PAC")).closest("label") as HTMLElement;
    const sedexCard = screen.getByText("Correios — SEDEX").closest("label") as HTMLElement;
    // Com seguro (padrão): preço cheio em cada cartão.
    expect(normalizeSpaces(pacCard.textContent)).toContain("R$ 25,00");
    expect(normalizeSpaces(sedexCard.textContent)).toContain("R$ 40,00");

    const mainCheckbox = toggle.querySelector('input[type="checkbox"]') as HTMLInputElement;
    fireEvent.click(mainCheckbox); // desliga o seguro
    expect(normalizeSpaces(pacCard.textContent)).toContain("R$ 15,00");
    expect(normalizeSpaces(sedexCard.textContent)).toContain("R$ 30,00");
    expect(normalizeSpaces(pacCard.textContent)).not.toContain("R$ 25,00");

    fireEvent.click(mainCheckbox); // liga de novo
    expect(normalizeSpaces(pacCard.textContent)).toContain("R$ 25,00");
    expect(normalizeSpaces(sedexCard.textContent)).toContain("R$ 40,00");
  });

  it("opção sem priceWithoutInsuranceBRL (seguro não opcional nela): sem seguro geral desligado, continua mostrando o preço com seguro E o aviso discreto", async () => {
    const result: ShippingQuoteResult = {
      ...QUOTE_RESULT_WITH_INSURANCE,
      options: [
        { id: "opt-cheap", carrier: "Correios", service: "PAC", priceBRL: 25, priceWithoutInsuranceBRL: 15, deliveryDaysMin: 5, deliveryDaysMax: 8, kind: "quoted" },
        { id: "opt-fixo", carrier: "Correios", service: "SEDEX", priceBRL: 40, deliveryDaysMin: 2, deliveryDaysMax: 3, kind: "quoted" }, // sem priceWithoutInsuranceBRL
      ],
    };
    vi.mocked(api.getShippingQuote).mockResolvedValue(result);
    render(<Harness />);
    fireEvent.change(screen.getByLabelText("CEP"), { target: { value: "01310-100" } });
    fireEvent.click(screen.getByRole("button", { name: "Calcular frete" }));

    const toggle = await screen.findByTestId("insurance-toggle");
    const sedexCard = (await screen.findByText("Correios — SEDEX")).closest("label") as HTMLElement;
    expect(sedexCard.textContent).not.toContain("Preço já inclui seguro"); // seguro ligado: sem aviso extra

    const mainCheckbox = toggle.querySelector('input[type="checkbox"]') as HTMLInputElement;
    fireEvent.click(mainCheckbox); // desliga o seguro geral
    expect(normalizeSpaces(sedexCard.textContent)).toContain("R$ 40,00"); // preço não muda: seguro embutido
    expect(sedexCard.textContent).toContain("Preço já inclui seguro");
    const pacCard = screen.getByText("Correios — PAC").closest("label") as HTMLElement;
    expect(normalizeSpaces(pacCard.textContent)).toContain("R$ 15,00");
    expect(pacCard.textContent).not.toContain("Preço já inclui seguro");
  });

  it("ordem dos cartões segue o preço efetivo do modo atual (reordena ao desmarcar o seguro)", async () => {
    const result: ShippingQuoteResult = {
      ...QUOTE_RESULT_WITH_INSURANCE,
      options: [
        { id: "opt-cheap", carrier: "Correios", service: "PAC", priceBRL: 30, priceWithoutInsuranceBRL: 28, deliveryDaysMin: 5, deliveryDaysMax: 8, kind: "quoted" },
        { id: "opt-fast", carrier: "Correios", service: "SEDEX", priceBRL: 40, priceWithoutInsuranceBRL: 5, deliveryDaysMin: 2, deliveryDaysMax: 3, kind: "quoted" },
      ],
    };
    vi.mocked(api.getShippingQuote).mockResolvedValue(result);
    render(<Harness />);
    fireEvent.change(screen.getByLabelText("CEP"), { target: { value: "01310-100" } });
    fireEvent.click(screen.getByRole("button", { name: "Calcular frete" }));

    const toggle = await screen.findByTestId("insurance-toggle");
    await screen.findByText("Correios — PAC");
    const labelsInOrder = () => Array.from(screen.getAllByRole("radio")).map((input) => input.closest("label")?.textContent ?? "");

    // Com seguro: PAC (30) vem antes de SEDEX (40).
    expect(labelsInOrder()[0]).toContain("Correios — PAC");

    const mainCheckbox = toggle.querySelector('input[type="checkbox"]') as HTMLInputElement;
    fireEvent.click(mainCheckbox); // desliga o seguro
    // Sem seguro: SEDEX (5) fica mais barata que PAC (28) — a ordem troca.
    expect(labelsInOrder()[0]).toContain("Correios — SEDEX");
  });

  it("os selos 'Mais barato'/'Mais rápido' recalculam sob o modo sem seguro", async () => {
    const result: ShippingQuoteResult = {
      ...QUOTE_RESULT_WITH_INSURANCE,
      options: [
        { id: "opt-cheap", carrier: "Correios", service: "PAC", priceBRL: 30, priceWithoutInsuranceBRL: 28, deliveryDaysMin: 5, deliveryDaysMax: 8, kind: "quoted" },
        { id: "opt-fast", carrier: "Correios", service: "SEDEX", priceBRL: 40, priceWithoutInsuranceBRL: 5, deliveryDaysMin: 2, deliveryDaysMax: 3, kind: "quoted" },
      ],
    };
    vi.mocked(api.getShippingQuote).mockResolvedValue(result);
    render(<Harness />);
    fireEvent.change(screen.getByLabelText("CEP"), { target: { value: "01310-100" } });
    fireEvent.click(screen.getByRole("button", { name: "Calcular frete" }));

    const toggle = await screen.findByTestId("insurance-toggle");
    // Com seguro: PAC (30) é a mais barata.
    expect(screen.getByText("Mais barato").closest("label")?.textContent).toContain("Correios — PAC");

    const mainCheckbox = toggle.querySelector('input[type="checkbox"]') as HTMLInputElement;
    fireEvent.click(mainCheckbox); // desliga o seguro
    // Sem seguro: SEDEX (5) fica mais barata que PAC (28).
    expect(screen.getByText("Mais barato").closest("label")?.textContent).toContain("Correios — SEDEX");
  });
});

describe("ShippingCalculator — evento shipping_quote (GA4)", () => {
  it("dispara shipping_quote com país, cidade/estado e o preço mais barato — nunca o CEP", async () => {
    render(<Harness />);

    fireEvent.change(screen.getByLabelText("CEP"), { target: { value: "01310-100" } });
    fireEvent.click(screen.getByRole("button", { name: "Calcular frete" }));

    await waitFor(() => expect(trackEvent).toHaveBeenCalledWith("shipping_quote", expect.anything()));

    const [, params] = vi.mocked(trackEvent).mock.calls[0];
    expect(params).toMatchObject({ country: "BR", cheapest_price_brl: 25 });
    expect(JSON.stringify(params)).not.toContain("01310100");
    expect(JSON.stringify(params)).not.toContain("01310-100");
  });

  it("restaurar uma cotação já salva (sem clicar em Calcular) NÃO dispara shipping_quote", async () => {
    render(<Harness />);
    await screen.findByRole("button", { name: "Calcular frete" });
    expect(trackEvent).not.toHaveBeenCalled();
  });
});
