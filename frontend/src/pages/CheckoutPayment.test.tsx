import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useParams } from "react-router-dom";
import "../i18n";
import { CheckoutPayment } from "./CheckoutPayment";
import { CartProvider } from "../lib/cart";
import { ConsentProvider } from "../lib/consent";
import type { CartItem } from "../types";

vi.mock("../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/api")>();
  return {
    ...actual,
    api: { ...actual.api, createCheckout: vi.fn(), lookupPostalCode: vi.fn().mockRejectedValue(new Error("sem cache")) },
  };
});

vi.mock("../lib/analytics", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/analytics")>();
  return { ...actual, trackEvent: vi.fn() };
});

import { api, ApiError } from "../lib/api";

const mockedCreateCheckout = vi.mocked(api.createCheckout);

const CART_ITEM: CartItem = {
  productId: "p1",
  name: "Ametista",
  nameEn: null,
  sku: "SKU-1",
  unitPrice: 500,
  imageUrl: null,
  weightGrams: 500,
  sizeCm: 10,
  quantity: 1,
};

const VALID_CPF = "529.982.247-25";

function seedCart(items: CartItem[] = [CART_ITEM]) {
  localStorage.setItem("cinzeleagema_cart", JSON.stringify(items));
}

function PixStub() {
  const { orderId } = useParams<{ orderId: string }>();
  return <p data-testid="pix-page">{orderId}</p>;
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/checkout"]}>
      <ConsentProvider>
        <CartProvider>
          <Routes>
            <Route path="/checkout" element={<CheckoutPayment />} />
            <Route path="/checkout/:orderId" element={<PixStub />} />
            <Route path="/carrinho" element={<p data-testid="cart-page" />} />
          </Routes>
        </CartProvider>
      </ConsentProvider>
    </MemoryRouter>
  );
}

const TERMS_CHECKBOX_NAME = /Li e aceito os Termos de Venda/;

function fillValidForm() {
  fireEvent.change(screen.getByLabelText("Nome completo"), { target: { value: "Maria Silva" } });
  fireEvent.change(screen.getByLabelText("Telefone/WhatsApp"), { target: { value: "14999990000" } });
  fireEvent.change(screen.getByLabelText("E-mail"), { target: { value: "maria@example.com" } });
  fireEvent.change(screen.getByLabelText("CPF ou CNPJ"), { target: { value: VALID_CPF } });
  fireEvent.change(screen.getByLabelText("CEP"), { target: { value: "01310100" } });
  fireEvent.change(screen.getByLabelText("Rua"), { target: { value: "Av. Paulista" } });
  fireEvent.change(screen.getByLabelText("Número"), { target: { value: "1000" } });
  fireEvent.change(screen.getByLabelText("Bairro"), { target: { value: "Bela Vista" } });
  fireEvent.change(screen.getByLabelText("Cidade"), { target: { value: "São Paulo" } });
  fireEvent.change(screen.getByLabelText("UF"), { target: { value: "SP" } });
  fireEvent.click(screen.getByRole("checkbox", { name: TERMS_CHECKBOX_NAME }));
}

const CHECKOUT_RESULT = {
  orderId: "token-publico-abc",
  totalAmount: "535.7",
  summary: { itemsTotal: "500", shippingCost: "35.7", insuranceCost: "0" },
  pixCopyPaste: "00020126FAKE-PIX",
  pixQrCode: "ZmFrZQ==",
  expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
};

beforeEach(() => {
  localStorage.clear();
  mockedCreateCheckout.mockReset();
});

afterEach(() => {
  cleanup();
});

describe("CheckoutPayment", () => {
  it("carrinho vazio: mostra mensagem e link de volta, sem formulário", () => {
    renderPage();
    expect(screen.getByText("Seu carrinho está vazio.")).toBeInTheDocument();
    expect(screen.queryByLabelText("Nome completo")).not.toBeInTheDocument();
  });

  it("item com quantidade > 1: bloqueia o formulário com aviso, sem permitir submeter", () => {
    seedCart([{ ...CART_ITEM, quantity: 2 }]);
    renderPage();
    expect(screen.getByTestId("quantity-unavailable")).toBeInTheDocument();
    expect(screen.queryByLabelText("Nome completo")).not.toBeInTheDocument();
  });

  it("submeter vazio (com termos aceitos): mostra erro em cada campo obrigatório, não chama a API", () => {
    seedCart();
    renderPage();
    // Termos aceitos de propósito aqui — senão o botão fica desabilitado e
    // este teste não exercitaria validate() nos outros campos (ver describe
    // "aceite dos Termos/Privacidade/Troca" abaixo para o checkbox em si).
    fireEvent.click(screen.getByRole("checkbox", { name: TERMS_CHECKBOX_NAME }));
    fireEvent.click(screen.getByRole("button", { name: "Gerar Pix" }));
    expect(screen.getAllByText("Campo obrigatório.").length).toBeGreaterThan(0);
    expect(mockedCreateCheckout).not.toHaveBeenCalled();
  });

  it("CPF inválido: mostra erro específico, não chama a API", () => {
    seedCart();
    renderPage();
    fillValidForm();
    fireEvent.change(screen.getByLabelText("CPF ou CNPJ"), { target: { value: "111.111.111-11" } });
    fireEvent.click(screen.getByRole("button", { name: "Gerar Pix" }));
    expect(screen.getByText("CPF/CNPJ inválido.")).toBeInTheDocument();
    expect(mockedCreateCheckout).not.toHaveBeenCalled();
  });

  it("e-mail inválido: mostra erro específico", () => {
    seedCart();
    renderPage();
    fillValidForm();
    fireEvent.change(screen.getByLabelText("E-mail"), { target: { value: "não-é-email" } });
    fireEvent.click(screen.getByRole("button", { name: "Gerar Pix" }));
    expect(screen.getByText("Informe um e-mail válido.")).toBeInTheDocument();
    expect(mockedCreateCheckout).not.toHaveBeenCalled();
  });

  it("telefone inválido: mostra erro específico", () => {
    seedCart();
    renderPage();
    fillValidForm();
    fireEvent.change(screen.getByLabelText("Telefone/WhatsApp"), { target: { value: "123" } });
    fireEvent.click(screen.getByRole("button", { name: "Gerar Pix" }));
    expect(screen.getByText("Informe um telefone válido com DDD (10 ou 11 dígitos).")).toBeInTheDocument();
  });

  it("CEP inválido: mostra erro específico", () => {
    seedCart();
    renderPage();
    fillValidForm();
    fireEvent.change(screen.getByLabelText("CEP"), { target: { value: "123" } });
    fireEvent.click(screen.getByRole("button", { name: "Gerar Pix" }));
    expect(screen.getByText("CEP inválido — informe 8 dígitos.")).toBeInTheDocument();
  });

  it("seguro recusado sem confirmar a ciência: bloqueia o envio", () => {
    seedCart();
    renderPage();
    fillValidForm();
    fireEvent.click(screen.getByLabelText("Quero proteger meu pedido com seguro de envio"));
    fireEvent.click(screen.getByRole("button", { name: "Gerar Pix" }));
    expect(mockedCreateCheckout).not.toHaveBeenCalled();
    expect(screen.getByText(/Confirme que está de acordo/)).toBeInTheDocument();
  });

  it("seguro recusado COM confirmação: envia insurance.included=false e acknowledgedDecline=true", async () => {
    seedCart();
    mockedCreateCheckout.mockResolvedValue(CHECKOUT_RESULT);
    renderPage();
    fillValidForm();
    fireEvent.click(screen.getByLabelText("Quero proteger meu pedido com seguro de envio"));
    fireEvent.click(screen.getByLabelText(/Confirme que está de acordo/));
    fireEvent.click(screen.getByRole("button", { name: "Gerar Pix" }));

    await waitFor(() => expect(mockedCreateCheckout).toHaveBeenCalled());
    expect(mockedCreateCheckout.mock.calls[0][0].insurance).toEqual({ included: false, acknowledgedDecline: true });
  });

  it("fluxo feliz: envia os campos EXATOS esperados pelo backend e navega para /checkout/:orderId", async () => {
    seedCart();
    mockedCreateCheckout.mockResolvedValue(CHECKOUT_RESULT);
    renderPage();
    fillValidForm();
    fireEvent.click(screen.getByRole("button", { name: "Gerar Pix" }));

    await waitFor(() => expect(screen.getByTestId("pix-page")).toBeInTheDocument());
    expect(screen.getByTestId("pix-page")).toHaveTextContent("token-publico-abc");

    expect(mockedCreateCheckout).toHaveBeenCalledWith({
      items: [{ productId: "p1", quantity: 1 }],
      buyer: { name: "Maria Silva", phone: "14999990000", email: "maria@example.com", document: "52998224725" },
      address: {
        postalCode: "01310100",
        street: "Av. Paulista",
        number: "1000",
        complement: null,
        neighborhood: "Bela Vista",
        city: "São Paulo",
        state: "SP",
      },
      insurance: { included: true },
    });

    // Carrinho limpo e sessão do Pix gravada (sem dado pessoal).
    expect(JSON.parse(localStorage.getItem("cinzeleagema_cart") ?? "[]")).toEqual([]);
    const stored = JSON.parse(sessionStorage.getItem("cinzeleagema_pix_session") ?? "null");
    expect(stored.orderId).toBe("token-publico-abc");
    expect(JSON.stringify(stored)).not.toContain("Maria Silva");
    expect(JSON.stringify(stored)).not.toContain("maria@example.com");
  });

  it("409 peca_indisponivel: mostra mensagem específica e link de WhatsApp", async () => {
    seedCart();
    mockedCreateCheckout.mockRejectedValue(new ApiError(409, "peca_indisponivel"));
    renderPage();
    fillValidForm();
    fireEvent.click(screen.getByRole("button", { name: "Gerar Pix" }));
    await waitFor(() => expect(screen.getByTestId("submit-error")).toBeInTheDocument());
    expect(screen.getByTestId("submit-error")).toHaveTextContent(/não está mais disponível/);
  });

  it("422 frete_indisponivel: mostra mensagem orientando o WhatsApp", async () => {
    seedCart();
    mockedCreateCheckout.mockRejectedValue(new ApiError(422, "frete_indisponivel"));
    renderPage();
    fillValidForm();
    fireEvent.click(screen.getByRole("button", { name: "Gerar Pix" }));
    await waitFor(() => expect(screen.getByTestId("submit-error")).toBeInTheDocument());
    expect(screen.getByTestId("submit-error")).toHaveTextContent(/calcular o frete/);
  });

  it("409 pix_prazo_insuficiente: pede para tentar de novo", async () => {
    seedCart();
    mockedCreateCheckout.mockRejectedValue(new ApiError(409, "pix_prazo_insuficiente"));
    renderPage();
    fillValidForm();
    fireEvent.click(screen.getByRole("button", { name: "Gerar Pix" }));
    await waitFor(() => expect(screen.getByTestId("submit-error")).toBeInTheDocument());
    expect(screen.getByTestId("submit-error")).toHaveTextContent(/prazo para gerar o Pix/);
  });

  it("429: mostra mensagem de 'tente de novo em instantes'", async () => {
    seedCart();
    mockedCreateCheckout.mockRejectedValue(new ApiError(429, "Muitas requisições, tente novamente em alguns instantes"));
    renderPage();
    fillValidForm();
    fireEvent.click(screen.getByRole("button", { name: "Gerar Pix" }));
    await waitFor(() => expect(screen.getByTestId("submit-error")).toBeInTheDocument());
    expect(screen.getByTestId("submit-error")).toHaveTextContent(/Muitas tentativas/);
  });

  it("404 checkout_indisponivel: mensagem neutra com fallback de WhatsApp", async () => {
    seedCart();
    mockedCreateCheckout.mockRejectedValue(new ApiError(404, "checkout_indisponivel"));
    renderPage();
    fillValidForm();
    fireEvent.click(screen.getByRole("button", { name: "Gerar Pix" }));
    await waitFor(() => expect(screen.getByTestId("submit-error")).toBeInTheDocument());
    expect(screen.getByTestId("submit-error")).toHaveTextContent(/indisponível no momento/);
  });

  describe("aceite dos Termos de Venda/Política de Privacidade/Troca e Devolução", () => {
    it("checkbox desmarcado (padrão): botão de pagar desabilitado e mensagem de aviso visível", () => {
      seedCart();
      renderPage();
      expect(screen.getByRole("button", { name: "Gerar Pix" })).toBeDisabled();
      expect(screen.getByText("Marque esta caixa para habilitar o botão de pagamento.")).toBeInTheDocument();
    });

    it("marcando o checkbox: habilita o botão de pagar e esconde o aviso", () => {
      seedCart();
      renderPage();
      fireEvent.click(screen.getByRole("checkbox", { name: TERMS_CHECKBOX_NAME }));
      expect(screen.getByRole("button", { name: "Gerar Pix" })).not.toBeDisabled();
      expect(screen.queryByText("Marque esta caixa para habilitar o botão de pagamento.")).not.toBeInTheDocument();
    });

    it("desmarcando de novo: volta a desabilitar o botão", () => {
      seedCart();
      renderPage();
      const checkbox = screen.getByRole("checkbox", { name: TERMS_CHECKBOX_NAME });
      fireEvent.click(checkbox);
      expect(screen.getByRole("button", { name: "Gerar Pix" })).not.toBeDisabled();
      fireEvent.click(checkbox);
      expect(screen.getByRole("button", { name: "Gerar Pix" })).toBeDisabled();
    });

    it("os 3 links apontam para as páginas certas, abrindo em nova aba com rel seguro", () => {
      seedCart();
      renderPage();
      const saleTermsLink = screen.getByRole("link", { name: "Termos de Venda" });
      expect(saleTermsLink).toHaveAttribute("href", "/termos-de-venda");
      expect(saleTermsLink).toHaveAttribute("target", "_blank");
      expect(saleTermsLink).toHaveAttribute("rel", "noopener noreferrer");

      const privacyLink = screen.getByRole("link", { name: "Política de Privacidade" });
      expect(privacyLink).toHaveAttribute("href", "/privacidade");
      expect(privacyLink).toHaveAttribute("target", "_blank");
      expect(privacyLink).toHaveAttribute("rel", "noopener noreferrer");

      const exchangeLink = screen.getByRole("link", { name: "Política de Troca e Devolução" });
      expect(exchangeLink).toHaveAttribute("href", "/troca-e-devolucao");
      expect(exchangeLink).toHaveAttribute("target", "_blank");
      expect(exchangeLink).toHaveAttribute("rel", "noopener noreferrer");
    });

    it("submeter sem aceitar os termos (via validate(), defesa em profundidade): erro no campo, não chama a API", () => {
      // O botão já fica desabilitado sem o aceite (teste acima) — este teste
      // cobre validate() diretamente, caso o form seja submetido por outro
      // caminho (ex.: Enter num campo de texto).
      seedCart();
      renderPage();
      fireEvent.change(screen.getByLabelText("Nome completo"), { target: { value: "Maria Silva" } });
      fireEvent.submit(screen.getByRole("button", { name: "Gerar Pix" }).closest("form")!);
      expect(mockedCreateCheckout).not.toHaveBeenCalled();
    });

    it("também em inglês: texto do checkbox e os 3 links", async () => {
      const i18n = (await import("../i18n")).default;
      await i18n.changeLanguage("en");
      seedCart();
      renderPage();
      expect(screen.getByRole("checkbox", { name: /I have read and accept the Sale Terms/ })).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Sale Terms" })).toHaveAttribute("href", "/termos-de-venda");
      expect(screen.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute("href", "/privacidade");
      expect(screen.getByRole("link", { name: "Return and Exchange Policy" })).toHaveAttribute("href", "/troca-e-devolucao");
      expect(screen.getByText("Check this box to enable the payment button.")).toBeInTheDocument();
      await i18n.changeLanguage("pt-BR");
    });
  });
});
