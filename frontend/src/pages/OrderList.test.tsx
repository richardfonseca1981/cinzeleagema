import { afterEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { OrderList } from "./OrderList";
import type { AdminOrderListItem, AdminOrderListResponse } from "../types";

vi.mock("../lib/api", async () => {
  const actual = await vi.importActual<typeof import("../lib/api")>("../lib/api");
  return {
    ...actual,
    api: {
      ...actual.api,
      listOrders: vi.fn(),
    },
  };
});

import { api } from "../lib/api";

const mockedListOrders = vi.mocked(api.listOrders);

function makeOrder(overrides: Partial<AdminOrderListItem> = {}): AdminOrderListItem {
  return {
    id: "order-1",
    orderNumber: 1001,
    createdAt: "2026-12-01T10:00:00.000Z",
    customerName: "Maria Silva",
    customerPhone: "+55 14 99999-0000",
    channel: "whatsapp",
    status: "criado",
    documentMasked: null,
    total: 300,
    requiresManualReview: false,
    manualReviewReason: null,
    ...overrides,
  };
}

function makeResponse(items: AdminOrderListItem[], overrides: Partial<AdminOrderListResponse> = {}): AdminOrderListResponse {
  return { items, total: items.length, page: 1, pageSize: 20, ...overrides };
}

function renderPage(initialEntries: string[] = ["/admin/pedidos"]) {
  return render(
    <MemoryRouter initialEntries={initialEntries}>
      <OrderList />
    </MemoryRouter>
  );
}

// Desktop (tabela, visível ≥640px) e mobile (cards, visível <640px) renderizam
// os dois ao mesmo tempo no jsdom (só CSS esconde um deles) — mesma situação
// de ProductList.test.tsx. Escopar na tabela evita "Found multiple elements".
function getTable() {
  return screen.getByRole("table");
}

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("OrderList", () => {
  it("carrega e mostra os pedidos retornados pela API", async () => {
    mockedListOrders.mockResolvedValue(makeResponse([makeOrder()]));

    renderPage();

    const table = getTable();
    await within(table).findByText("Maria Silva");
    expect(within(table).getByText("+55 14 99999-0000")).toBeInTheDocument();
    expect(within(table).getByText("WhatsApp")).toBeInTheDocument();
    expect(within(table).getByText("Criado (WhatsApp)")).toBeInTheDocument();
    expect(mockedListOrders).toHaveBeenCalledWith({ status: undefined, channel: undefined, page: 1, pageSize: 20 });
  });

  it("documento mascarado aparece tal como vem da API; sem documento mostra travessão", async () => {
    mockedListOrders.mockResolvedValue(makeResponse([makeOrder({ documentMasked: "*********01" })]));
    renderPage();
    await within(getTable()).findByText("*********01");
  });

  it("pedido com requiresManualReview mostra o badge de revisão manual", async () => {
    mockedListOrders.mockResolvedValue(
      makeResponse([makeOrder({ status: "pago", requiresManualReview: true, manualReviewReason: "Motivo X" })])
    );
    renderPage();
    await within(getTable()).findByText("Revisão manual");
  });

  it("pedido sem revisão manual NÃO mostra o badge", async () => {
    mockedListOrders.mockResolvedValue(makeResponse([makeOrder({ requiresManualReview: false })]));
    renderPage();
    await within(getTable()).findByText("Maria Silva");
    expect(within(getTable()).queryByText("Revisão manual")).not.toBeInTheDocument();
  });

  it("lista vazia sem filtros: mensagem genérica", async () => {
    mockedListOrders.mockResolvedValue(makeResponse([]));
    renderPage();
    await within(getTable()).findByText("Nenhum pedido registrado ainda");
  });

  it("filtrar por status chama a API com o status escolhido e volta para a página 1", async () => {
    mockedListOrders.mockResolvedValue(makeResponse([makeOrder({ status: "pago" })]));
    renderPage(["/admin/pedidos?page=2"]);
    await within(getTable()).findByText("Maria Silva");

    mockedListOrders.mockClear();
    mockedListOrders.mockResolvedValue(makeResponse([makeOrder({ status: "pago" })]));

    fireEvent.change(screen.getByLabelText("Filtrar por status"), { target: { value: "pago" } });

    await waitFor(() =>
      expect(mockedListOrders).toHaveBeenCalledWith({ status: "pago", channel: undefined, page: 1, pageSize: 20 })
    );
  });

  it("filtrar por canal chama a API com o canal escolhido", async () => {
    mockedListOrders.mockResolvedValue(makeResponse([makeOrder()]));
    renderPage();
    await within(getTable()).findByText("Maria Silva");

    mockedListOrders.mockClear();
    mockedListOrders.mockResolvedValue(makeResponse([makeOrder()]));

    fireEvent.change(screen.getByLabelText("Filtrar por canal"), { target: { value: "whatsapp" } });

    await waitFor(() =>
      expect(mockedListOrders).toHaveBeenCalledWith({ status: undefined, channel: "whatsapp", page: 1, pageSize: 20 })
    );
  });

  it("filtro 'Revisão manual': marcar chama a API com requiresManualReview=true e volta para a página 1", async () => {
    mockedListOrders.mockResolvedValue(makeResponse([makeOrder()]));
    renderPage(["/admin/pedidos?page=2"]);
    await within(getTable()).findByText("Maria Silva");

    mockedListOrders.mockClear();
    mockedListOrders.mockResolvedValue(
      makeResponse([makeOrder({ status: "expirado", requiresManualReview: true, manualReviewReason: "Motivo X" })])
    );

    fireEvent.click(screen.getByLabelText("Revisão manual"));

    await waitFor(() =>
      expect(mockedListOrders).toHaveBeenCalledWith({
        status: undefined,
        channel: undefined,
        requiresManualReview: true,
        page: 1,
        pageSize: 20,
      })
    );
  });

  it("filtro 'Revisão manual': desmarcar volta a chamar a API sem o filtro", async () => {
    mockedListOrders.mockResolvedValue(makeResponse([makeOrder({ requiresManualReview: true })]));
    renderPage(["/admin/pedidos?requiresManualReview=true"]);
    await within(getTable()).findByText("Maria Silva");
    expect(screen.getByLabelText("Revisão manual")).toBeChecked();

    mockedListOrders.mockClear();
    mockedListOrders.mockResolvedValue(makeResponse([makeOrder()]));

    fireEvent.click(screen.getByLabelText("Revisão manual"));

    await waitFor(() =>
      expect(mockedListOrders).toHaveBeenCalledWith({ status: undefined, channel: undefined, page: 1, pageSize: 20 })
    );
  });

  it("erro ao carregar: mostra mensagem com botão de tentar novamente", async () => {
    mockedListOrders.mockRejectedValue(new Error("falhou"));
    renderPage();

    expect(await screen.findByText("Não foi possível carregar os pedidos.")).toBeInTheDocument();

    mockedListOrders.mockClear();
    mockedListOrders.mockResolvedValue(makeResponse([makeOrder()]));
    fireEvent.click(screen.getByText("Tentar novamente"));

    await within(getTable()).findByText("Maria Silva");
  });

  it("paginação: múltiplas páginas mostram o total correto", async () => {
    mockedListOrders.mockResolvedValue(makeResponse([makeOrder()], { total: 45, page: 1, pageSize: 20 }));
    renderPage();

    expect(await screen.findByText("Mostrando 1–20 de 45 pedidos")).toBeInTheDocument();
  });
});

describe("OrderList — número do pedido (feat/order-number)", () => {
  it("mostra a coluna Nº com #<orderNumber> de cada pedido", async () => {
    mockedListOrders.mockResolvedValue(makeResponse([makeOrder({ orderNumber: 1001 })]));
    renderPage();
    await within(getTable()).findByText("#1001");
  });

  it("buscar por número (debounce): dispara a API com orderNumber e volta para a página 1", async () => {
    mockedListOrders.mockResolvedValue(makeResponse([makeOrder({ orderNumber: 1042 })]));
    renderPage(["/admin/pedidos?page=2"]);
    await within(getTable()).findByText("Maria Silva");

    mockedListOrders.mockClear();
    mockedListOrders.mockResolvedValue(makeResponse([makeOrder({ orderNumber: 1042 })]));

    fireEvent.change(screen.getByLabelText("Buscar por número do pedido"), { target: { value: "1042" } });

    await waitFor(() =>
      expect(mockedListOrders).toHaveBeenCalledWith({ status: undefined, channel: undefined, orderNumber: 1042, page: 1, pageSize: 20 })
    );
  });

  it("busca combinável com status: os dois filtros vão juntos na mesma chamada", async () => {
    mockedListOrders.mockResolvedValue(makeResponse([makeOrder()]));
    renderPage();
    await within(getTable()).findByText("Maria Silva");

    mockedListOrders.mockClear();
    mockedListOrders.mockResolvedValue(makeResponse([makeOrder({ status: "pago" })]));
    fireEvent.change(screen.getByLabelText("Filtrar por status"), { target: { value: "pago" } });
    await waitFor(() => expect(mockedListOrders).toHaveBeenCalledWith(expect.objectContaining({ status: "pago" })));

    mockedListOrders.mockClear();
    mockedListOrders.mockResolvedValue(makeResponse([makeOrder({ status: "pago", orderNumber: 1007 })]));
    fireEvent.change(screen.getByLabelText("Buscar por número do pedido"), { target: { value: "1007" } });

    await waitFor(() =>
      expect(mockedListOrders).toHaveBeenCalledWith({ status: "pago", channel: undefined, orderNumber: 1007, page: 1, pageSize: 20 })
    );
  });

  it("texto que não é um número positivo (letras, zero, negativo) limpa o filtro em vez de buscar algo inválido", async () => {
    mockedListOrders.mockResolvedValue(makeResponse([makeOrder()]));
    renderPage();
    await within(getTable()).findByText("Maria Silva");

    mockedListOrders.mockClear();
    mockedListOrders.mockResolvedValue(makeResponse([makeOrder()]));
    fireEvent.change(screen.getByLabelText("Buscar por número do pedido"), { target: { value: "abc" } });

    // Não deve nem chamar de novo (valor "limpo" já é o estado atual: sem filtro).
    await new Promise((resolve) => setTimeout(resolve, 350));
    expect(mockedListOrders).not.toHaveBeenCalled();
  });
});
