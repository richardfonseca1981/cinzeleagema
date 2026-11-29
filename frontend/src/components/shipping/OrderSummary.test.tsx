import { afterEach, describe, expect, it } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import i18n from "../../i18n";
import { OrderSummary } from "./OrderSummary";
import type { OrderTotals } from "../../lib/shipping/money";
import type { ShippingOption } from "../../lib/shipping/types";
import type { ShippingSummary } from "../../lib/shipping/summary";

afterEach(async () => {
  cleanup();
  await i18n.changeLanguage("pt-BR");
});

const totals: OrderTotals = { lineCents: [10000], subtotalCents: 10000, shippingCents: 2200, totalCents: 12200 };

const pac: ShippingOption = { id: "pac", carrier: "Correios", service: "PAC", priceBRL: 30, priceWithoutInsuranceBRL: 22, deliveryDaysMin: 5, deliveryDaysMax: 8, kind: "quoted" };

function quoted(over: Partial<Extract<ShippingSummary, { kind: "quoted" }>> = {}): ShippingSummary {
  return {
    kind: "quoted",
    option: pac,
    international: false,
    taxesNotIncluded: false,
    fresh: true,
    insuranceAvailable: true,
    insuranceEnabled: true,
    insuranceAcknowledged: false,
    insuranceValueBRL: 2500,
    ...over,
  };
}

// Rodapé do resumo: o texto depende do estado real do seguro — nunca afirma
// "ciente do risco" antes da caixa de ciência ser marcada (bug corrigido em
// fix/seguro-precos-e-ciencia).
describe("OrderSummary — rodapé do seguro opcional", () => {
  it("seguro marcado: hint de 'incluído', nunca menciona ciência", () => {
    render(<OrderSummary totals={totals} summary={quoted({ insuranceEnabled: true, insuranceAcknowledged: false })} exchangeRate={null} />);
    expect(screen.getByTestId("insurance-hint")).toHaveTextContent("Seguro do envio incluído.");
  });

  it("seguro desmarcado SEM ciência: pede para confirmar a ciência, não afirma que o comprador já está ciente", () => {
    render(<OrderSummary totals={totals} summary={quoted({ insuranceEnabled: false, insuranceAcknowledged: false })} exchangeRate={null} />);
    expect(screen.getByTestId("insurance-hint")).toHaveTextContent("Frete sem seguro. Confirme a ciência do risco para continuar.");
  });

  it("seguro desmarcado COM ciência: afirma que o comprador está ciente do risco", () => {
    render(<OrderSummary totals={totals} summary={quoted({ insuranceEnabled: false, insuranceAcknowledged: true })} exchangeRate={null} />);
    expect(screen.getByTestId("insurance-hint")).toHaveTextContent("Frete sem seguro, você está ciente do risco.");
  });

  it("os mesmos três textos em inglês", async () => {
    await i18n.changeLanguage("en");

    const { rerender } = render(<OrderSummary totals={totals} summary={quoted({ insuranceEnabled: true, insuranceAcknowledged: false })} exchangeRate={null} />);
    expect(screen.getByTestId("insurance-hint")).toHaveTextContent("Shipping insurance included.");

    rerender(<OrderSummary totals={totals} summary={quoted({ insuranceEnabled: false, insuranceAcknowledged: false })} exchangeRate={null} />);
    expect(screen.getByTestId("insurance-hint")).toHaveTextContent("Shipping without insurance. Confirm that you understand the risk to continue.");

    rerender(<OrderSummary totals={totals} summary={quoted({ insuranceEnabled: false, insuranceAcknowledged: true })} exchangeRate={null} />);
    expect(screen.getByTestId("insurance-hint")).toHaveTextContent("Shipping without insurance, you have acknowledged the risk.");
  });

  it("seguro não opcional para a opção (insuranceAvailable false): nenhum hint aparece", () => {
    render(<OrderSummary totals={totals} summary={quoted({ insuranceAvailable: false, insuranceEnabled: true, insuranceAcknowledged: false })} exchangeRate={null} />);
    expect(screen.queryByTestId("insurance-hint")).not.toBeInTheDocument();
  });
});
