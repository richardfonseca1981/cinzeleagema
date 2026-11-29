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
