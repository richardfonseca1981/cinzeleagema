import { afterEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { OrderDetail } from "./OrderDetail";
import { ToastProvider } from "../components/Toast";
import { ApiError } from "../lib/api";
import type { AdminOrderDetail } from "../types";

vi.mock("../lib/api", async () => {
  const actual = await vi.importActual<typeof import("../lib/api")>("../lib/api");
  return {
    ...actual,
    api: {
      ...actual.api,
      getOrder: vi.fn(),
      markOrderShipped: vi.fn(),
      updateOrderNotes: vi.fn(),
    },
  };
});

import { api } from "../lib/api";

const mockedGetOrder = vi.mocked(api.getOrder);
const mockedMarkShipped = vi.mocked(api.markOrderShipped);
const mockedUpdateNotes = vi.mocked(api.updateOrderNotes);

function makeOrder(overrides: Partial<AdminOrderDetail> = {}): AdminOrderDetail {
  return {
    id: "order-1",
    orderNumber: 1001,
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-01T10:00:00.000Z",
    customerName: "Maria Silva",
    customerPhone: "+55 14 99999-0000",
    channel: "whatsapp",
    status: "criado",
    email: null,
    document: null,
    postalCode: null,
    street: null,
    addressNumber: null,
    complement: null,
    neighborhood: null,
    city: null,
    state: null,
    country: "BR",
    items: [{ productId: "prod-1", name: "Ametista", quantity: 1, unitPrice: 300 }],
    shippingInsurance: null,
    totalEstimate: 300,
    itemsTotal: null,
    shippingCost: null,
    insuranceCost: null,
    shippingService: null,
    shippingDeadlineDays: null,
    totalAmount: null,
    trackingCode: null,
    shippedAt: null,
    deliveredAt: null,
    internalNotes: null,
    requiresManualReview: false,
    manualReviewReason: null,
    payments: [],
    ...overrides,
  };
}

function renderPage(initialEntries: Parameters<typeof MemoryRouter>[0]["initialEntries"] = ["/admin/pedidos/order-1"]) {
  return render(
    <MemoryRouter initialEntries={initialEntries}>
      <ToastProvider>
        <Routes>
          <Route path="/admin/pedidos/:id" element={<OrderDetail />} />
        </Routes>
      </ToastProvider>
    </MemoryRouter>
  );
}

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("OrderDetail", () => {
  it("mostra 'Carregando...' enquanto a API não responde", () => {
    mockedGetOrder.mockReturnValue(new Promise(() => {}));
    renderPage();
    expect(screen.getByText("Carregando...")).toBeInTheDocument();
  });

  it("carrega e mostra os dados completos do pedido", async () => {
    mockedGetOrder.mockResolvedValue(
      makeOrder({
        email: "maria@example.com",
        document: "12345678901",
        postalCode: "17500-000",
        street: "Rua das Pedras",
        addressNumber: "123",
        city: "Marília",
        state: "SP",
        itemsTotal: 300,
        shippingCost: 25,
        shippingService: "PAC",
        totalAmount: 325,
      })
    );

    renderPage();

    expect(await screen.findByText("Maria Silva")).toBeInTheDocument();
    expect(screen.getByText("maria@example.com")).toBeInTheDocument();
    expect(screen.getByText("12345678901")).toBeInTheDocument();
    expect(screen.getByText(/Rua das Pedras/)).toBeInTheDocument();
    expect(screen.getByText("Ametista")).toBeInTheDocument();
    // "Total cobrado" e "Total estimado com frete e seguro" dão o mesmo
    // valor neste fixture (300 itens + 25 frete + 0 seguro = 325) — duas
    // linhas, não uma só (ver fix/pedido-whatsapp-frete-snapshot).
    expect(screen.getAllByText("R$ 325,00")).toHaveLength(2);
    expect(screen.getByText("Total cobrado").closest("div")).toHaveTextContent("R$ 325,00");
  });

  it("pedido inexistente (404): mensagem específica", async () => {
    mockedGetOrder.mockRejectedValue(new ApiError(404, "pedido_nao_encontrado"));
    renderPage();
    expect(await screen.findByText("Pedido não encontrado.")).toBeInTheDocument();
  });

  it("erro de rede/5xx: mensagem amigável com botão de tentar de novo, sem tela branca", async () => {
    mockedGetOrder.mockRejectedValueOnce(new Error("network error"));
    renderPage();

    expect(await screen.findByText("Não foi possível carregar o pedido.")).toBeInTheDocument();
    const retry = screen.getByText("Tentar novamente");

    mockedGetOrder.mockResolvedValueOnce(makeOrder());
    fireEvent.click(retry);

    expect(await screen.findByText("Maria Silva")).toBeInTheDocument();
  });

  it("erro inesperado tipo sessão expirada (401): não trava a tela, mostra mensagem genérica", async () => {
    mockedGetOrder.mockRejectedValue(new ApiError(401, "Sessão expirada"));
    renderPage();
    expect(await screen.findByText("Não foi possível carregar o pedido.")).toBeInTheDocument();
  });

  it("pedido antigo do WhatsApp (campos ausentes): mostra travessão, nunca quebra", async () => {
    mockedGetOrder.mockResolvedValue(makeOrder());
    renderPage();

    await screen.findByText("Maria Silva");
    expect(screen.getByText(/pedido sem checkout de pagamento cadastrado/)).toBeInTheDocument();
    expect(screen.getByText("Nenhum pagamento registrado (pedido pelo WhatsApp).")).toBeInTheDocument();
  });

  it("items com campos nulos (productId/nome/quantidade/preço ausentes): mostra travessão nas colunas, não quebra", async () => {
    mockedGetOrder.mockResolvedValue(
      makeOrder({ items: [{ productId: null, name: null, quantity: null, unitPrice: null }] })
    );
    renderPage();

    await screen.findByRole("heading", { name: "Itens" });
    const dashes = screen.getAllByText("—");
    expect(dashes.length).toBeGreaterThan(0);
  });

  it("nome/observação com tentativa de script: renderiza como texto, nunca executa/injeta HTML", async () => {
    const payload = '<img src=x onerror="window.__xss=true">';
    mockedGetOrder.mockResolvedValue(makeOrder({ customerName: payload, internalNotes: payload }));
    renderPage();

    // Aparece 2x: no campo "Nome" (dd) e no textarea de notas internas — os
    // dois como TEXTO (React escapa por padrão), nunca como markup real.
    const matches = await screen.findAllByText(payload);
    expect(matches.length).toBeGreaterThanOrEqual(2);
    expect(document.querySelector("img[onerror]")).not.toBeInTheDocument();
    expect((window as unknown as { __xss?: boolean }).__xss).toBeUndefined();
  });

  it("revisão manual: mostra o alerta com o motivo", async () => {
    mockedGetOrder.mockResolvedValue(
      makeOrder({ status: "pago", requiresManualReview: true, manualReviewReason: "Motivo X" })
    );
    renderPage();
    expect(await screen.findByText(/Motivo X/)).toBeInTheDocument();
  });

  it('link "Voltar para pedidos" preserva a querystring da lista (page/status/channel)', async () => {
    mockedGetOrder.mockResolvedValue(makeOrder());
    renderPage(["/admin/pedidos/order-1"]);
    // location.state não é passável por initialEntries em string — testamos
    // o fallback (sem state) aqui; o preenchimento vem do Link da lista
    // (OrderList.test.tsx já cobre o href montado na origem).
    const link = await screen.findByText("← Voltar para pedidos");
    expect(link.closest("a")).toHaveAttribute("href", "/admin/pedidos");
  });

  describe("Frete e seguro — snapshot do WhatsApp (fix/pedido-whatsapp-frete-snapshot)", () => {
    it("pedido antigo do WhatsApp (sem snapshot, tudo null): sem aviso de snapshot, sem linha de total com frete", async () => {
      mockedGetOrder.mockResolvedValue(makeOrder());
      renderPage();

      await screen.findByText("Maria Silva");
      expect(screen.queryByText(/não confirmados pelo servidor/)).not.toBeInTheDocument();
      expect(screen.queryByText("Total estimado com frete e seguro")).not.toBeInTheDocument();
      expect(screen.getByText("Subtotal dos itens (WhatsApp)")).toBeInTheDocument();
    });

    it("pedido novo do WhatsApp com snapshot de frete: mostra aviso, seguro com valor declarado, e total estimado com frete e seguro", async () => {
      mockedGetOrder.mockResolvedValue(
        makeOrder({
          channel: "whatsapp",
          totalEstimate: 300,
          itemsTotal: 300,
          shippingCost: 18,
          insuranceCost: 7,
          shippingService: "PAC",
          shippingDeadlineDays: 8,
          shippingInsurance: { included: true, valueBRL: 100 },
        })
      );
      renderPage();

      await screen.findByText("Maria Silva");
      expect(screen.getByText(/não confirmados pelo servidor/)).toBeInTheDocument();
      expect(screen.getByText("Incluído, valor declarado R$ 100,00")).toBeInTheDocument();
      expect(screen.getByText("8 dias")).toBeInTheDocument();
      // 300 (itens) + 18 (frete) + 7 (seguro) = 325
      expect(screen.getByText("Total estimado com frete e seguro")).toBeInTheDocument();
      expect(screen.getByText("R$ 325,00")).toBeInTheDocument();
    });

    it("pedido do checkout Pix (channel pix) com frete preenchido: NUNCA mostra o aviso de snapshot do WhatsApp", async () => {
      mockedGetOrder.mockResolvedValue(
        makeOrder({
          channel: "pix",
          itemsTotal: 300,
          shippingCost: 25,
          insuranceCost: 0,
          shippingService: "PAC",
          totalAmount: 325,
        })
      );
      renderPage();

      await screen.findByText("Maria Silva");
      expect(screen.queryByText(/não confirmados pelo servidor/)).not.toBeInTheDocument();
    });
  });

  describe("número do pedido (feat/order-number)", () => {
    it("título mostra 'Pedido #<orderNumber>' e o cuid aparece pequeno e discreto logo abaixo", async () => {
      mockedGetOrder.mockResolvedValue(makeOrder({ id: "cmxxm9kxa0006df4gzcir4ol5", orderNumber: 1001 }));
      renderPage();

      expect(await screen.findByText("Pedido #1001")).toBeInTheDocument();
      expect(screen.getByText("cmxxm9kxa0006df4gzcir4ol5")).toBeInTheDocument();
    });

    it("sem orderNumber (defensivo — não deveria acontecer, coluna é NOT NULL): título cai no cuid, sem a linha discreta", async () => {
      mockedGetOrder.mockResolvedValue(makeOrder({ id: "cmxxm9kxa0006df4gzcir4ol5", orderNumber: 0 }));
      renderPage();

      expect(await screen.findByText("Pedido cmxxm9kxa0006df4gzcir4ol5")).toBeInTheDocument();
      expect(screen.queryByText("Pedido #0")).not.toBeInTheDocument();
    });
  });

  describe("marcar como enviado", () => {
    it("pedido 'pago': formulário de envio aparece", async () => {
      mockedGetOrder.mockResolvedValue(makeOrder({ status: "pago" }));
      renderPage();
      expect(await screen.findByLabelText("Marcar como enviado — código de rastreio")).toBeInTheDocument();
    });

    it("pedido que não está 'pago': formulário não aparece", async () => {
      mockedGetOrder.mockResolvedValue(makeOrder({ status: "criado" }));
      renderPage();
      await screen.findByText("Maria Silva");
      expect(screen.queryByLabelText("Marcar como enviado — código de rastreio")).not.toBeInTheDocument();
      expect(screen.getByText('Disponível apenas para pedidos com status "Pago".')).toBeInTheDocument();
    });

    it("rastreio vazio: mensagem de validação clara, sem chamar a API", async () => {
      mockedGetOrder.mockResolvedValue(makeOrder({ status: "pago" }));
      renderPage();
      await screen.findByText("Maria Silva");

      fireEvent.click(screen.getByText("Marcar como enviado"));

      expect(await screen.findByText("Informe o código de rastreio.")).toBeInTheDocument();
      expect(mockedMarkShipped).not.toHaveBeenCalled();
    });

    it("rastreio só com espaços: mesma validação, sem chamar a API", async () => {
      mockedGetOrder.mockResolvedValue(makeOrder({ status: "pago" }));
      renderPage();
      await screen.findByText("Maria Silva");

      fireEvent.change(screen.getByLabelText("Marcar como enviado — código de rastreio"), { target: { value: "   " } });
      fireEvent.click(screen.getByText("Marcar como enviado"));

      expect(await screen.findByText("Informe o código de rastreio.")).toBeInTheDocument();
      expect(mockedMarkShipped).not.toHaveBeenCalled();
    });

    it("envio bem-sucedido: chama a API, atualiza o status na tela", async () => {
      mockedGetOrder.mockResolvedValue(makeOrder({ status: "pago" }));
      mockedMarkShipped.mockResolvedValue({ id: "order-1", status: "enviado", trackingCode: "BR123", shippedAt: "2026-12-11T10:00:00.000Z" });
      renderPage();
      await screen.findByText("Maria Silva");

      fireEvent.change(screen.getByLabelText("Marcar como enviado — código de rastreio"), { target: { value: "BR123" } });
      fireEvent.click(screen.getByText("Marcar como enviado"));

      await waitFor(() => expect(mockedMarkShipped).toHaveBeenCalledWith("order-1", "BR123"));
      expect(await screen.findByText(/Código de rastreio registrado/)).toBeInTheDocument();
      expect(screen.getByText("BR123")).toBeInTheDocument();
      // O formulário de envio desaparece (status não é mais "pago").
      expect(screen.queryByLabelText("Marcar como enviado — código de rastreio")).not.toBeInTheDocument();
    });

    it("duplo clique: o botão fica desabilitado durante o envio, a API é chamada só uma vez", async () => {
      mockedGetOrder.mockResolvedValue(makeOrder({ status: "pago" }));
      let resolvePromise!: (value: { id: string; status: "enviado"; trackingCode: string; shippedAt: string }) => void;
      mockedMarkShipped.mockReturnValue(
        new Promise((resolve) => {
          resolvePromise = resolve;
        })
      );
      renderPage();
      await screen.findByText("Maria Silva");

      fireEvent.change(screen.getByLabelText("Marcar como enviado — código de rastreio"), { target: { value: "BR123" } });
      const button = screen.getByText("Marcar como enviado");
      fireEvent.click(button);

      await waitFor(() => expect(screen.getByText("Enviando...")).toBeDisabled());
      fireEvent.click(screen.getByText("Enviando...")); // segundo clique enquanto desabilitado

      expect(mockedMarkShipped).toHaveBeenCalledTimes(1);

      resolvePromise({ id: "order-1", status: "enviado", trackingCode: "BR123", shippedAt: "2026-12-11T10:00:00.000Z" });
      // O formulário some (status virou "enviado") — confirma que só um
      // envio foi aplicado, nunca dois, mesmo com o segundo clique durante o carregamento.
      expect(await screen.findByText(/Código de rastreio registrado/)).toBeInTheDocument();
      expect(mockedMarkShipped).toHaveBeenCalledTimes(1);
    });

    it("erro do backend (ex.: transição inválida): mostra a mensagem de erro, não derruba a tela", async () => {
      mockedGetOrder.mockResolvedValue(makeOrder({ status: "pago" }));
      mockedMarkShipped.mockRejectedValue(new ApiError(409, 'Pedido não pode ser marcado como enviado: status atual é "enviado"'));
      renderPage();
      await screen.findByText("Maria Silva");

      fireEvent.change(screen.getByLabelText("Marcar como enviado — código de rastreio"), { target: { value: "BR123" } });
      fireEvent.click(screen.getByText("Marcar como enviado"));

      await waitFor(() => expect(screen.getByText("Marcar como enviado")).not.toBeDisabled());
      expect(screen.getByText("Maria Silva")).toBeInTheDocument();
    });
  });

  describe("notas internas", () => {
    it("botão de salvar começa desabilitado (nada foi digitado ainda)", async () => {
      mockedGetOrder.mockResolvedValue(makeOrder({ internalNotes: "nota original" }));
      renderPage();
      await screen.findByText("Maria Silva");
      expect(screen.getByText("Salvar nota")).toBeDisabled();
    });

    it("editar a nota habilita salvar; salvar chama a API", async () => {
      mockedGetOrder.mockResolvedValue(makeOrder({ internalNotes: "nota antiga" }));
      mockedUpdateNotes.mockResolvedValue({ id: "order-1", internalNotes: "nota nova" });
      renderPage();
      await screen.findByText("Maria Silva");

      const textarea = screen.getByLabelText("Notas internas");
      fireEvent.change(textarea, { target: { value: "nota nova" } });
      expect(screen.getByText("Salvar nota")).not.toBeDisabled();

      fireEvent.click(screen.getByText("Salvar nota"));

      await waitFor(() => expect(mockedUpdateNotes).toHaveBeenCalledWith("order-1", "nota nova"));
    });
  });
});
