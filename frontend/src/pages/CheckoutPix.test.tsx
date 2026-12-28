import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, waitFor, fireEvent } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import "../i18n";
import { CheckoutPix, __setPollIntervalForTests } from "./CheckoutPix";
import { ConsentProvider } from "../lib/consent";
import { CartProvider } from "../lib/cart";
import { ToastProvider } from "../components/Toast";
import { savePixSession } from "../lib/payments/session";
import type { CheckoutResult, CheckoutStatusResult } from "../lib/payments/types";

vi.mock("../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api")>();
  return { ...actual, api: { ...actual.api, getCheckoutStatus: vi.fn() } };
});

// Mesma convenção de Checkout.test.tsx/CheckoutPayment.test.tsx — mocka só
// trackEvent (nunca chama gtag de verdade nos testes).
vi.mock("../lib/analytics", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/analytics")>();
  return { ...actual, trackEvent: vi.fn() };
});

import { api, ApiError } from "../lib/api";
import { trackEvent } from "../lib/analytics";

const mockedGetStatus = vi.mocked(api.getCheckoutStatus);
const mockedTrackEvent = vi.mocked(trackEvent);

const ORDER_ID = "token-publico-abc";

const PIX_RESULT: CheckoutResult = {
  orderId: ORDER_ID,
  totalAmount: "535.7",
  summary: { itemsTotal: "500", shippingCost: "35.7", insuranceCost: "0" },
  pixCopyPaste: "00020126FAKE-PIX-COPIA-E-COLA",
  pixQrCode: "ZmFrZS1xcg==",
  expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
};

function statusResult(overrides: Partial<CheckoutStatusResult> = {}): CheckoutStatusResult {
  return { orderStatus: "aguardando_pagamento", paymentStatus: "pending", expiresAt: PIX_RESULT.expiresAt, ...overrides };
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={[`/checkout/${ORDER_ID}`]}>
      <ConsentProvider>
        <CartProvider>
          <ToastProvider>
            <Routes>
              <Route path="/checkout/:orderId" element={<CheckoutPix />} />
              <Route path="/catalogo" element={<p data-testid="catalog-page" />} />
            </Routes>
          </ToastProvider>
        </CartProvider>
      </ConsentProvider>
    </MemoryRouter>
  );
}

beforeEach(() => {
  sessionStorage.clear();
  mockedGetStatus.mockReset();
  mockedTrackEvent.mockReset();
  __setPollIntervalForTests(15);
  Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
});

afterEach(() => {
  cleanup();
  __setPollIntervalForTests(4000);
});

describe("CheckoutPix", () => {
  it("com dados do Pix no sessionStorage (mesma aba/F5): mostra QR, código para copiar e os totais", async () => {
    savePixSession(PIX_RESULT);
    mockedGetStatus.mockResolvedValue(statusResult());
    renderPage();

    await waitFor(() => expect(screen.getByAltText("QR Code do Pix")).toBeInTheDocument());
    expect(screen.getByDisplayValue(PIX_RESULT.pixCopyPaste)).toBeInTheDocument();
    expect(screen.getByText("R$ 535,70")).toBeInTheDocument();
  });

  it("sem dados do Pix no sessionStorage (outro dispositivo/sessão): mostra aviso, sem QR, mas mantém o status", async () => {
    mockedGetStatus.mockResolvedValue(statusResult());
    renderPage();

    await waitFor(() => expect(screen.getByTestId("no-local-pix-data")).toBeInTheDocument());
    expect(screen.queryByAltText("QR Code do Pix")).not.toBeInTheDocument();
  });

  it("poll até 'pago': troca para a tela de sucesso e PARA de pollar", async () => {
    savePixSession(PIX_RESULT);
    mockedGetStatus.mockResolvedValueOnce(statusResult()).mockResolvedValue(statusResult({ orderStatus: "pago", paymentStatus: "approved" }));
    renderPage();

    await waitFor(() => expect(screen.getByText("Pagamento confirmado!")).toBeInTheDocument());
    const callsAtSuccess = mockedGetStatus.mock.calls.length;

    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(mockedGetStatus.mock.calls.length).toBe(callsAtSuccess); // não continuou pollando
  });

  it("poll até 'expirado': mostra a mensagem de peça liberada", async () => {
    savePixSession(PIX_RESULT);
    mockedGetStatus.mockResolvedValueOnce(statusResult()).mockResolvedValue(statusResult({ orderStatus: "expirado", paymentStatus: "expired" }));
    renderPage();

    await waitFor(() => expect(screen.getByText("Pix expirado")).toBeInTheDocument());
    expect(screen.getByText(/peça foi liberada/)).toBeInTheDocument();
  });

  it("404 pedido_nao_encontrado: mostra tela de 'não encontrado', sem tentar de novo", async () => {
    mockedGetStatus.mockRejectedValue(new ApiError(404, "pedido_nao_encontrado"));
    renderPage();

    await waitFor(() => expect(screen.getByText("Pedido não encontrado")).toBeInTheDocument());
    const calls = mockedGetStatus.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(mockedGetStatus.mock.calls.length).toBe(calls);
  });

  it("404 checkout_indisponivel (flag do backend desligada): mensagem neutra, sem tentar de novo", async () => {
    mockedGetStatus.mockRejectedValue(new ApiError(404, "checkout_indisponivel"));
    renderPage();

    await waitFor(() => expect(screen.getByText("Checkout indisponível")).toBeInTheDocument());
  });

  it("erro de rede transitório: NÃO perde a tela (continua mostrando aguardando pagamento) e se recupera no próximo ciclo", async () => {
    savePixSession(PIX_RESULT);
    mockedGetStatus
      .mockResolvedValueOnce(statusResult())
      .mockRejectedValueOnce(new Error("network down"))
      .mockResolvedValue(statusResult());
    renderPage();

    await waitFor(() => expect(screen.getByTestId("pix-countdown")).toBeInTheDocument());
    await waitFor(() => expect(screen.getByTestId("poll-issue")).toBeInTheDocument());
    // a tela principal do Pix continua visível durante a falha transitória
    expect(screen.getByAltText("QR Code do Pix")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId("poll-issue")).not.toBeInTheDocument());
  });

  it("botão 'Copiar código Pix': copia o pixCopyPaste para a área de transferência", async () => {
    savePixSession(PIX_RESULT);
    mockedGetStatus.mockResolvedValue(statusResult());
    renderPage();

    await waitFor(() => expect(screen.getByAltText("QR Code do Pix")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Copiar código Pix" }));

    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith(PIX_RESULT.pixCopyPaste));
  });
});

describe("CheckoutPix — GA4 purchase na aprovação (feat/pix-prontidao-aviso-analytics)", () => {
  const ITEMS = [
    { productId: "prod-1", sku: "AME-001", name: "Ametista Lapidada" },
    { productId: "prod-2", sku: null, name: "Quartzo Rosa" },
  ];

  it("pago: dispara 'purchase' com transaction_id/value/currency/items, sem dado pessoal", async () => {
    savePixSession(PIX_RESULT, ITEMS);
    mockedGetStatus.mockResolvedValue(statusResult({ orderStatus: "pago", paymentStatus: "approved" }));
    renderPage();

    await waitFor(() => expect(screen.getByText("Pagamento confirmado!")).toBeInTheDocument());
    await waitFor(() => expect(mockedTrackEvent).toHaveBeenCalledWith("purchase", expect.anything()));

    const [, params] = mockedTrackEvent.mock.calls.find(([name]) => name === "purchase")!;
    expect(params).toEqual({
      transaction_id: ORDER_ID,
      value: 535.7,
      currency: "BRL",
      items: [
        { item_id: "AME-001", item_name: "Ametista Lapidada" },
        { item_id: "prod-2", item_name: "Quartzo Rosa" },
      ],
    });
    expect(JSON.stringify(params)).not.toMatch(/nome|telefone|email|cpf|endereco|endereço/i);
  });

  it("pendente: NUNCA dispara 'purchase'", async () => {
    savePixSession(PIX_RESULT, ITEMS);
    mockedGetStatus.mockResolvedValue(statusResult({ orderStatus: "aguardando_pagamento", paymentStatus: "pending" }));
    renderPage();

    await waitFor(() => expect(screen.getByTestId("pix-countdown")).toBeInTheDocument());
    expect(mockedTrackEvent).not.toHaveBeenCalledWith("purchase", expect.anything());
  });

  it("rejeitado/cancelado: NUNCA dispara 'purchase'", async () => {
    savePixSession(PIX_RESULT, ITEMS);
    mockedGetStatus.mockResolvedValue(statusResult({ orderStatus: "cancelado", paymentStatus: "rejected" }));
    renderPage();

    await waitFor(() => expect(screen.getByText("Pedido cancelado")).toBeInTheDocument());
    expect(mockedTrackEvent).not.toHaveBeenCalledWith("purchase", expect.anything());
  });

  it("expirado: NUNCA dispara 'purchase'", async () => {
    savePixSession(PIX_RESULT, ITEMS);
    mockedGetStatus.mockResolvedValue(statusResult({ orderStatus: "expirado", paymentStatus: "expired" }));
    renderPage();

    await waitFor(() => expect(screen.getByText("Pix expirado")).toBeInTheDocument());
    expect(mockedTrackEvent).not.toHaveBeenCalledWith("purchase", expect.anything());
  });

  it("recarregar a página de confirmação (F5) depois de já aprovado: NÃO dispara de novo", async () => {
    savePixSession(PIX_RESULT, ITEMS);
    mockedGetStatus.mockResolvedValue(statusResult({ orderStatus: "pago", paymentStatus: "approved" }));
    const first = renderPage();
    await waitFor(() => expect(mockedTrackEvent).toHaveBeenCalledWith("purchase", expect.anything()));
    first.unmount();

    mockedTrackEvent.mockClear();
    // F5 de verdade recarregaria o sessionStorage do zero — aqui simulamos
    // mantendo o mesmo sessionStorage (savePixSession de novo, mesmo
    // orderId) e remontando a página, exatamente o que persiste de verdade.
    savePixSession(PIX_RESULT, ITEMS);
    renderPage();

    await waitFor(() => expect(screen.getByText("Pagamento confirmado!")).toBeInTheDocument());
    expect(mockedTrackEvent).not.toHaveBeenCalledWith("purchase", expect.anything());
  });

  it("sem pixData no sessionStorage (outro dispositivo): não dispara (sem valor/itens confiáveis para reportar)", async () => {
    mockedGetStatus.mockResolvedValue(statusResult({ orderStatus: "pago", paymentStatus: "approved" }));
    renderPage();

    await waitFor(() => expect(screen.getByText("Pagamento confirmado!")).toBeInTheDocument());
    expect(mockedTrackEvent).not.toHaveBeenCalledWith("purchase", expect.anything());
  });

  // Mesmo helper (trackEvent -> gtag) que whatsapp_click/generate_lead usam —
  // nenhum gate de consentimento próprio (ver Checkout.test.tsx, mesmo
  // critério). "Respeita consentimento" aqui significa exatamente isto: não
  // reimplementar nem contornar o Consent Mode v2 do Google.
  it("usa o mesmo trackEvent de lib/analytics que whatsapp_click/generate_lead — nenhum gate de consentimento próprio", async () => {
    savePixSession(PIX_RESULT, ITEMS);
    mockedGetStatus.mockResolvedValue(statusResult({ orderStatus: "pago", paymentStatus: "approved" }));
    renderPage();

    await waitFor(() => expect(mockedTrackEvent).toHaveBeenCalledWith("purchase", expect.anything()));
    const [, params] = mockedTrackEvent.mock.calls.find(([name]) => name === "purchase")!;
    expect(params).not.toHaveProperty("consent");
  });
});
